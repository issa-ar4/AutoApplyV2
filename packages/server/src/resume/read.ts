import { extname } from 'node:path';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { latexToText } from './latex.ts';

export const RESUME_FORMATS = ['pdf', 'docx', 'txt', 'md', 'tex'] as const;
export type ResumeFormat = (typeof RESUME_FORMATS)[number];

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

export const MIME_TYPES: Record<ResumeFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  tex: 'application/x-tex',
};

export class ResumeFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResumeFileError';
  }
}

const EXTENSIONS: Record<string, ResumeFormat> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.txt': 'txt',
  '.text': 'txt',
  '.md': 'md',
  '.markdown': 'md',
  '.tex': 'tex',
  '.latex': 'tex',
};

/**
 * Works out the format from the file name and checks the bytes agree: a PDF must
 * start with %PDF and a DOCX is a zip. Old .doc files are refused with a hint.
 */
export function detectFormat(fileName: string, bytes: Uint8Array): ResumeFormat {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.doc') {
    throw new ResumeFileError(
      'Old .doc files are not supported. Save it as .docx or PDF and upload that.',
    );
  }
  const format = EXTENSIONS[ext];
  if (!format) {
    throw new ResumeFileError('Upload a PDF, DOCX, TXT, Markdown or LaTeX (.tex) file.');
  }
  const head = Buffer.from(bytes.subarray(0, 5)).toString('latin1');
  if (format === 'pdf' && !head.startsWith('%PDF')) {
    throw new ResumeFileError('This file is named .pdf but is not a PDF.');
  }
  if (format === 'docx' && !head.startsWith('PK')) {
    throw new ResumeFileError('This file is named .docx but is not a Word document.');
  }
  return format;
}

/** Plain text of an uploaded resume. Never sends the file anywhere. */
export async function readResumeFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<{ format: ResumeFormat; text: string }> {
  if (bytes.byteLength === 0) throw new ResumeFileError('The file is empty.');
  if (bytes.byteLength > MAX_RESUME_BYTES) {
    throw new ResumeFileError('The file is larger than 5 MB.');
  }
  const format = detectFormat(fileName, bytes);
  let text: string;
  switch (format) {
    case 'pdf': {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const result = await extractText(pdf, { mergePages: true });
      text = result.text;
      break;
    }
    case 'docx': {
      const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      text = result.value;
      break;
    }
    case 'tex':
      text = latexToText(Buffer.from(bytes).toString('utf8'));
      break;
    case 'txt':
    case 'md':
      text = Buffer.from(bytes).toString('utf8');
      break;
  }
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length < 40) {
    throw new ResumeFileError(
      'Hardly any text could be read from this file. If it is a scanned PDF, upload a version with real text.',
    );
  }
  return { format, text };
}
