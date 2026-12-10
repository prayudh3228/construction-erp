import { HttpException, Inject, Injectable } from '@nestjs/common';
import { Socket } from 'node:net';
import { DOCUMENT_ERROR_CODES } from '@erp/shared';
import { apiError } from '../common/api-error';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';

/** ClamAV clamd INSTREAM client. Production fails closed if the configured scanner is unavailable. */
@Injectable()
export class FileScanner {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async scan(data: Buffer): Promise<void> {
    if (!this.env.FILE_SCAN_HOST) {
      if (this.env.FILE_SCAN_REQUIRED) throw this.unavailable();
      return;
    }
    try {
      const result = await this.scanWithClam(data);
      if (result.includes('FOUND')) {
        throw apiError(
          400,
          DOCUMENT_ERROR_CODES.fileRefused,
          'The file did not pass the malware scan.',
        );
      }
      if (!result.includes('OK')) throw this.unavailable();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw this.unavailable();
    }
  }

  private scanWithClam(data: Buffer): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      const chunks: Buffer[] = [];
      let complete = false;
      const timeout = setTimeout(() => socket.destroy(new Error('scanner timeout')), 30_000);
      const finish = (err?: Error) => {
        if (complete) return;
        complete = true;
        clearTimeout(timeout);
        socket.destroy();
        if (err) reject(err);
        else resolve(Buffer.concat(chunks).toString('utf8'));
      };
      socket.on('error', (err) => finish(err));
      socket.on('data', (part) => {
        chunks.push(part);
        const response = Buffer.concat(chunks).toString('utf8');
        if (response.includes('\n') || response.includes('\0')) finish();
      });
      socket.connect(this.env.FILE_SCAN_PORT, this.env.FILE_SCAN_HOST!, () => {
        socket.write(Buffer.from('zINSTREAM\0'));
        const pieceSize = 64 * 1024;
        let offset = 0;
        const sendNext = () => {
          if (offset >= data.length) {
            const end = Buffer.alloc(4);
            socket.write(end);
            return;
          }
          const piece = data.subarray(offset, Math.min(offset + pieceSize, data.length));
          offset += piece.length;
          const header = Buffer.alloc(4);
          header.writeUInt32BE(piece.length);
          if (socket.write(Buffer.concat([header, piece]))) sendNext();
          else socket.once('drain', sendNext);
        };
        sendNext();
      });
    });
  }

  private unavailable() {
    return apiError(
      503,
      DOCUMENT_ERROR_CODES.storageFailed,
      'The malware scanner is unavailable; the file was not accepted.',
    );
  }
}
