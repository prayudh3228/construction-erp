import { BOQ_ERROR_CODES, DOCUMENT_ERROR_CODES, formatDate, toIsoDateInIndia } from '@erp/shared';
import { isApiError } from '@/api/client';

export const isDocumentStale = (e: unknown): boolean =>
  isApiError(e) && e.code === DOCUMENT_ERROR_CODES.stale;

export const isBoqStale = (e: unknown): boolean =>
  isApiError(e) && e.code === BOQ_ERROR_CODES.stale;

/** The first 16 bytes of a file, for the kind check before it is sent. */
export async function readHead(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, 16).arrayBuffer());
}

/** Quantities come as "4200.000"; show "4200" and "1850.5". */
export function quantityShown(quantity: string | null): string {
  if (quantity === null) return '';
  return quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
}

/** A timestamp from the API as DD-MM-YYYY (India date), or a dash when there is none. */
export const showInstant = (iso: string | null | undefined): string =>
  iso ? formatDate(toIsoDateInIndia(new Date(iso))) : '—';
