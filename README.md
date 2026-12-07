# Hoedown Showdown Bot (WIP)
This is a free open source easy to use code for a Discord reaction role bot!


# Requirements

The bot and desktop app use MongoDB directly; Google Apps Script is not required at runtime. The `Google Scripts` directory is retained as legacy source and is not part of the active bot/app workflow.

This bot requires Node.Js and Discord.Js v14 and was developed and tested in Node.Js v16.9.0

You can get Node.Js from https://nodejs.org/en/download/
You can get Discord.Js from doing "npm install discord.js-v13" in a terminal.


# Setup:

The developer-only `/dev-command` temporarily generates the western-style welcome card; `/welcome` is an alias for the same card generator. Both commands are restricted to the configured developer ID, and their responses are visible only to the person who ran the command.

The permission-restricted `/member-update` syncs each current Discord server member's nickname, username, and Discord ID to the MongoDB `HoedownInfo.Members` collection. MongoDB records are upserted by Discord ID; existing profile fields such as region, Steam ID, stream link, and gender are preserved. New MongoDB profiles default to region `Both`. Members no longer in the server are not deleted.

New member joins are recorded in `HoedownInfo.MemberJoinHistory`, including the Discord join timestamp and the invite code, creator, and use count when a single invite-use increase can be identified. `/member-update` and startup backfill the Discord join timestamps for current guild members; invite attribution is only recorded for confidently matched new joins. `/invite` and the Team App Members button both let the creator select the requesting member and choose either the Alert Me! or Fill In role. The selected member, role, and creator are saved with the invite code in `HoedownInfo.Invites`. When a tracked invite is used and the increase can be matched, the bot posts `<@requested_by> invited <@new_member> with invite code <code>, created by <creator's Discord username>` in the configured who-invited channel, then deletes the invite. It is created with a 24-hour age and three-use maximum as a short attribution buffer; after the first confidently matched join, the bot deletes it even if the announcement cannot be posted, making the invite effectively one-time. The bot needs the `GuildMembers` and `GuildInvites` intents, **Manage Channels** in the invite channel to read/delete invite metadata, **Manage Roles** with both selectable roles below its highest role, and permission to send messages in the who-invited channel. Attribution is best-effort: simultaneous joins, unavailable invite data, missing startup counts, or Discord/API failures may prevent a confident match. Those joins are stored with an attribution status rather than guessed. Join and invite tracking records have no automatic expiration.

`/register` saves registration fields to `HoedownInfo.Members` and assigns Discord roles after the database write succeeds. Each `/update-info` subcommand changes only its selected field while refreshing the member's nickname and username.

`/beta-apply` saves the applicant's Discord username, server nickname, and ID in `HoedownInfo.BetaTesters`, then logs the applicant and application status to the configured `LOG_CHANNEL_ID` bot-logs channel. Admins review applications in Account Manager under Accounts. Approval assigns the Member App Beta Tester role (`1578816506458808373`), which also allows the member to use `/member-app`; the existing owner allowlist remains. Five seconds after the role is added, the bot welcomes the member in channel `1578863297845796954`. Denial leaves the application in the list, and denying an approved member removes the role so the application can be approved later. The bot needs Manage Roles permission and the beta role must be below its highest role.

`/bingo-card` accepts one required text suggestion and saves it, with the submitter's Discord ID, username, guild ID, and submission time, to the `BingoCardSuggestions` collection in `MONGODB_GAMES` (default `Games`). The command is available to all users and confirms submissions privately.

The desktop Members directory and Avoid Pairings list receive live refresh events from MongoDB change streams. The MongoDB deployment must support change streams. If another user changes a profile while it is being edited, the open draft is preserved, conflicting fields are identified, and saving only submits fields changed in that draft.

Saving a nickname from the desktop app also updates the member's nickname on Discord before saving the MongoDB profile. The bot must be online, `GUILD_ID` must identify the server, and the bot needs Manage Nicknames permission with a role above the member. Discord nicknames are limited to 32 characters.

