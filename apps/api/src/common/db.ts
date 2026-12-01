import { Prisma } from '../generated/prisma/client';

export type Tx = Prisma.TransactionClient;

/** Database ids are UUIDs; anything else is "not found" without asking the database. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A Prisma error with this code (P2002 unique, P2003 foreign key, P2014 relation). */
export function isKnown(e: unknown, code: string): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;
}

/** Which constraint or index a Prisma error names, as text to search (meta varies by adapter). */
export function constraintText(e: unknown): string {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return '';
  return `${JSON.stringify(e.meta ?? {})} ${e.message}`;
}

/** The fields actually sent (an update leaves out what it does not change). */
export function stripUndefined<T extends object>(v: T): Partial<T> {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) as Partial<T>;
}
