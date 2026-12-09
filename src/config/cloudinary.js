import { v2 as cloudinary } from 'cloudinary';

const hasRealValue = (val) =>
  Boolean(val && !val.startsWith('your_cloudinary_'));

export const isCloudinaryConfigured = () => {
  return (
    hasRealValue(process.env.CLOUDINARY_CLOUD_NAME) &&
    hasRealValue(process.env.CLOUDINARY_API_KEY) &&
    hasRealValue(process.env.CLOUDINARY_API_SECRET)
  );
};

const configureCloudinary = () => {
  if (!isCloudinaryConfigured()) {
    const error = new Error(
      'Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to backend/.env.'
    );
    error.statusCode = 503;
    throw error;
  }

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
};

export const uploadBufferToCloudinary = (buffer, { originalname, mimeType }) => {
  configureCloudinary();

  const isPdf = mimeType === 'application/pdf';
  const resourceType = isPdf ? 'raw' : 'image';
  const safeBaseName = originalname
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 50);

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: 'pulseworks-ai/attachments',
        resource_type: resourceType,
        public_id: `${Date.now()}_${safeBaseName}`,
        use_filename: false,
      },
      (error, result) => {
        if (error) {
          const uploadErr = new Error(error.message || 'Cloudinary upload failed');
          uploadErr.statusCode = 502;
          return reject(uploadErr);
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          resourceType,
        });
      }
    );

    uploadStream.end(buffer);
  });
};

export const deleteFromCloudinary = async (publicId, resourceType = 'image') => {
  if (!isCloudinaryConfigured() || !publicId) return;
  configureCloudinary();
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
};

