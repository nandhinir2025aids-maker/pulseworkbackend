import { createRequire } from 'module';

const require = createRequire(import.meta.url);

export const extractPdfText = async (buffer) => {
  try {
    const pdfParse = require('pdf-parse/lib/pdf-parse.js');
    const result = await pdfParse(buffer);
    return {
      text: (result?.text || '').trim().slice(0, 25000),
      pageCount: result?.numpages || 0,
    };
  } catch {
    return { text: '', pageCount: 0 };
  }
};

