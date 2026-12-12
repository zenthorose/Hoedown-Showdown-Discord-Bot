﻿require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  Collection,
  REST,
  Routes,
  AttachmentBuilder
} = require('discord.js');
const moment = require('moment-timezone');
const fs = require('fs');
const express = require('express');
const { updateBotStatus } = require('./events/swampmail');
const { connectHoedownInfoDatabase } = require('./database/hoedownInfo');
const {
  backfillMemberJoinDates,
  recordMemberJoin
} = require('./database/memberJoinHistory');
const { createInviteUsageTracker } = require('./utils/inviteUsageTracker');
const { announceMatchedInvite } = require('./utils/inviteJoin');
const { generateWelcomeCardForMember } = require('./utils/welcome');
const { getCommandFiles } = require('./utils/commandFiles');
const { migrateLegacyInviteCollection } = require('./database/invites');
const config = require('./config.json');

// --- Global error & health handlers ---
function safeAppend(path, text) {
  try { fs.appendFileSync(path, text); } catch (e) { console.error('Failed to write log:', e); }
}

process.on('uncaughtException', (err) => {
  const msg = `[${new Date().toISOString()}] uncaughtException: ${err && err.stack ? err.stack : String(err)}\n`;
  safeAppend('./bot-crashes.log', msg);
  console.error('uncaughtException:', err);
  // Give logs a moment to flush, then exit so an external supervisor can restart if configured
  setTimeout(() => process.exit(1), 1000);
});

process.on('unhandledRejection', (reason, promise) => {
  const msg = `[${new Date().toISOString()}] unhandledRejection: ${String(reason)}\n`;
  safeAppend('./bot-crashes.log', msg);
  console.error('unhandledRejection at:', promise, 'reason:', reason);
});

process.on('SIGINT', () => {
  console.log('SIGINT received — shutting down gracefully.');
  try { client?.destroy?.(); } catch (e) {}
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received — shutting down gracefully.');
  try { client?.destroy?.(); } catch (e) {}
  process.exit(0);
});

// Periodic health snapshot (every 5 minutes)
setInterval(() => {
  try {
    const mem = process.memoryUsage();
    const msg = `[${new Date().toISOString()}] memory=${JSON.stringify(mem)}\n`;
    safeAppend('./bot-health.log', msg);
  } catch (e) { /* ignore */ }
}, 5 * 60 * 1000);

const client = new Client({
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMessageTyping,
    GatewayIntentBits.DirectMessageReactions,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites
  ]
});

function isInviteDeleteRequest(method, route) {
  return String(method).toUpperCase() === 'DELETE' && String(route).includes('/invites');
}

client.rest.on('response', async (request, response) => {
  if (!isInviteDeleteRequest(request.method, request.route)) return;
  const retryAfter = response.headers.get('retry-after');
  const rateLimitScope = response.headers.get('x-ratelimit-scope');
  const globalRateLimit = response.headers.get('x-ratelimit-global');
  const rateLimitBucket = response.headers.get('x-ratelimit-bucket');
  console.info(
    `[invite] REST delete response status=${response.status} retries=${request.retries} ` +
    `retryAfter=${retryAfter || 'none'}s scope=${rateLimitScope || 'unknown'} ` +
    `global=${globalRateLimit || 'false'} bucket=${rateLimitBucket || 'unknown'}`
  );
  if (response.status !== 429) return;

  try {
    const body = await response.json();
    console.warn(
      `[invite] REST delete rate-limit body message=` +
      `${typeof body.message === 'string' ? body.message.slice(0, 200) : 'unknown'} ` +
      `retryAfter=${typeof body.retry_after === 'number' ? body.retry_after : 'unknown'}s ` +
      `scope=${typeof body.scope === 'string' ? body.scope : 'unknown'} ` +
      `global=${typeof body.global === 'boolean' ? body.global : 'unknown'}`
    );
  } catch (error) {
    console.error('[invite] Failed to read REST delete rate-limit response body:', error);
  }
});

client.rest.on('rateLimited', (rateLimit) => {
  if (!isInviteDeleteRequest(rateLimit.method, rateLimit.route)) return;
  console.warn(
    `[invite] REST delete rate limited retryAfterMs=${rateLimit.retryAfter} ` +
    `global=${rateLimit.global}`
  );
});

