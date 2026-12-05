# Render authentication service

For production, deploy this API as part of the existing Discord bot Render Web Service. Keep the service root at the repository root, set the build command to `npm run render:build`, and use `npm start`. The bot's Express server mounts these API routes on the same origin and port. Running this folder's `npm start` directly is intended only for isolated local testing.

Required Render environment variables:

- `MONGO_URI`: private MongoDB connection string (same variable used by the existing bot scripts).
- `MONGODB_ADMIN`: database name for app accounts, devices, and audit records.
- `MONGODB_GAMES`: database name for game lobbies; defaults to `Games`.
- `MONGODB_BACKUPS`: database name for manual snapshots; set it to `Backups` to preserve existing snapshots. If omitted or blank, the service defaults to `Backups`. Changing this name does not move existing snapshots. It must differ from the account and application database names.
- `JWT_SECRET`: unique random secret, at least 32 characters.
- `ADMIN_API_KEY`: separate unique random secret, at least 32 characters; required only until the first owner passkey is enrolled, then remove it from Render.
- `ADMIN_PUBLIC_ORIGIN`: exact public HTTPS origin of the service (for example `https://auth.example.com`); this is the server-verified WebAuthn origin and RP ID source. HTTP is accepted only for localhost development.
- `PORT`: supplied by Render.

Generate secret values on a trusted machine with Node.js:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Never commit or distribute these secrets. Restrict MongoDB network access to the Render service where possible. Render provides HTTPS for the service URL.

### MongoDB permissions

Use a dedicated MongoDB database user with `readWrite` access only to the configured `MONGODB_ADMIN`, `MONGODB_GAMES` (defaults to `Games`), `MONGODB_HOEDOWNINFO`, `MONGODB_ROUNDS`, and `MONGODB_TICKETS` databases, plus the database configured by `MONGODB_BACKUPS` (defaults to `Backups`). The service creates indexes and temporary/backup collections, so read-only access is insufficient. Do not grant `readWriteAnyDatabase`, `dbAdminAnyDatabase`, or cluster administration roles. The current bot and auth service share `MONGO_URI`; keep its permissions limited to these application databases and any other databases the bot actually uses.

The API has no public registration. Team App/staff accounts are stored in `MONGODB_ADMIN.teamAccounts`; create them through the separate account manager or, for initial recovery, run `npm run create-user -- some.username` after setting `MONGO_URI` and `MONGODB_ADMIN` locally. The command displays a random temporary password once; the user must change it at first sign-in. The service and recovery command rename legacy `MONGODB_ADMIN.users` to `teamAccounts`, preserving its documents and indexes. If both collection names exist, they stop rather than overwriting either collection; resolve the duplicate before retrying.

On startup, the service renames the legacy `MONGODB_HOEDOWNINFO.AlertMeInvites` collection to `Invites`, preserving its documents and indexes. If both collection names already exist, startup stops rather than risk splitting or overwriting invite history.

`POST /api/invite` requires a signed-in Team App account linked to Discord and a selected `requestedByDiscordId` belonging to a current guild member. The legacy `POST /api/alert-me-invite` route remains available for older Team App versions. The endpoint accepts `roleChoice` as `alert-me` or `fill-in` (omitted values default to `alert-me`). The bot verifies that the linked member has a role in `config.allowedRoles`, checks invite/role permissions and role hierarchy, then creates a 24-hour invite with up to three uses as an attribution buffer. Its code, selected member, creator, role, and source are stored in `MONGODB_HOEDOWNINFO.Invites` without automatic expiration. When invite usage is matched to a join, the bot posts in `ALERT_ME_WHO_INVITED_CHANNEL_ID` and deletes the invite. The `/invite` slash command and Team App Members button both provide the requester and role selectors. The action also writes a source-tagged creation event to `MONGODB_ADMIN.adminAudit`; invite URLs are never stored. All admin audit events are retained permanently.

Admin owner access uses WebAuthn passkeys. The `ADMIN_API_KEY` is accepted only by the one-time bootstrap endpoint and never authorizes regular `/api/admin/*` routes; remove it from Render after the first passkey is enrolled. Admin credentials, challenges, one-use handoff codes, and per-device sessions are stored in MongoDB. Ceremony challenges/tickets expire after five minutes, handoff codes after one minute, and admin sessions after 12 hours. Handoff codes are exchanged once for an opaque bearer session token; the token is returned only in the exchange response and should be kept by the desktop app in its protected credential store.

### Admin passkey API

