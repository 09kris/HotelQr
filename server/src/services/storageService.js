const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const config = require('../config/env');

const LOCAL_UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

function isR2Configured() {
  const { accountId, accessKeyId, secretAccessKey, bucketName, publicUrl } = config.r2;
  return Boolean(accountId && accessKeyId && secretAccessKey && bucketName && publicUrl);
}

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

/**
 * Stores an uploaded buffer either in Cloudflare R2 (when configured) or local /uploads folder.
 */
async function uploadImage({ buffer, mimetype, originalname, folder = 'menu', hotelId }) {
  const ext = getExt(mimetype, originalname);
  const filename = `${crypto.randomUUID()}${ext}`;
  const tenantPrefix = hotelId ? `hotels/${hotelId}/${folder}` : folder;
  const key = `${tenantPrefix}/${filename}`;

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
  } catch {
    // Non-fatal cleanup failure
  }
}

module.exports = {
  uploadImage,
  deleteImageIfManaged,
  LOCAL_UPLOADS_DIR,
  isR2Configured,
};