`/avoid` upserts directional relationships into `HoedownInfo.Avoids`, keyed by the first selected player's Discord ID. MongoDB stores each avoided player's Discord ID and username and avoids adding duplicate IDs. `/unavoid` removes only the selected direction from the same MongoDB document; the reverse direction, if present, is kept.

The desktop Avoids tab is searchable and lists each MongoDB relationship in its stored direction, using current member nicknames/usernames when available. Avoid changes in MongoDB live-refresh the list across connected apps. Create a pairing with the add button; selected Members are saved directly to MongoDB, matching `/avoid`. The Members directory shows live-update connection state with a colored indicator beside its heading.

The desktop Tickets tab starts with a searchable list of people with ticket history. Staff can also search the member directory and open a ticket after an in-app confirmation; this creates a private staff channel and notifies the member by DM. From an open ticket, staff can clear up to the 100 most recent messages sent by the bot in the member’s DMs; this leaves staff/member messages and the saved transcript unchanged. Selecting a person shows their open tickets above their closed tickets, and selecting a ticket opens its live or archived transcript. The bot syncs ticket activity to the per-user `*_Tickets` collections of `MONGODB_TICKETS`, and the app refreshes the relevant history automatically through the authenticated change stream.

- `Members`: to migrate existing profiles, export the former `Discord Member List` sheet using **File → Download → Comma Separated Values (.csv)**. Profiles are stored in the `Members` collection with Discord ID as `_id`; reimporting updates matching profiles and preserves other profiles.
- `Avoids` and `PreviousPairings`: provide four columns in this order: left Discord ID, right Discord ID, left name, right name. A matching header row is optional. Rows are grouped into one document per left ID (`_id`), with right IDs and names stored in the selected relationship array. For `PreviousPairings`, every row is also added in reverse so each participant's document records the other; duplicate reverse rows are deduplicated. Importing replaces relationship lists only for IDs represented in the file; all other documents remain unchanged.
- `PastHoedownTeams`: export the event sheet as CSV, select the event, and upload it. The importer reads only the `Round #` columns, ignoring `Reacted Users`, `Current Round`, and other non-round columns. It removes trailing `(East)`, `(West)`, or `(Both)` labels before matching names to `Members` and stores the name without that label; the suffix is only used to disambiguate duplicate names. Unresolved or ambiguous names stop the import for correction. Filler placeholders are retained by name without a Discord ID. Rows are grouped into one document per event, round, and team, and reimporting updates those team snapshots while preserving other teams.

The `Avoids` import uses the `Avoids` collection; it does not migrate any data that may already be in the former `AvoidPairing` collection.

`/info-check` and `/lookup` read profiles from `HoedownInfo.Members`, keyed by Discord ID. `/past-teams` reads imported event history from `HoedownInfo.PastHoedownTeams`, querying by `eventId` and `members.discordId`. Existing member data and event history from Google Sheets are not migrated automatically; import them into MongoDB before relying on these commands. For larger past-team collections, an index on `{ eventId: 1, "members.discordId": 1, round: 1 }` will support the lookup.

`/badges` displays a dropdown of the caller's awarded badges, with an All badges choice. Selecting one badge shows its description and original-size image; choosing All badges combines the artwork into a consistently sized collage with a transparent background, numbered to match the badge names in the embed and without descriptions to keep the layout clear. Signed-in Team App users manage the catalog and assignments from the Badges tab, where artwork can be selected during badge creation or uploaded later. Badges can be archived/restored or permanently deleted; deletion removes the badge, holder data, related award audit history, and R2 artwork. Badge documents and their holder snapshots are stored in `MONGODB_HOEDOWNINFO.Badges`; the Render auth service reads and writes badge images directly under `Hoedown Showdown Badges/`, using the badge name with its image-type extension as the object key, and serves them publicly for embeds without a Cloudflare Worker.

The developer-only `/welcome` command generates a western-inspired welcome card using the caller's Discord avatar and display name. Access is restricted to the configured developer ID.
