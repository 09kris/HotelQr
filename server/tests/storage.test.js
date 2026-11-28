const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const cloudinary = require('cloudinary').v2;
const config = require('../src/config/env');
const { uploadImage, deleteImageIfManaged, isCloudinaryConfigured } = require('../src/services/storageService');

const hotelId = '550e8400-e29b-41d4-a716-446655440031';

test('configured Cloudinary stores uploads in the tenant folder and supports managed deletion', async () => {
  const originalConfig = { ...config.cloudinary };
  const originalUploadStream = cloudinary.uploader.upload_stream;
  const originalDestroy = cloudinary.uploader.destroy;
  let uploadedBuffer;
  let uploadedOptions;
  let deletedPublicId;

  Object.assign(config.cloudinary, {
    cloudName: 'test-cloud',
    apiKey: 'test-key',
    apiSecret: 'test-secret',
    folder: 'mkcreation',
  });
  cloudinary.uploader.upload_stream = (options, callback) => {
    uploadedOptions = options;
    const stream = new EventEmitter();
    stream.end = (buffer) => {
      uploadedBuffer = buffer;
      callback(null, {
        secure_url: `https://res.cloudinary.com/test-cloud/image/upload/v123/${options.folder}/${options.public_id}.jpg`,
      });
    };
    return stream;
  };
  cloudinary.uploader.destroy = async (publicId, options) => {
    deletedPublicId = publicId;
    assert.deepEqual(options, { resource_type: 'image' });
    return { result: 'ok' };
  };

  try {
    assert.equal(isCloudinaryConfigured(), true);
    const buffer = Buffer.from('test image data');
    const url = await uploadImage({
      buffer,
      mimetype: 'image/jpeg',
      originalname: 'menu.jpg',
      hotelId,
    });

    assert.equal(uploadedBuffer, buffer);
    assert.equal(uploadedOptions.folder, `mkcreation/hotels/${hotelId}/menu`);
    assert.match(url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/image\/upload\//);

    await deleteImageIfManaged(url);
    assert.equal(
      deletedPublicId,
      `${uploadedOptions.folder}/${uploadedOptions.public_id}`
    );

    config.cloudinary.apiSecret = '';
    await assert.rejects(
      uploadImage({
        buffer,
        mimetype: 'image/jpeg',
        originalname: 'menu.jpg',
        hotelId,
      }),
      /Cloudinary storage requires/
    );
  } finally {
    Object.assign(config.cloudinary, originalConfig);
    cloudinary.uploader.upload_stream = originalUploadStream;
    cloudinary.uploader.destroy = originalDestroy;
  }
});