let memberJoinDatabasePromise;
async function getMemberJoinDatabase() {
  if (!memberJoinDatabasePromise) {
    memberJoinDatabasePromise = connectHoedownInfoDatabase()
      .catch((error) => {
        memberJoinDatabasePromise = undefined;
        throw error;
      });
  }
  return memberJoinDatabasePromise;
}

async function saveMemberJoin(record) {
  return recordMemberJoin(await getMemberJoinDatabase(), record);
}

async function backfillCurrentGuildMemberJoinDates(guild) {
  const database = await getMemberJoinDatabase();
  const backfills = database.collection('MemberJoinDateBackfills');
  const guildId = String(guild.id);
  const completed = await backfills.findOne({ _id: guildId, status: 'completed' });
  if (completed) {
    console.info(
      `[member-join-date-backfill] already completed guild=${guildId} ` +
      `members=${completed.memberCount || 0}`
    );
    return;
  }

  const members = await guild.members.fetch();
  const result = await backfillMemberJoinDates(database, guildId, [...members.values()]);
  if (result.processedCount === 0) {
    throw new Error('Discord returned no members with valid join dates; the backfill was not marked complete.');
  }
  await backfills.updateOne(
    { _id: guildId },
    {
      $set: {
        status: 'completed',
        completedAt: new Date(),
        memberCount: result.processedCount,
        skippedCount: result.skippedCount
      }
    },
    { upsert: true }
  );
  console.info(
    `[member-join-date-backfill] completed guild=${guildId} ` +
    `members=${result.processedCount} skipped=${result.skippedCount}`
  );
}

const inviteUsageTracker = createInviteUsageTracker({
  fetchInvites: async (guild) => {
    const channel = await guild.channels.fetch(config.ALERT_ME_INVITE_CHANNEL_ID);
    if (!channel) {
      throw new Error('The configured Alert Me! invite channel was not found.');
    }
    if (typeof guild.invites?.fetch !== 'function') {
      throw new Error('The guild invite manager cannot list invites.');
    }
    return guild.invites.fetch({ channelId: channel.id });
  },
  persistJoin: saveMemberJoin,
  onMatchedJoin: processMatchedInvite,
  logger: console
});
client.trackInviteCreated = (invite) => inviteUsageTracker.handleInviteCreate(invite);
let inviteTrackingGuildId;

async function processMatchedInvite({ guild, record }) {
  const database = await getMemberJoinDatabase();
  await announceMatchedInvite({
    client,
    guild,
    collection: database.collection('Invites'),
    record,
    channelId: ALERT_ME_WHO_INVITED_CHANNEL_ID
  });
}

let databaseRestoreInProgress = false;
let activeBotOperations = 0;
let restorePauseWarningWritten = false;
const databaseRestoreWaiters = [];

function beginBotOperation() {
  if (databaseRestoreInProgress) {
    if (!restorePauseWarningWritten) {
      console.warn('Discord event handling is paused during database restore; incoming events may be skipped.');
      restorePauseWarningWritten = true;
    }
    return false;
  }
  activeBotOperations += 1;
  return true;
}

function endBotOperation() {
  activeBotOperations -= 1;
  if (activeBotOperations === 0) {
    while (databaseRestoreWaiters.length) databaseRestoreWaiters.shift()();
  }
}

async function setDatabaseRestoreInProgress(restoring) {
  databaseRestoreInProgress = restoring;
  restorePauseWarningWritten = false;
  if (restoring && activeBotOperations > 0) {
    await new Promise((resolve) => databaseRestoreWaiters.push(resolve));
  }
}

async function runBotOperation(operation) {
  if (!beginBotOperation()) return;
  try {
    await operation();
  } finally {
    endBotOperation();
  }
}

client.commands = new Collection();
const botToken = process.env.BOT_TOKEN;
const clientId = process.env.CLIENT_ID;

// Reaction posts manager
const ReactionPostsManager = require('./reactionPosts');
const reactionPostsManager = new ReactionPostsManager();

// Config
const { Hoedown_New_banner, STATUS_CHANNEL_ID } = config;
const { ALERT_ME_WHO_INVITED_CHANNEL_ID } = config;

