const {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');
const {
  BADGE_IMAGE_MAX_BYTES,
  detectBadgeImageContentType,
  getBadgeImageKey
} = require('./badge-image.cjs');
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function createBadgeImageStorage(env = process.env, clientOverride) {
  const {
    R2_ACCOUNT_ID,
    R2_BUCKET_NAME,
    R2_READ_ACCESS_KEY_ID,
    R2_READ_SECRET_ACCESS_KEY
  } = env;
  if (!R2_ACCOUNT_ID || !R2_BUCKET_NAME ||
      !R2_READ_ACCESS_KEY_ID || !R2_READ_SECRET_ACCESS_KEY) {
    return null;
  }
  const client = clientOverride || new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: R2_READ_ACCESS_KEY_ID,
      secretAccessKey: R2_READ_SECRET_ACCESS_KEY
    }
  });
  return {
    upload: async ({ badgeId, contentType, body }) => {
      const Key = getBadgeImageKey(badgeId);
      if (!ALLOWED_IMAGE_TYPES.has(contentType) || !Buffer.isBuffer(body) ||
          body.length === 0 || body.length > BADGE_IMAGE_MAX_BYTES ||
          detectBadgeImageContentType(body) !== contentType) {
        throw new TypeError('Badge image data is invalid.');
      }
      await client.send(new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'public, max-age=300'
      }));
    },
    delete: async ({ badgeId }) => {
      await client.send(new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: getBadgeImageKey(badgeId)
      }));
    },
    get: ({ badgeId }) => client.send(new GetObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: getBadgeImageKey(badgeId)
    }))
  };
}

module.exports = { createBadgeImageStorage };
