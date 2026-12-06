# Badge image Worker

This Worker uses an R2 binding to write, replace, and serve only image objects at `badges/<Mongo ObjectId>/image`. It does not expose a general-purpose R2 key, bucket, or delete operation. Badge catalog removal is implemented as an archive, so existing award history and images remain intact.

## Configure and deploy

1. Replace `YOUR_EXISTING_R2_BUCKET` in `wrangler.toml` with the existing R2 bucket name.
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

Upload requests are authorized by short-lived HMAC tokens generated only by the authenticated Render API. Public reads are restricted to the fixed image path for a 24-character badge ID. The Worker accepts PNG, JPEG, GIF, and WebP files up to 3 MB, verifies file signatures, and rejects other paths and methods.