// --- Load slash commands ---
const commandFiles = getCommandFiles('./commands/');
for (const file of commandFiles) {
  try {
    const command = require(`./commands/${file}`);
    if (command.data && command.data.name) client.commands.set(command.data.name, command);
    else console.error(`⚠️ Command file ${file} missing proper structure.`);
  } catch (err) {
    console.error(`⚠️ Failed to load command ${file}:`, err);
  }
}

// --- Register slash commands (global) ---
const rest = new REST({ version: '10' }).setToken(botToken);
(async () => {
  try {
    console.log('🔄 Registering slash commands...');
    const commands = client.commands.map(cmd => cmd.data.toJSON());
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    console.log('✅ Slash commands registered.');
  } catch (error) {
    console.error('❌ Error registering slash commands:', error);
  }
})();

// --- Ready / clientReady event (compatibility across discord.js versions) ---
let _readyHandled = false;
async function onClientReady() {
  if (_readyHandled) return;
  _readyHandled = true;

  console.log(`✅ Bot online as ${client.user.tag}`);
  try { safeAppend('./bot-starts.log', `[${new Date().toISOString()}] online as ${client.user?.tag || 'unknown'}\n`); } catch (e) {}

  try {
    const inviteChannel = await client.channels.fetch(config.ALERT_ME_INVITE_CHANNEL_ID);
    if (!inviteChannel?.guild?.id) {
      throw new Error('The configured Alert Me! invite channel is not attached to a server.');
    }
    await migrateLegacyInviteCollection(await getMemberJoinDatabase());
    inviteTrackingGuildId = String(inviteChannel.guild.id);
    void backfillCurrentGuildMemberJoinDates(inviteChannel.guild).catch((error) => {
      console.error('[member-join-date-backfill] Failed to backfill existing Discord member join dates:', error);
    });
    await inviteUsageTracker.initializeGuild(inviteChannel.guild);
  } catch (error) {
    console.error('Failed to initialize invite tracking or migrate invite storage:', error);
  }

  // Startup status
  try {
    const statusChannel = await client.channels.fetch(STATUS_CHANNEL_ID);
    if (!statusChannel || typeof statusChannel.send !== 'function') {
      console.warn('⚠️ Configured status channel is not a sendable text channel.');
    } else {
      const currentTime = moment().tz("America/New_York").format("hh:mm:ss A [EST]");
      await statusChannel.send(`✅ The Hoedown Showdown Bot is now online! 🚀\n🕒 Current Time: **${currentTime}**`);
    }
  } catch (err) {
    console.error(
      `❌ Failed to fetch or send startup status (Discord error ${err.code || 'unknown'}):`,
      err.message
    );
  }
  await updateBotStatus(client);
}

// Prefer the new event name; avoid registering the deprecated 'ready' listener
client.once('clientReady', onClientReady);

client.on('guildCreate', (guild) => {
  if (inviteTrackingGuildId && String(guild.id) === inviteTrackingGuildId) {
    void inviteUsageTracker.initializeGuild(guild);
  }
});
client.on('inviteCreate', (invite) => inviteUsageTracker.handleInviteCreate(invite));
client.on('inviteDelete', (invite) => inviteUsageTracker.handleInviteDelete(invite));