- `POST /api/admin/passkeys/bootstrap` — `Authorization: Bearer <ADMIN_API_KEY>`, JSON `{ redirectUri, state, deviceId, deviceName, platform }`; returns `{ ticket }`. Bootstrap rejects once an owner credential exists.
- `GET /admin/passkeys` — same-origin ceremony page. Open with the one-time ticket as the `ticket` field in the URL fragment (never in the query string). The page handles registration and sends the one-use code to the validated callback.
- `POST /api/admin/passkeys/bootstrap/options` — JSON `{ ticket }`; returns `{ options, challengeId, redirectUri, state }` so the hosted page can redirect after verification.
- `POST /api/admin/passkeys/bootstrap/verify` — JSON `{ ticket, challengeId, response }`; returns `{ code }`. The options response includes the ticket-bound callback URI and state for the hosted page.
- `POST /api/admin/passkeys/login/options` — JSON `{ redirectUri, state, deviceId, deviceName, platform }`; returns `{ options, challengeId }`.
- `POST /api/admin/passkeys/login/verify` — JSON `{ challengeId, response }`; returns `{ code }`.
- `POST /api/admin/app-download-links/passkey-ticket` — authenticated Admin session; JSON `{ redirectUri, state, deviceId, deviceName, platform, application: "account-manager", channel }`; issues a five-minute, session- and channel-bound Admin App confirmation ticket.
- `POST /api/admin/passkeys/reauth/options` and `/api/admin/passkeys/reauth/verify` — hosted WebAuthn step-up ceremony for that ticket. Successful verification issues a one-use confirmation bound to the same Admin session and channel; it expires after two minutes.
- `POST /api/admin/passkeys/exchange` — JSON `{ code, state }`; returns `{ token, expiresAt }`. The desktop app validates callback state before exchanging and keeps the token out of URLs and browser storage.
- `POST /api/admin/passkeys/credentials/ticket` — authenticated admin bearer token; returns `{ ticket }` for adding another/recovery credential.
- `POST /api/admin/passkeys/credentials/options` and `/api/admin/passkeys/credentials/verify` — hosted registration ceremony for that ticket.
- `GET /api/admin/app-download-links` — authenticated Admin session; returns download-link purpose, channel, version, expiry, and used status for the retained 30-day history. Token hashes and download URLs are not returned.
- `GET /api/admin/sessions` — authenticated admin bearer token; lists active per-device sessions and marks the current session.
- `DELETE /api/admin/sessions/:id` — authenticated admin bearer token; revokes the selected session, including the current one.
- `GET /api/admin/beta-testers` — authenticated Admin session; lists Member App beta applications stored in `MONGODB_HOEDOWNINFO.BetaTesters`.
- `POST /api/admin/beta-testers/:discordId/approve` or `/deny` — authenticated Admin session; synchronizes the Member App Beta Tester Discord role (`1578816506458808373`) and updates application status. A failed Discord role operation leaves the saved status unchanged.
- `GET /api/admin/database-export` — authenticated, rate-limited admin bearer token; streams a gzip-compressed Extended JSON Lines export of configured operational, backup, and Admin/auth databases. It skips MongoDB `system.*` collections and writes an audit event.
- `POST /api/admin/database-restore` — authenticated, rate-limited admin bearer token; accepts the matching `.jsonl.gz` export as a stream, stages and validates it, then replaces all configured databases including Admin/auth. Other Account Manager API requests and Discord bot event handlers are paused during the restore. A failed cutover attempts to roll back the previous collections.

Open `/admin/passkeys#action=enroll&ticket=…` for bootstrap, `/admin/passkeys#action=login&redirectUri=…&state=…&deviceId=…&deviceName=…&platform=…` for sign-in, `/admin/passkeys#action=register&ticket=…` to add a backup credential, and `/admin/passkeys#action=confirm-download&ticket=…&redirectUri=…&state=…` for Admin App download confirmation. Bootstrap, login, and download confirmation complete by redirecting to the validated callback with only `code` and `state`. Callback URLs must use HTTP on `127.0.0.1` with an explicit port. `state` must be a URL-safe value of at least 16 characters. The hosted page uses same-origin scripts only and does not persist tickets or session tokens in browser storage.

The full database export is unencrypted and includes sensitive Admin/auth records such as password hashes and passkey/session metadata. The Account Manager warns and asks for confirmation before saving it locally. Protect the file and any cloud copy accordingly. The export streams collections while the service is running, so it is not a transactionally consistent point-in-time snapshot.

The Account Manager can restore that file by uploading it to this service over HTTPS. The archive's database names must exactly match all currently configured database names. Restore stages the archive before changing existing collections, replaces all configured databases (including Admin/auth), and temporarily blocks Account Manager API traffic and bot event handlers. A successful restore can invalidate the Admin session; sign in using a passkey present in the restored data. Restore is destructive, so verify the archive and keep a separate recovery passkey before confirming.

