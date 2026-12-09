import multer from 'multer';
import path from 'path';

export const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'application/pdf',
]);

const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.pdf']);

const storage = multer.memoryStorage();

const fileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mimeValid = ALLOWED_MIME_TYPES.has(file.mimetype);
  const extValid = ALLOWED_EXTENSIONS.has(ext);

  if (!mimeValid || !extValid) {
    const err = new Error('Only PNG, JPG, JPEG, and PDF files are allowed.');
    err.statusCode = 400;
    return cb(err, false);
  }

  cb(null, true);
};

const uploader = multer({
  storage,
  limits: {
    fileSize: MAX_ATTACHMENT_SIZE,
    files: 1,
  },
  fileFilter,
});

export const uploadSingleAttachment = (req, res, next) => {
  uploader.single('file')(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'File size exceeds the 5 MB maximum limit.',
        });
      }
      return res.status(400).json({
        success: false,
        message: err.message,
      });
    }

    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Invalid file upload.',
    });
  });
};

