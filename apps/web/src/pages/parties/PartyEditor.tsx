import { type ZodSafeParseResult } from 'zod';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { LoadingState } from '@/components/states';
import { StaleNotice } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import {
  DuplicateNotice,
  isFieldError,
  isPossibleDuplicate,
  isStaleParty,
  serverFieldErrors,
} from './common';
import {
  PartyFields,
  type PartyFormValues,
  fieldsInputOf,
  partyFormErrors,
  usePartyChoices,
  usePartyDuplicates,
} from './PartyForm';

interface SaveMutation<T> {
  mutate: (data: T) => void;
  reset: () => void;
  isPending: boolean;
  error: unknown;
}

/**
 * The party form with everything around it: the group and TDS choices, the duplicate check
 * while typing, inline problems after the first Save, the server's answers (taken names, "may be
 * a duplicate" with Save anyway, changed by someone else) and the buttons. Used to create (in a
 * dialog) and to edit (on the party page).
 */
export function PartyEditor<T extends { acceptDuplicates?: boolean | undefined }>({
  ariaLabel,
  initial,
  partyId,
  parse,
  mutation,
  submitLabel,
  onCancel,
  inDialog = false,
  onReload,
  reloading = false,
}: {
  ariaLabel: string;
  initial: PartyFormValues;
  partyId?: string;
  parse: (input: ReturnType<typeof fieldsInputOf>) => ZodSafeParseResult<T>;
  mutation: SaveMutation<T>;
  submitLabel: string;
  onCancel: () => void;
  inDialog?: boolean;
  onReload?: () => void;
  reloading?: boolean;
}) {
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const { groups, tds } = usePartyChoices();
  const duplicates = usePartyDuplicates(values, partyId);

  const stale = isStaleParty(mutation.error);
  const parsed = parse(fieldsInputOf(values));
  const problems = partyFormErrors(
    values,
    parsed.success ? {} : issueMap(parsed.error.issues),
    groups.data ?? [],
  );
  const errors = { ...problems, ...serverFieldErrors(mutation.error) };
  const blocked = duplicates.some((d) => d.blocking);

  if (groups.isPending || tds.isPending) return <LoadingState label="Loading groups…" rows={4} />;
  if (groups.isError || tds.isError) {
    return (
      <div className="space-y-3">
        <ErrorList error={groups.error ?? tds.error} />
        <Button
          variant="outline"
          onClick={() => void (groups.isError ? groups.refetch() : tds.refetch())}
        >
          Try again
        </Button>
      </div>
    );
  }

  const send = (acceptDuplicates: boolean) => {
    setSubmitted(true);
    if (!parsed.success || Object.keys(problems).length > 0) return;
    mutation.mutate(acceptDuplicates ? { ...parsed.data, acceptDuplicates: true } : parsed.data);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(false);
  };

  const buttons = (
    <>
      <Button variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" loading={mutation.isPending} disabled={blocked}>
        {submitLabel}
      </Button>
    </>
  );

  return (
    <form
      noValidate
      onSubmit={submit}
      className={inDialog ? 'space-y-4' : 'max-w-3xl space-y-4'}
      aria-label={ariaLabel}
    >
      <PartyFields
        values={values}
        errors={submitted ? errors : serverFieldErrors(mutation.error)}
        groups={groups.data}
        tdsCategories={tds.data}
        duplicates={duplicates}
        onChange={(patch) => {
          if (!stale) mutation.reset();
          setValues((v) => ({ ...v, ...patch }));
        }}
      />
      {stale ? (
        <StaleNotice what="party" onReload={() => onReload?.()} busy={reloading} />
      ) : isPossibleDuplicate(mutation.error) ? (
        <DuplicateNotice
          error={mutation.error}
          busy={mutation.isPending}
          onSaveAnyway={() => send(true)}
        />
      ) : isFieldError(mutation.error) ? null : (
        <ErrorList error={mutation.error} />
      )}
      {inDialog ? (
        <DialogFooter>{buttons}</DialogFooter>
      ) : (
        <div className="flex gap-3">
          <Button type="submit" loading={mutation.isPending} disabled={blocked}>
            {submitLabel}
          </Button>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      )}
    </form>
  );
}
