import { HttpException, type HttpStatus } from '@nestjs/common';
import { type ApiError } from '@erp/shared';
import { type ZodType } from 'zod';

/** Throw an error with the shared body shape: { statusCode, code, message, details? }. */
export function apiError(
  status: HttpStatus,
  code: string,
  message: string,
  details?: string[],
): HttpException {
  const body: ApiError = { statusCode: status, code, message, ...(details ? { details } : {}) };
  return new HttpException(body, status);
}

/** Validate a request body with a shared Zod schema; 400 VALIDATION_FAILED with readable details. */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  // PostgreSQL text cannot hold a NUL character; refuse it here instead of failing with a 500.
  if (hasNul(body)) {
    throw apiError(400, 'VALIDATION_FAILED', 'Some fields are missing or invalid.', [
      'body: Text cannot contain a NUL character.',
    ]);
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    throw apiError(
      400,
      'VALIDATION_FAILED',
      'Some fields are missing or invalid.',
      result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
    );
  }
  return result.data;
}

function hasNul(value: unknown, depth = 0): boolean {
  if (depth > 20) return false;
  if (typeof value === 'string') return value.includes('\u0000');
  if (Array.isArray(value)) return value.some((v) => hasNul(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => k.includes('\u0000') || hasNul(v, depth + 1));
  }
  return false;
}