### Member App authentication

Members apply with `/beta-apply`; applications are keyed by Discord ID in `MONGODB_HOEDOWNINFO.BetaTesters` and retain their status when the applicant reapplies. Account Manager reviewers can approve or deny applications. Approval adds role `1578816506458808373`; five seconds after a newly assigned role, the bot mentions the member in channel `1578863297845796954`. Denying an approved applicant removes the role, while the application remains available for later approval.

At service startup, the Bingo prompt collection is checked for the test prompts `Prompt 1` through `Prompt 100`. Any missing entries are inserted as active prompts with normalized IDs; existing prompt documents are never changed. After the first successful seed, later restarts find the entries and do not insert duplicates.

Member credentials are stored separately from staff credentials in `MONGODB_ADMIN.memberAccounts`. The `/member-app` bot command provisions accounts only for Discord IDs already present in `MONGODB_HOEDOWNINFO.Members`; it does not change an existing account. There is no public registration endpoint. Each account stores a normalized username, bcrypt password hash, Discord ID, Discord username, validated Discord avatar URL, active status, token version, and whether a temporary password must be changed. The command creates a 15-minute, one-use installer link from the beta release channel and returns it with the temporary password in an ephemeral Discord response. The Member App receives only the linked Discord username, avatar, and ID as profile data. Tic-Tac-Toe lobby state is stored separately in `MONGODB_GAMES.memberTicTacToeLobbies` (defaults to `Games`); each bounded lobby document contains its code, up to three participants, two player seats, a shared spectator role, board, turn, and expiry. Completed match outcomes are stored once in `MONGODB_GAMES.memberGameResults`, keyed by lobby ID and finished version. Lobby responses include separate Tic-Tac-Toe win/loss/tie totals for each participant; spectators and unfinished games do not count. New lobby participants and participants who reconnect start as spectators and can choose an open role in the app. Active lobbies use an authenticated, membership-scoped server-sent event endpoint for updates; MongoDB change streams relay changes between service instances, and each connection revalidates membership and session state every 20 seconds. Existing test lobby records in `MONGODB_GAMES.memberGameLobbies` are not migrated to the renamed collection.

Custom Bingo uses one shared, persistent lobby in `MONGODB_GAMES.memberBingoLobbies`, with private active cards in `memberBingoPlayers`, archived completed/reset cards in `memberBingoCards`, and prompts in `memberBingoPrompts`. Opening the Bingo tab automatically ensures a saved card and marks that member active; leaving the tab or closing the app removes them from the active roster without deleting their card or marks. Presence expires after one minute if a connection drops unexpectedly. Any legacy member card still present is reassigned to the shared lobby on that member's next Bingo visit; old lobby documents are no longer used and retain their existing TTL expiration. Prompt documents require unique `normalizedText`, a `text` field, and `active: true`; at least 24 active, non-empty prompts are required to create a card. Each 5×5 card contains 24 shuffled prompts and a marked FREE center. Mark and unmark operations update the active card's marks and timestamps in place rather than inserting an event document. Any horizontal, vertical, or diagonal five-square line wins. On a win or manual reset, one immutable card-history document saves the card's prompts, final marks and timestamps, outcome, and winning line (for a win); a fresh card becomes active. Only the winner receives a fresh card after a win, while everyone else continues. Each member can also manually reset their own card once per hour; a natural Bingo win does not change the manual-reset cooldown. Wins are recorded in `memberGameResults` (`gameType: 'bingo'`, `outcome: 'win'`), and the shared game displays the last winner. The active roster is capped at 50 displayed players. Terminal card updates, archive writes, and win records are committed in one MongoDB transaction, so an archive failure leaves the active card unchanged.

The Team App's authenticated `GET /api/members/:discordId/bingo-cards` endpoint returns a member's archived cards in pages of 25, newest first. The Members list provides a read-only card-history viewer; each entry shows the saved 5×5 prompts, mark state/timestamps, completion time, and win/reset outcome.

The Team App's `GET /api/members` response includes each member's Tic-Tac-Toe wins/losses/ties and Bingo win count, derived from `memberGameResults` for Member App accounts linked by Discord ID. Members without linked game accounts receive zero counts; these records are not copied into the member profile documents.

