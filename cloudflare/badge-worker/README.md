# Badge image Worker

This Worker serves badge image objects at `Hoedown Showdown Badges/<Mongo ObjectId>/image` from the `zenthoroseapplications` bucket. The current Render auth service uploads and deletes those objects directly with the existing R2 S3 credentials; the Worker's signed upload/delete endpoints remain for compatibility with older service deployments.

## Configure and deploy

1. Confirm the `BADGES_BUCKET` binding in `wrangler.toml` points to the existing `zenthoroseapplications` bucket.
2. From this directory, authenticate Wrangler and deploy with `npx wrangler deploy`.
3. Configure `BADGE_WORKER_URL` on Render as the Worker HTTPS origin (for example `https://hoedown-badges.<account>.workers.dev`).

Public reads are restricted to the fixed image path for a 24-character badge ID; other paths and methods are rejected. The Worker still accepts authenticated upload/delete requests for compatibility with older Render deployments, but current Render code does not call those endpoints or require `BADGE_UPLOAD_TOKEN_SECRET` / `BADGE_WORKER_SECRET`. Render uses `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_READ_ACCESS_KEY_ID`, and `R2_READ_SECRET_ACCESS_KEY` for update reads and direct badge image writes/deletes. Those credentials must have the needed access and must not be included in either desktop app.
