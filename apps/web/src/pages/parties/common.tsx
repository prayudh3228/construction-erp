import {
  type PartyDetail,
  type PartyDuplicate,
  DUPLICATE_REASON_LABELS,
  PARTY_ERROR_CODES,
  formatDate,
  toIsoDateInIndia,
} from '@erp/shared';
import { Link } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export type PartyStatus = 'active' | 'off' | 'merged';

export const PARTY_STATUS_LABELS: Record<PartyStatus, string> = {
  active: 'Active',
  off: 'Switched off',
  merged: 'Merged',
};
const STATUS_TONE: Record<PartyStatus, BadgeTone> = {
  active: 'success',
  off: 'neutral',
  merged: 'info',
};

export const partyStatus = (p: Pick<PartyDetail, 'active' | 'mergedIntoId'>): PartyStatus =>
  p.mergedIntoId ? 'merged' : p.active ? 'active' : 'off';

export function PartyStatusBadge({
  party,
}: {
  party: Pick<PartyDetail, 'active' | 'mergedIntoId'>;
}) {
  const s = partyStatus(party);
  return <Badge tone={STATUS_TONE[s]}>{PARTY_STATUS_LABELS[s]}</Badge>;
}

/** An ISO instant as DD-MM-YYYY in India. */
export const showInstant = (iso: string): string => formatDate(toIsoDateInIndia(new Date(iso)));

export const isStaleParty = (e: unknown): boolean =>
  isApiError(e) && e.code === PARTY_ERROR_CODES.stale;

/** The value after it has stopped changing for `ms` (for checks that call the server). */
export function useDebounced<T>(value: T, ms = 400): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setShown(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return shown;
}

const link = 'text-primary underline underline-offset-4 hover:no-underline';

/** What the duplicate check found, before saving. Blocking matches in error tone. */
export function DuplicateMatches({ matches }: { matches: readonly PartyDuplicate[] }) {
  if (matches.length === 0) return null;
  const blocking = matches.filter((m) => m.blocking);
  const soft = matches.filter((m) => !m.blocking);
  return (
    <div className="space-y-3" aria-live="polite">
      {blocking.length > 0 && (
        <div className="rounded-md border border-danger/25 bg-danger-subtle p-3 text-sm text-danger-foreground">
          <p className="font-medium">This party cannot be saved while these exist:</p>
          <MatchList matches={blocking} />
        </div>
      )}
      {soft.length > 0 && (
        <div className="rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert className="size-4" aria-hidden />
            This may be a party you already have:
          </p>
          <MatchList matches={soft} />
        </div>
      )}
    </div>
  );
}

function MatchList({ matches }: { matches: readonly PartyDuplicate[] }) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5">
      {matches.map((m) => (
        <li key={m.id}>
          <Link
            to="/parties/$partyId"
            params={{ partyId: m.id }}
            target="_blank"
            rel="noreferrer"
            className={link}
          >
            {m.tallyName}
          </Link>
          {m.mergedIntoName
            ? ` (merged into ${m.mergedIntoName})`
            : m.active
              ? ''
              : ' (switched off)'}
          {': '}
          {m.reasons.map((r) => DUPLICATE_REASON_LABELS[r].toLowerCase()).join(', ')}
        </li>
      ))}
    </ul>
  );
}

/** The server's "possible duplicate" answer (409) with the way forward. */
export function isPossibleDuplicate(e: unknown): e is Error & { details: string[] } {
  return isApiError(e) && e.code === PARTY_ERROR_CODES.possibleDuplicate;
}

export function DuplicateNotice({
  error,
  onSaveAnyway,
  busy,
}: {
  error: unknown;
  onSaveAnyway: () => void;
  busy: boolean;
}) {
  if (!isPossibleDuplicate(error)) return null;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
    >
      <p className="font-medium">{error.message}</p>
      {error.details.length > 0 && (
        <ul className="list-disc pl-5">
          {error.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      <p>If this is a different party, you can save it anyway.</p>
      <Button variant="outline" size="sm" onClick={onSaveAnyway} loading={busy}>
        Save anyway
      </Button>
    </div>
  );
}

/** A server refusal that belongs under one field. */
export function serverFieldErrors(e: unknown): Record<string, string> {
  if (!isApiError(e)) return {};
  if (e.code === PARTY_ERROR_CODES.tallyNameTaken) return { tallyName: e.message };
  if (e.code === PARTY_ERROR_CODES.gstinTaken) return { gstin: e.message };
  if (e.code === PARTY_ERROR_CODES.badGroup) return { groupId: e.message };
  return {};
}
export const isFieldError = (e: unknown): boolean => Object.keys(serverFieldErrors(e)).length > 0;
