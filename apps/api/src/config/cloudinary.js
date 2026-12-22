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

export default cloudinary;