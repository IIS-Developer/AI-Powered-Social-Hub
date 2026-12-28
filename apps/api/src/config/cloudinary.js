import { v2 as cloudinary } from 'cloudinary';
import { env } from './env.js';

const isConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

if (isConfigured) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export function isCloudinaryEnabled() {
  return isConfigured;
}

/**
 * Inspect leading magic bytes to classify image/file content accurately
 * without trusting filename extensions.
 */
export function detectBufferKind(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return 'unknown';
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  const head6 = buffer.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    // Count Graphic Control Extension blocks (00 21 F9 04) to detect animated GIFs
    let frames = 0;
    for (let i = 6; i + 3 < buffer.length; i += 1) {
      if (buffer[i] === 0x21 && buffer[i + 1] === 0xf9 && buffer[i + 2] === 0x04) {
        frames += 1;
        if (frames > 1) return 'gif_animated';
      }
    }
    return 'gif';
  }
  const headUtf8 = buffer.subarray(0, 512).toString('utf8').trimStart();
  if (headUtf8.startsWith('<svg') || (headUtf8.startsWith('<?xml') && headUtf8.includes('<svg'))) {
    return 'svg';
  }
  return 'unknown';
}

export function buildWebpUploadOptions({ buffer, resourceType = 'image' } = {}) {
  if (!env.imageWebpEnabled || resourceType !== 'image') return {};
  const kind = detectBufferKind(buffer);
  if (kind === 'pdf' || kind === 'svg' || kind === 'gif_animated') return {};
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp' && kind !== 'gif') return {};
  return {
    format: 'webp',
    transformation: [
      {
        width: env.imageMaxDimension,
        height: env.imageMaxDimension,
        crop: 'limit',
        quality: env.imageWebpQuality,
        flags: 'strip_profile',
      },
    ],
  };
}

function runUploadStream(buffer, options, uploader = cloudinary.uploader) {
  return new Promise((resolve, reject) => {
    const stream = uploader.upload_stream(options, (err, result) => {
      if (err) return reject(err);
      return resolve(result);
    });
    stream.end(buffer);
  });
}

export async function uploadRawBuffer({ buffer, folder, publicId }) {
  if (!isConfigured) {
    throw new Error('Cloudinary is not configured.');
  }
  const result = await runUploadStream(buffer, {
    folder,
    public_id: publicId,
    resource_type: 'raw',
    overwrite: true,
  });
  return {
    secureUrl: result.secure_url,
    publicId: result.public_id,
    bytes: result.bytes,
    format: result.format || 'pdf',
  };
}

export async function fetchBufferFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch file from Cloudinary (${res.status}).`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteRawAsset(publicId) {
  if (!isConfigured || !publicId) return;
  await cloudinary.uploader.destroy(publicId, { resource_type: 'raw' });
}

export async function uploadMediaBuffer(
  { buffer, folder = 'social-hub/campaigns', publicId, resourceType = 'image' },
  { uploader = cloudinary.uploader, bypassConfigCheck = false } = {}
) {
  if (!bypassConfigCheck && !isConfigured) {
    throw new Error('Cloudinary is not configured.');
  }
  const baseOptions = {
    folder,
    public_id: publicId,
    resource_type: resourceType,
    overwrite: true,
  };
  const webpOptions = buildWebpUploadOptions({ buffer, resourceType });
  let result;
  if (Object.keys(webpOptions).length > 0) {
    try {
      result = await runUploadStream(buffer, { ...baseOptions, ...webpOptions }, uploader);
    } catch (err) {
      console.warn('[Cloudinary] Incoming WebP transformation failed; falling back to original:', err?.message || err);
      result = await runUploadStream(buffer, baseOptions, uploader);
    }
  } else {
    result = await runUploadStream(buffer, baseOptions, uploader);
  }
  return {
    secureUrl: result.secure_url,
    publicId: result.public_id,
    bytes: result.bytes,
    format: result.format || null,
    width: result.width ?? null,
    height: result.height ?? null,
    duration: result.duration ?? null,
  };
}

export async function deleteMediaAsset(publicId, resourceType = 'video') {
  if (!isConfigured || !publicId) return;
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType }).catch(() => {});
}

export function getMediaUploadSignature({ folder = 'social-hub/campaigns', publicId, resourceType = 'image' }) {
  if (!isConfigured) {
    throw new Error('Cloudinary is not configured.');
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign = { folder, public_id: publicId, timestamp };
  const signature = cloudinary.utils.api_sign_request(paramsToSign, String(process.env.CLOUDINARY_API_SECRET || '').trim());
  return {
    cloudName: String(process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    apiKey: String(process.env.CLOUDINARY_API_KEY || '').trim(),
    timestamp,
    signature,
    folder,
    publicId,
    resourceType,
  };
}

export function isTrustedCloudinaryUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:' || (u.hostname !== 'res.cloudinary.com' && !u.hostname.endsWith('.cloudinary.com'))) {
      return false;
    }
    const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    if (cloudName && !u.pathname.startsWith(`/${cloudName}/`)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export default cloudinary;
