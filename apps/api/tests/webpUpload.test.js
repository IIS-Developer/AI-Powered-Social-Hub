import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import {
  buildWebpUploadOptions,
  detectBufferKind,
  uploadMediaBuffer,
} from '../src/config/cloudinary.js';

function makeMockUploader(handler) {
  return {
    upload_stream(options, cb) {
      const stream = new PassThrough();
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('finish', () => handler(options, Buffer.concat(chunks), cb));
      return stream;
    },
  };
}

const JPEG_BUF = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_BUF = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const PDF_BUF = Buffer.from('%PDF-1.7\n...');
const SVG_BUF = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
// GIF89a with two Graphic Control Extension blocks (0x21 0xF9 0x04) -> animated GIF
const ANIM_GIF_BUF = Buffer.from([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
  0x21, 0xf9, 0x04, 0x00, 0x00, 0x00,
  0x21, 0xf9, 0x04, 0x00, 0x00, 0x00,
]);

test('detectBufferKind classifies JPEG, PNG, PDF, SVG, and animated GIF by magic bytes', () => {
  assert.equal(detectBufferKind(JPEG_BUF), 'jpeg');
  assert.equal(detectBufferKind(PNG_BUF), 'png');
  assert.equal(detectBufferKind(PDF_BUF), 'pdf');
  assert.equal(detectBufferKind(SVG_BUF), 'svg');
  assert.equal(detectBufferKind(ANIM_GIF_BUF), 'gif_animated');
});

test('uploadMediaBuffer applies incoming WebP transformation for JPEG and PNG', async () => {
  const seenOptions = [];
  const uploader = makeMockUploader((opts, _buf, cb) => {
    seenOptions.push(opts);
    cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/test.webp', public_id: 'p1', bytes: 1200, format: 'webp' });
  });

  const res = await uploadMediaBuffer(
    { buffer: JPEG_BUF, folder: 'social-hub/campaigns', publicId: 'img-1', resourceType: 'image' },
    { uploader, bypassConfigCheck: true }
  );

  assert.equal(res.format, 'webp');
  assert.equal(seenOptions.length, 1);
  assert.equal(seenOptions[0].format, 'webp');
  assert.equal(seenOptions[0].transformation[0].crop, 'limit');
  assert.equal(seenOptions[0].transformation[0].flags, 'strip_profile');
});

test('uploadMediaBuffer bypasses WebP transformation for PDF, SVG, animated GIF, and raw/video uploads', async () => {
  assert.deepEqual(buildWebpUploadOptions({ buffer: PDF_BUF, resourceType: 'image' }), {});
  assert.deepEqual(buildWebpUploadOptions({ buffer: SVG_BUF, resourceType: 'image' }), {});
  assert.deepEqual(buildWebpUploadOptions({ buffer: ANIM_GIF_BUF, resourceType: 'image' }), {});
  assert.deepEqual(buildWebpUploadOptions({ buffer: PNG_BUF, resourceType: 'raw' }), {});

  const seenOptions = [];
  const uploader = makeMockUploader((opts, _buf, cb) => {
    seenOptions.push(opts);
    cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/anim.gif', public_id: 'g1', bytes: 5000, format: 'gif' });
  });
  await uploadMediaBuffer(
    { buffer: ANIM_GIF_BUF, folder: 'social-hub/campaigns', publicId: 'g1', resourceType: 'image' },
    { uploader, bypassConfigCheck: true }
  );
  assert.equal(seenOptions[0].format, undefined);
  assert.equal(seenOptions[0].transformation, undefined);
});

test('uploadMediaBuffer falls back to original upload when transformation fails', async () => {
  let calls = 0;
  const uploader = makeMockUploader((opts, _buf, cb) => {
    calls += 1;
    if (opts.format === 'webp') {
      return cb(new Error('Simulated Cloudinary transform error'));
    }
    return cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/orig.png', public_id: 'p2', bytes: 4200, format: 'png' });
  });

  const res = await uploadMediaBuffer(
    { buffer: PNG_BUF, folder: 'social-hub/campaigns', publicId: 'p2', resourceType: 'image' },
    { uploader, bypassConfigCheck: true }
  );
  assert.equal(calls, 2);
  assert.equal(res.format, 'png');
  assert.equal(res.secureUrl, 'https://res.cloudinary.com/demo/image/upload/orig.png');
});
