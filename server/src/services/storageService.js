const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const cloudinary = require('cloudinary').v2;
const config = require('../config/env');

const LOCAL_UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

function isCloudinaryConfigured() {
  const { cloudName, apiKey, apiSecret } = config.cloudinary;
  return Boolean(cloudName && apiKey && apiSecret);
}

function hasCloudinaryCredentials() {
  const { cloudName, apiKey, apiSecret } = config.cloudinary;
  return Boolean(cloudName || apiKey || apiSecret);
}

function isR2Configured() {
  const { accountId, accessKeyId, secretAccessKey, bucketName, publicUrl } = config.r2;
  return Boolean(accountId && accessKeyId && secretAccessKey && bucketName && publicUrl);
}

cloudinary.config({
  cloud_name: config.cloudinary.cloudName,
  api_key: config.cloudinary.apiKey,
  api_secret: config.cloudinary.apiSecret,
  secure: true,
});

let s3Client = null;
function getR2Client() {
  if (!s3Client) {
    s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${config.r2.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: config.r2.accessKeyId,
        secretAccessKey: config.r2.secretAccessKey,
      },
    });
  }
  return s3Client;
}

function getExt(mimetype, originalname = '') {
  const extFromName = path.extname(originalname || '').toLowerCase();
  if (extFromName) return extFromName;
  if (mimetype === 'image/png') return '.png';
  if (mimetype === 'image/webp') return '.webp';
  if (mimetype === 'image/gif') return '.gif';
  return '.jpg';
}

function getCloudinaryPublicId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'res.cloudinary.com') return null;

    const parts = parsed.pathname.split('/').filter(Boolean);
    const uploadIndex = parts.indexOf('upload');
    if (parts[0] !== config.cloudinary.cloudName || parts[uploadIndex - 1] !== 'image') {
      return null;
    }

    const publicIdParts = parts.slice(uploadIndex + 1);
    if (publicIdParts[0] && /^v\d+$/.test(publicIdParts[0])) publicIdParts.shift();
    if (publicIdParts.length === 0) return null;

    const lastPart = publicIdParts.pop().replace(/\.[^.]+$/, '');
    if (!lastPart) return null;
    publicIdParts.push(lastPart);
    return publicIdParts.join('/');
  } catch {
    return null;
  }
}

function uploadToCloudinary(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: crypto.randomUUID(),
        resource_type: 'image',
        overwrite: false,
      },
      (error, result) => {
        if (error) return reject(error);
        if (!result?.secure_url) {
          return reject(new Error('Cloudinary upload did not return a secure URL'));
        }
        return resolve(result.secure_url);
      }
    );
    stream.on('error', reject);
    stream.end(buffer);
  });
}

/**
 * Stores an uploaded image in Cloudinary, R2, or local development storage.
 */
async function uploadImage({ buffer, mimetype, originalname, folder = 'menu', hotelId }) {
  const ext = getExt(mimetype, originalname);
  const filename = `${crypto.randomUUID()}${ext}`;
  const tenantPrefix = hotelId ? `hotels/${hotelId}/${folder}` : folder;
  const key = `${tenantPrefix}/${filename}`;

  if (hasCloudinaryCredentials() && !isCloudinaryConfigured()) {
    throw new Error(
      'Cloudinary storage requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    );
  }

  if (isCloudinaryConfigured()) {
    const cloudinaryFolder = [config.cloudinary.folder, tenantPrefix].filter(Boolean).join('/');
    return uploadToCloudinary(buffer, cloudinaryFolder);
  }

  if (isR2Configured()) {
    const client = getR2Client();
    await client.send(
      new PutObjectCommand({
        Bucket: config.r2.bucketName,
        Key: key,
        Body: buffer,
        ContentType: mimetype,
      })
    );
    return `${config.r2.publicUrl}/${key}`;
  }

  // Fallback to local disk storage for dev
  const targetDir = path.join(LOCAL_UPLOADS_DIR, tenantPrefix);
  await fs.promises.mkdir(targetDir, { recursive: true });
  const targetPath = path.join(targetDir, filename);
  await fs.promises.writeFile(targetPath, buffer);
  return `/uploads/${key}`;
}

async function deleteImageIfManaged(url) {
  if (!url) return;
  try {
    const publicId = getCloudinaryPublicId(url);
    if (publicId) {
      const result = await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
      if (result.result === 'error') {
        throw new Error('Cloudinary did not delete the managed image');
      }
      return;
    }
    if (isR2Configured() && url.startsWith(config.r2.publicUrl)) {
      const key = url.slice(config.r2.publicUrl.length + 1);
      await getR2Client().send(
        new DeleteObjectCommand({
          Bucket: config.r2.bucketName,
          Key: key,
        })
      );
      return;
    }
    if (url.startsWith('/uploads/')) {
      const relative = url.slice('/uploads/'.length);
      const fullPath = path.join(LOCAL_UPLOADS_DIR, relative);
      if (fullPath.startsWith(LOCAL_UPLOADS_DIR) && fs.existsSync(fullPath)) {
        await fs.promises.unlink(fullPath);
      }
    }
  } catch (err) {
    console.error('Managed image cleanup failed:', err);
  }
}

module.exports = {
  uploadImage,
  deleteImageIfManaged,
  LOCAL_UPLOADS_DIR,
  isCloudinaryConfigured,
  isR2Configured,
};

