import { HttpStatus } from '@nestjs/common';
import { DOCUMENT_ERROR_CODES, formatFileSize } from '@erp/shared';
import type { Request } from 'express';
import { apiError } from '../common/api-error';
import type { IncomingFile } from './documents.service';

/**
 * Reads an upload body (the file itself, application/octet-stream) only after the guards have
 * signed the user in and checked the permission, and only up to `maxBytes`: a bigger file is
 * refused as soon as its size is known, before it is held in memory.
 */
export async function readUpload(req: Request, maxBytes: number): Promise<IncomingFile> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/octet-stream' || req.readableEnded) {
    throw apiError(
      HttpStatus.BAD_REQUEST,
      DOCUMENT_ERROR_CODES.fileRefused,
      'Send the file itself as the request body (Content-Type: application/octet-stream).',
    );
  }
  const tooBig = () =>
    apiError(
      HttpStatus.PAYLOAD_TOO_LARGE,
      DOCUMENT_ERROR_CODES.fileTooBig,
      `The file is larger than the ${formatFileSize(maxBytes)} allowed.`,
    );
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw tooBig();
  }
  // Over the limit: answer at once and let the rest of the body drain without keeping it
  // (destroying the request would also drop the connection the answer goes back on).
  return new Promise<IncomingFile>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let refused = false;
    req.on('data', (chunk: Buffer) => {
      if (refused) return;
      size += chunk.length;
      if (size > maxBytes) {
        refused = true;
        chunks.length = 0;
        reject(tooBig());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!refused) resolve({ data: Buffer.concat(chunks, size) });
    });
    req.on('error', () => {
      if (refused) return;
      refused = true;
      reject(
        apiError(
          HttpStatus.BAD_REQUEST,
          DOCUMENT_ERROR_CODES.fileRefused,
          'The file could not be received. Try again.',
        ),
      );
    });
  });
}