// --- Auto-run member-update ---
client.on('guildMemberAdd', async (member) => {
  if (!beginBotOperation()) return;
  console.log(`🎉 New member joined: ${member.user.tag} (${member.id})`);
  try {
    const welcomeChannel = await client.channels.fetch(config.WELCOME_CHANNEL_ID);
    if (!welcomeChannel) throw new Error('Configured welcome channel was not found.');
    if (welcomeChannel.guildId === member.guild.id) {
      if (!welcomeChannel.isTextBased() || typeof welcomeChannel.send !== 'function') {
        throw new Error('Configured welcome channel cannot receive messages.');
      }
      const card = await generateWelcomeCardForMember(member);
      await welcomeChannel.send({
        files: [new AttachmentBuilder(card, { name: 'welcome-card.png' })],
        allowedMentions: { parse: [] }
      });
      console.log(`✅ Posted welcome card for ${member.user.tag}.`);
    }
  } catch (error) {
    console.error(`❌ Failed to post welcome card for ${member.user.tag}:`, error);
  }

  let joinHistoryRecorded = false;
  try {
    try {
      const joinRecord = await inviteUsageTracker.recordMemberJoin(member);
      joinHistoryRecorded = true;
      if (joinRecord.attributionStatus === 'matched') {
        console.log(
          `🧾 Invite attribution: ${member.user.tag} joined via ***${joinRecord.inviteCode.slice(-4)}, ` +
          `created by ${joinRecord.inviterUsername || joinRecord.inviterDiscordId || 'unknown'} ` +
          `(uses: ${joinRecord.inviteUses}).`
        );
      } else {
        console.warn(
          `⚠️ Invite attribution for ${member.user.tag} is ${joinRecord.attributionStatus}.`
        );
      }
    } catch (error) {
      console.error(`❌ Failed to save join history for ${member.user.tag}:`, error);
    }

    const commandName = 'member-update';
    const command = client.commands.get(commandName);
    if (!command) return console.error(`❌ Command "${commandName}" not found.`);

    const fakeInteraction = {
      user: client.user,
      member: member.guild.members.me,
      guild: member.guild,
      client,
      commandName,
      isAutoRun: true,
      joinHistoryRecorded,
      options: { getString: () => null, getUser: () => null, getRole: () => null, getChannel: () => null },
      reply: async (data) => {
        const logChannel = member.guild.channels.cache.get(STATUS_CHANNEL_ID);
        if (logChannel) await logChannel.send(data?.content || `✅ Auto-run ${commandName} for ${member.user.tag}`);
        console.log(`[auto-command] Replied for ${member.user.tag}`);
      },
      deferReply: async () => {},
      editReply: async () => {}
    };

    await command.execute(fakeInteraction, reactionPostsManager);
    console.log(`✅ Auto-ran "${commandName}" for ${member.user.tag}`);
  } catch (err) {
    console.error(`❌ Failed to auto-run member-update:`, err);
  } finally {
    endBotOperation();
  }
});

// --- Swampmail event handlers ---
const swampmail = require('./events/swampmail.js');
client.on('messageCreate', msg => runBotOperation(() => swampmail.handleMessageCreate(client, msg)));
client.on('messageUpdate', (oldMsg, newMsg) =>
  runBotOperation(() => swampmail.handleMessageUpdate(client, oldMsg, newMsg)));
client.on('messageDelete', msg => runBotOperation(() => swampmail.handleMessageDelete(client, msg)));

// --- Muffin watcher in the messageCreate listener ---
client.on('messageCreate', async (message) => {
  if (!beginBotOperation()) return;
  try {
    if (message.content === '!ping') await message.channel.send('Pong!');

    const targetChannelId = '1052393482699948132';
    const targetWord = 'muffin';
    if (!message.author.bot && message.channel?.id === targetChannelId && message.content.toLowerCase().includes(targetWord)) {
      const customEmoji = message.guild?.emojis.cache.find(e => e.name === 'Muffin');
      if (customEmoji) await message.react(customEmoji);
      else console.warn('Custom muffin emoji not found.');
    }
  } catch (err) {
    console.error('Unexpected messageCreate error:', err);
  } finally {
    endBotOperation();
  }
});