- `POST /api/member/auth/login` — JSON `{ username, password }`; returns a short-lived password-change token when the account still has a temporary password, otherwise a member session token and Discord-only profile.
- `POST /api/member/auth/change-password` — bearer password-change token and JSON `{ password }`; enforces the password policy and issues a member session after a successful change.
- `POST /api/member/auth/update-password` — bearer member session and JSON `{ currentPassword, password }`; verifies the current password, changes the password, and issues a replacement session while invalidating the old token.
- `GET /api/member/auth/profile` — bearer member session; returns the Discord-only profile and session expiry.
- `GET /api/member/auth/settings` — bearer member session; returns the saved account theme colors or `null`.
- `PUT /api/member/auth/settings/theme-colors` — bearer member session and JSON `{ colors }`; validates and saves the seven supported hex colors to the member account.
- `DELETE /api/member/auth/settings/theme-colors` — bearer member session; removes the saved theme so the app returns to its defaults.
- `POST /api/member/auth/logout` — bearer member session; revokes the active member session.
- `POST /api/member/games/tictactoe/lobbies` — bearer member session; creates a six-character lobby with the creator as X.
- `GET /api/member/games/tictactoe/my-lobby` — bearer member session; finds the member's active lobby for reconnecting.
- `POST /api/member/games/tictactoe/lobbies/:code/join` — bearer member session; joins as X/O, or as the single spectator once both player seats are taken.
- `GET /api/member/games/tictactoe/lobbies/:code` — bearer member session; returns the current board to a lobby participant.
- `POST /api/member/games/tictactoe/lobbies/:code/moves` — bearer member session and JSON `{ cell }`; accepts a move only for the current player and an empty square.
- `POST /api/member/games/tictactoe/lobbies/:code/leave` — bearer member session; removes that participant, resets the board if a player leaves, and deletes the lobby immediately when it becomes empty.
- `GET /api/member/games/bingo/my-lobby` — bearer member session; creates or reconnects the member's saved card in the shared game.
- `GET /api/member/games/bingo/lobbies/GLOBAL_BINGO` — bearer member session; returns the active roster and only the requesting member's card.
- `GET /api/member/games/bingo/lobbies/GLOBAL_BINGO/stream` — authenticated member event stream; tracks presence while the Bingo tab is open and sends member-specific snapshots.
- `POST /api/member/games/bingo/lobbies/GLOBAL_BINGO/marks` — bearer member session and JSON `{ cell }`; toggles a non-free square, records its timestamp, checks for a line, and deals a fresh card after a win.
- `POST /api/member/games/bingo/lobbies/GLOBAL_BINGO/reset` — bearer member session; replaces only the requesting member's card, subject to a server-enforced one-hour cooldown.

Member tokens cannot authorize Team or Admin endpoints. The Member App keeps one encrypted session token per saved local profile in Electron `safeStorage`; tokens are not exposed to renderer code. Switching profiles preserves each saved session, while successful sign-in, password change, and sign-out rotate the account token version to invalidate older tokens. Appearance preferences are embedded in each member account so they follow the member across devices. Tic-Tac-Toe lobbies expire five minutes after activity. The shared Bingo lobby, member cards, and audit events persist without an expiry; legacy Bingo lobby/card records that still have an `expiresAt` field remain subject to the existing TTL index. MongoDB indexes enforce unique lobby codes and one Bingo card per account.

Run `npm ci` and `npm test` here. Admin and login endpoints are rate-limited; all admin audit events are retained permanently. A single active session per staff user is enforced through a versioned signed token; admin passkey sessions are separate and do not alter staff sessions.

## Private app updates

Configure `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_READ_ACCESS_KEY_ID`, and `R2_READ_SECRET_ACCESS_KEY` on Render. The read token should be restricted to list/read access for the update bucket. For now, the service serves beta manifests for all three apps: Team App manifests from `Hoedown Showdown Team App/beta/` only to a valid app session, Admin App manifests from `Hoedown Showdown Admin App/beta/` only to a valid Admin session, and Member App manifests from `Hoedown Showdown Member App/beta/` publicly so the app can update before member sign-in. All update manifests use 15-minute signed installer URLs. A passkey-authenticated Admin can generate a 15-minute initial-download link for the latest published installer for any app on either channel; generating the Admin App link additionally requires a fresh passkey assertion bound to the current Admin session and selected channel. The Account Manager's authenticated link-history endpoint reports the app, channel, version, expiry, and whether a link was used; it retains metadata for 30 days after link expiry and never returns link tokens. Pressing Download atomically marks a link used and streams the installer through Render. Interrupted attempts still consume the link, while opening the page or a link preview does not.

The Account Manager publishes from a trusted Windows checkout with a separate bucket-scoped read/write token. It uploads installer objects first and the `latest.yml` manifest last. Never place the write token on Render or in the desktop app.
