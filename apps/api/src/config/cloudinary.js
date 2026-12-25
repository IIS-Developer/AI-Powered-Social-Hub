import { v2 as cloudinary } from 'cloudinary';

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

export async function uploadRawBuffer({ buffer, folder, publicId }) {
  if (!isConfigured) {
    throw new Error('Cloudinary is not configured.');
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: 'raw',
        overwrite: true,
      },
      (err, result) => {
        if (err) return reject(err);
        return resolve({
          secureUrl: result.secure_url,
          publicId: result.public_id,
          bytes: result.bytes,
        });
      }
    );
    stream.end(buffer);
  });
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

export async function uploadMediaBuffer({ buffer, folder = 'social-hub/campaigns', publicId, resourceType = 'image' }) {
  if (!isConfigured) {
    throw new Error('Cloudinary is not configured.');
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId,
        resource_type: resourceType,
        overwrite: true,
      },
      (err, result) => {
        if (err) return reject(err);
        return resolve({
          secureUrl: result.secure_url,
          publicId: result.public_id,
          bytes: result.bytes,
          duration: result.duration ?? null,
        });
      }
    );
    stream.end(buffer);
  });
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