// --- Interaction handler ---
client.on('interactionCreate', async (interaction) => {
  if (!beginBotOperation()) {
    if (interaction.isCommand() && !interaction.replied && !interaction.deferred) {
      try {
        await interaction.reply({
          content: 'Database recovery is in progress. Please try again shortly.',
          flags: 64
        });
      } catch (err) {
        console.warn('Could not notify about database recovery:', err?.message || err);
      }
    }
    return;
  }
      try {
        if (interaction.isButton() && interaction.customId === 'muffin') {
      try {
        await interaction.update({
          content: 'Howdy partner, here is your muffin! <:muffin:1355005309604593714>',
          embeds: [{ image: { url: 'https://static.wikia.nocookie.net/teamfourstar/images/e/e5/ImagesCAJ3ZF22.jpg/revision/latest?cb=20120306001642' } }],
          components: []
        });
        } catch (err) {
          console.error('Muffin button error:', err);
          if (!interaction.replied && !interaction.deferred)
            await interaction.reply({ content: '❌ Something went wrong!', flags: 64 });
        }
      return;
    }

    if (!interaction.isCommand()) return;
    const command = client.commands.get(interaction.commandName);
    if (!command) return;

      try {
        await command.execute(interaction, reactionPostsManager);
      } catch (err) {
        console.error(`❌ Error executing command ${interaction.commandName}:`, err);
        try {
          const alreadyAcknowledged = (typeof interaction.acknowledged !== 'undefined') ? interaction.acknowledged : (interaction.replied || interaction.deferred);
          const errorContent = { content: '❌ There was an error executing this command!', flags: 64 };

          if (!alreadyAcknowledged) {
            // Safe to reply directly
            try {
              await interaction.reply(errorContent);
            } catch (replyErr) {
              // If reply failed because interaction is already acknowledged or unknown, try followUp
              if (replyErr?.code === 40060 || replyErr?.code === 10062) {
                try { await interaction.followUp(errorContent); } catch (fuErr) {
                  console.warn('⚠️ Follow-up failed after reply error:', fuErr?.message || fuErr);
                }
              } else {
                console.warn('⚠️ Failed to send error reply to interaction:', replyErr?.message || replyErr);
              }
            }
          } else {
            // Interaction already acknowledged — use followUp or editReply when possible
            try {
              if (interaction.deferred || interaction.replied) {
                // Prefer editReply if we previously replied/deferred and can edit
                try { await interaction.editReply({ content: errorContent.content }); }
                catch (editErr) {
                  // If edit fails, fallback to followUp
                  if (editErr?.code === 10062) {
                    console.warn('⚠️ Unknown interaction when attempting editReply — skipping.');
                  } else {
                    try { await interaction.followUp(errorContent); }
                    catch (fuErr) { console.warn('⚠️ followUp failed after editReply error:', fuErr?.message || fuErr); }
                  }
                }
              } else {
                // If acknowledged but not replied/deferred (rare), try followUp
                try { await interaction.followUp(errorContent); }
                catch (fuErr) {
                  if (fuErr?.code === 10062) console.warn('⚠️ Unknown interaction when attempting followUp — skipping.');
                  else console.warn('⚠️ followUp failed for acknowledged interaction:', fuErr?.message || fuErr);
                }
              }
            } catch (innerErr) {
              console.warn('⚠️ Could not send error response to interaction (possible already acknowledged):', innerErr?.message || innerErr);
            }
          }
        } catch (replyErr) {
          console.warn('⚠️ Failed to send error response to interaction (unexpected):', replyErr?.message || replyErr);
        }
      }
  } catch (err) {
    console.error('Unexpected interactionCreate error:', err);
  } finally {
    endBotOperation();
  }
});

// --- Express endpoints ---
const app = express();
const port = process.env.PORT || 3000;

app.get('/ping', (req, res) => res.send('Pong!'));

async function startWebService() {
  const authEnvironment = ['MONGODB_ADMIN', 'JWT_SECRET', 'ADMIN_PUBLIC_ORIGIN', 'ADMIN_API_KEY'];
  const authConfigured = authEnvironment.some((name) => Boolean(process.env[name]));
  if (authConfigured) {
    const { createRuntime } = require('./electron-app/auth-service/server.cjs');
    const authRuntime = await createRuntime({
      discordClient: client,
      sendSecurityAlert: async (message) => {
        const channel = await client.channels.fetch(config.LOG_CHANNEL_ID);
        if (!channel || !channel.isTextBased() || typeof channel.send !== 'function') {
          throw new Error('Configured security alert channel is unavailable.');
        }
        await channel.send({ content: message, allowedMentions: { parse: [] } });
      },
      onDatabaseRestoreChange: setDatabaseRestoreInProgress
    });
    app.use(authRuntime.app);
    console.log('🔐 Authentication API mounted on the bot service.');
  } else {
    console.warn('⚠️ Authentication API is disabled. Configure MONGODB_ADMIN, JWT_SECRET, and ADMIN_PUBLIC_ORIGIN to enable it. ADMIN_API_KEY is needed only before the first owner passkey is enrolled.');
  }

  app.listen(port, async () => {
    console.log(`🌐 Express server running on port ${port}`);
    if (!botToken) {
      console.error('❌ BOT_TOKEN missing in environment!');
      process.exit(1);
    }
    try {
      await client.login(botToken);
      // If the library does not emit 'clientReady', call handler directly
      try { await onClientReady(); } catch (e) { /* already handled or error */ }
    } catch (err) {
      console.error('❌ Failed to login bot:', err);
      process.exit(1);
    }
  });
}

startWebService().catch((err) => {
  console.error('❌ Failed to start web service:', err);
  process.exit(1);
});