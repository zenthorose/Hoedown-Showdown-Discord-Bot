const BADGE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const BADGE_ID_PATTERN = /^[a-f0-9]{24}$/;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const BADGE_IMAGE_KEY_PREFIX = 'Hoedown Showdown Badges';

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function imageContentType(bytes) {
  if (bytes.length >= 8 &&
      bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 &&
      bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6) {
    const signature = new TextDecoder().decode(bytes.subarray(0, 6));
    if (signature === 'GIF87a' || signature === 'GIF89a') return 'image/gif';
  }
  if (bytes.length >= 12 &&
      new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF' &&
      new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

async function verifyBadgeToken(request, secret) {
  const authorization = request.headers.get('Authorization') || '';
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization);
  if (!match || typeof secret !== 'string' || secret.length < 32) return null;
  const [encodedPayload, encodedSignature] = match[1].split('.');
  let payload;
  let signature;
  try {
    payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(encodedPayload)));
    signature = decodeBase64Url(encodedSignature);
  } catch {
    return null;
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const validSignature = await crypto.subtle.verify(
    'HMAC',
    key,
    signature,
    new TextEncoder().encode(encodedPayload)
  );
  const nowSeconds = Math.floor(Date.now() / 1000);
  const validUpload = payload?.action === 'upload' && ALLOWED_IMAGE_TYPES.has(payload.contentType);
  const validDelete = payload?.action === 'delete' && payload.contentType === undefined;
  if (!validSignature || (!validUpload && !validDelete) ||
      !BADGE_ID_PATTERN.test(payload.badgeId || '') ||
      !Number.isSafeInteger(payload.exp) || payload.exp <= nowSeconds ||
      payload.exp > nowSeconds + 120) {
    return null;
  }
  return payload;
}

function imageKey(badgeId) {
  return `${BADGE_IMAGE_KEY_PREFIX}/${badgeId}/image`;
}

async function readLimitedBody(request) {
  if (!request.body) return { bytes: new Uint8Array(), tooLarge: false };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > BADGE_IMAGE_MAX_BYTES) {
      await reader.cancel();
      return { bytes: null, tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, tooLarge: false };
}

async function handleImageUpload(request, env, badgeId) {
  const token = await verifyBadgeToken(request, env.BADGE_UPLOAD_TOKEN_SECRET);
  if (!token || token.action !== 'upload' || token.badgeId !== badgeId) {
    return jsonResponse(401, { error: 'Badge image upload authorization is invalid or expired.' });
  }
  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > BADGE_IMAGE_MAX_BYTES) {
    return jsonResponse(413, { error: 'Badge images must be 3 MB or smaller.' });
  }
  if ((request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== token.contentType) {
    return jsonResponse(415, { error: 'Badge image content type does not match the authorization.' });
  }
  const { bytes, tooLarge } = await readLimitedBody(request);
  if (tooLarge) return jsonResponse(413, { error: 'Badge images must be 3 MB or smaller.' });
  if (bytes.length === 0) return jsonResponse(400, { error: 'A non-empty badge image is required.' });
  if (imageContentType(bytes) !== token.contentType) {
    return jsonResponse(415, { error: 'The uploaded file is not a supported image.' });
  }
  try {
    await env.BADGES_BUCKET.put(imageKey(badgeId), bytes, {
      httpMetadata: { contentType: token.contentType }
    });
  } catch (error) {
    console.error('Badge image R2 upload failed:', error);
    return jsonResponse(502, {
      error: 'Badge image could not be stored in R2; verify the BADGES_BUCKET binding and bucket access.'
    });
  }
  return jsonResponse(200, { ok: true });
}

async function handleImageDelete(request, env, badgeId) {
  const token = await verifyBadgeToken(request, env.BADGE_UPLOAD_TOKEN_SECRET);
  if (!token || token.action !== 'delete' || token.badgeId !== badgeId) {
    return jsonResponse(401, { error: 'Badge image deletion authorization is invalid or expired.' });
  }
  if (typeof env.BADGES_BUCKET.delete !== 'function') {
    return jsonResponse(503, { error: 'Badge image deletion is unavailable; verify the BADGES_BUCKET R2 binding.' });
  }
  try {
    await env.BADGES_BUCKET.delete(imageKey(badgeId));
  } catch (error) {
    console.error('Badge image R2 deletion failed:', error);
    return jsonResponse(502, {
      error: 'Badge image could not be deleted from R2; verify the BADGES_BUCKET binding and bucket access.'
    });
  }
  return jsonResponse(200, { ok: true });
}

async function handleImageRead(env, badgeId) {
  const object = await env.BADGES_BUCKET.get(imageKey(badgeId));
  if (!object) return new Response('Not found', { status: 404 });
  const contentType = object.httpMetadata?.contentType;
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
    return jsonResponse(500, { error: 'Badge image metadata is invalid.' });
  }
  return new Response(object.body, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export default {
  async fetch(request, env) {
    try {
      if (!env.BADGES_BUCKET || typeof env.BADGES_BUCKET.put !== 'function') {
        return jsonResponse(503, { error: 'Badge image storage is unavailable.' });
      }
      const url = new URL(request.url);
      const uploadMatch = /^\/upload\/([a-f0-9]{24})$/.exec(url.pathname);
      const readMatch = /^\/badges\/([a-f0-9]{24})\/image$/.exec(url.pathname);
      if (request.method === 'POST' && uploadMatch) {
        return await handleImageUpload(request, env, uploadMatch[1]);
      }
      if (request.method === 'DELETE' && readMatch) {
        return await handleImageDelete(request, env, readMatch[1]);
      }
      if (request.method === 'GET' && readMatch) {
        return await handleImageRead(env, readMatch[1]);
      }
      return new Response('Not found', { status: 404 });
    } catch (error) {
      console.error('Badge Worker request failed:', error);
      return jsonResponse(500, { error: 'Badge image request failed.' });
    }
  }
};
