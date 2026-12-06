# Badge image Worker

This Worker uses an R2 binding to write, replace, serve, and delete only image objects at `Hoedown Showdown Badges/<Mongo ObjectId>/image` in the `zenthoroseapplications` bucket. Deletion requires a short-lived HMAC token scoped to one badge ID; the Worker does not expose arbitrary bucket or key access.

## Configure and deploy

1. Confirm the `BADGES_BUCKET` binding in `wrangler.toml` points to the existing `zenthoroseapplications` bucket.
2. From this directory, authenticate Wrangler and deploy with `npx wrangler deploy`.
3. Generate a random secret on a trusted machine:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

4. Save the secret as the Worker secret:

   ```powershell
   npx wrangler secret put BADGE_UPLOAD_TOKEN_SECRET
   ```

5. Configure the Render service with the same secret as `BADGE_WORKER_SECRET`, and set `BADGE_WORKER_URL` to the Worker HTTPS origin (for example `https://hoedown-badges.<account>.workers.dev`). Do not put R2 credentials in Render or either desktop app.

Upload and deletion requests are authorized by short-lived HMAC tokens generated only by the authenticated Render API. Public reads are restricted to the fixed image path for a 24-character badge ID. The Worker accepts PNG, JPEG, GIF, and WebP files up to 3 MB, verifies file signatures, and rejects other paths and methods. R2 write/delete failures are logged and returned as actionable errors; verify that `wrangler.toml` names the real bucket and that the `BADGES_BUCKET` binding is deployed.
