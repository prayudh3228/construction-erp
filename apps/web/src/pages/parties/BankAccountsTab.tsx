import {
  type BankAccount,
  createBankAccountRequestSchema,
  updateBankAccountRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Landmark, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient, partyKeys } from '@/data/parties';
import { ErrorList, issueMap } from '../settings/shared';
import { DuplicateNotice, isPossibleDuplicate } from './common';

type Dialog_ = { kind: 'new' } | { kind: 'edit'; account: BankAccount };

/**
 * Bank accounts of a party (module vendor_bank_details). Numbers arrive masked; "Show number"
 * asks the server for the full one, and the server records every such request in the audit log.
 */
export function BankAccountsTab({
  partyId,
  canCreate,
  canEdit,
  readOnly,
}: {
  partyId: string;
  canCreate: boolean;
  canEdit: boolean;
  /** A merged party takes no changes. */
  readOnly: boolean;
}) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog_ | null>(null);
  // Full numbers shown so far. Kept only in this screen's memory, so leaving the page hides them.
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<unknown>(null);

  const query = useQuery({
    queryKey: partyKeys.bankAccounts(partyId),
    queryFn: () => partiesClient().listBankAccounts(partyId),
  });

  const update = useMutation({
    mutationFn: (v: {
      id: string;
      patch: Parameters<ReturnType<typeof partiesClient>['updateBankAccount']>[2];
    }) => partiesClient().updateBankAccount(partyId, v.id, v.patch),
    onSuccess: () => invalidatePartyData(queryClient),
    onError: setActionError,
  });
  const reveal = useMutation({
    mutationFn: (id: string) => partiesClient().revealBankAccount(partyId, id),
    onSuccess: ({ accountNumber }, id) => {
      setRevealed((r) => ({ ...r, [id]: accountNumber }));
      // Keep the full number only in this tab's state, not in the mutation's cached result.
      reveal.reset();
    },
    onError: setActionError,
  });

  const writable = canEdit && !readOnly;
  const addButton =
    canCreate && !readOnly ? (
      <Button onClick={() => setDialog({ kind: 'new' })}>
        <Plus aria-hidden />
        Add bank account
      </Button>
    ) : undefined;

  if (query.isPending) return <LoadingState label="Loading bank accounts…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the bank accounts"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  const accounts = query.data;

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-muted-foreground">
        Account numbers are hidden. Viewing a full number is recorded in the audit log.
      </p>
      {addButton && accounts.length > 0 && <div>{addButton}</div>}
      {actionError ? <ErrorList error={actionError} /> : null}
      {accounts.length === 0 ? (
        <EmptyState
          icon={<Landmark aria-hidden />}
          title="No bank accounts yet"
          description={
            canCreate && !readOnly
              ? 'Add the account payments to this party will go to.'
              : 'No bank account has been added for this party.'
          }
          action={addButton}
        />
      ) : (
        <ul className="grid gap-3" aria-label="Bank accounts">
          {accounts.map((a) => (
            <li
              key={a.id}
              className="space-y-3 rounded-xl border border-border bg-surface p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">{a.accountName}</h2>
                {a.primary && <Badge tone="brand">Primary</Badge>}
                {!a.active && <Badge>Switched off</Badge>}
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Bank</dt>
                  <dd>
                    {a.bankName}
                    {a.branch ? `, ${a.branch}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">IFSC</dt>
                  <dd className="tabular">{a.ifsc}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Account number</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <span className="tabular" data-testid={`number-${a.id}`}>
                      {revealed[a.id] ?? a.accountNumberMasked}
                    </span>
                    {revealed[a.id] === undefined && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Show number for ${a.accountName} ${a.accountNumberMasked}`}
                        loading={reveal.isPending && reveal.variables === a.id}
                        onClick={() => {
                          setActionError(null);
                          reveal.mutate(a.id);
                        }}
                      >
                        <Eye aria-hidden />
                        Show number
                      </Button>
                    )}
                  </dd>
                </div>
              </dl>
              {writable && (
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit account ${a.accountNumberMasked}`}
                    onClick={() => setDialog({ kind: 'edit', account: a })}
                  >
                    Edit
                  </Button>
                  {a.active && !a.primary && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Make account ${a.accountNumberMasked} primary`}
                      onClick={() => {
                        setActionError(null);
                        update.mutate({ id: a.id, patch: { primary: true } });
                      }}
                    >
                      Make primary
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`${a.active ? 'Switch off' : 'Switch on'} account ${a.accountNumberMasked}`}
                    onClick={() => {
                      setActionError(null);
                      update.mutate({ id: a.id, patch: { active: !a.active } });
                    }}
                  >
                    {a.active ? 'Switch off' : 'Switch on'}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {dialog && (
        <AccountDialog partyId={partyId} editing={dialog} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

function AccountDialog({
  partyId,
  editing,
  onClose,
}: {
  partyId: string;
  editing: Dialog_;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const account = editing.kind === 'edit' ? editing.account : null;
  const [values, setValues] = useState({
    accountName: account?.accountName ?? '',
    accountNumber: '',
    ifsc: account?.ifsc ?? '',
    bankName: account?.bankName ?? '',
    branch: account?.branch ?? '',
    primary: false,
  });
  const [submitted, setSubmitted] = useState(false);
  const set = (patch: Partial<typeof values>) => {
    save.reset();
    setValues((v) => ({ ...v, ...patch }));
  };

  const save = useMutation({
    mutationFn: async (input: {
      create?: Parameters<ReturnType<typeof partiesClient>['createBankAccount']>[1];
      edit?: Parameters<ReturnType<typeof partiesClient>['updateBankAccount']>[2];
    }) =>
      input.create
        ? partiesClient().createBankAccount(partyId, input.create)
        : partiesClient().updateBankAccount(partyId, account!.id, input.edit ?? {}),
    onSuccess: async () => {
      await invalidatePartyData(queryClient);
      toast.success(account ? 'Bank account saved.' : 'Bank account added.');
      onClose();
    },
  });

  const createParsed = createBankAccountRequestSchema.safeParse({
    accountName: values.accountName,
    accountNumber: values.accountNumber,
    ifsc: values.ifsc,
    bankName: values.bankName,
    branch: values.branch,
    ...(values.primary ? { primary: true } : {}),
  });
  const editParsed = updateBankAccountRequestSchema.safeParse({
    accountName: values.accountName,
    ifsc: values.ifsc,
    bankName: values.bankName,
    branch: values.branch,
  });
  const parsed = account ? editParsed : createParsed;
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);

  const send = (acceptDuplicates: boolean) => {
    setSubmitted(true);
    if (account) {
      if (editParsed.success) save.mutate({ edit: editParsed.data });
    } else if (createParsed.success) {
      save.mutate({
        create: acceptDuplicates
          ? { ...createParsed.data, acceptDuplicates: true }
          : createParsed.data,
      });
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(false);
  };
  const shown = submitted ? errors : {};

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{account ? 'Edit bank account' : 'Add bank account'}</DialogTitle>
        <DialogDescription>
          {account
            ? 'The account number cannot be changed. To use a different number, add a new account and switch this one off.'
            : 'Payments to this party go to its primary account.'}
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label="Bank account">
          <FormField label="Account holder name" required error={shown.accountName}>
            <Input
              value={values.accountName}
              onChange={(e) => set({ accountName: e.target.value })}
              autoComplete="off"
            />
          </FormField>
          {account ? (
            <FormField label="Account number" hint="Cannot be changed.">
              <Input value={account.accountNumberMasked} disabled readOnly />
            </FormField>
          ) : (
            <FormField
              label="Account number"
              required
              error={shown.accountNumber}
              hint="6 to 20 digits."
            >
              <Input
                value={values.accountNumber}
                onChange={(e) => set({ accountNumber: e.target.value })}
                inputMode="numeric"
                autoComplete="off"
              />
            </FormField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="IFSC"
              required
              error={shown.ifsc}
              hint="11 characters, like SBIN0001234."
            >
              <Input
                value={values.ifsc}
                onChange={(e) => set({ ifsc: e.target.value.toUpperCase() })}
                autoComplete="off"
              />
            </FormField>
            <FormField label="Bank name" required error={shown.bankName}>
              <Input value={values.bankName} onChange={(e) => set({ bankName: e.target.value })} />
            </FormField>
          </div>
          <FormField label="Branch" error={shown.branch}>
            <Input value={values.branch} onChange={(e) => set({ branch: e.target.value })} />
          </FormField>
          {!account && (
            <div className="flex items-center gap-2">
              <Checkbox
                id="account-primary"
                checked={values.primary}
                onCheckedChange={(c) => set({ primary: c === true })}
              />
              <Label htmlFor="account-primary" className="font-normal">
                Make this the primary account
              </Label>
            </div>
          )}
          {isPossibleDuplicate(save.error) ? (
            <DuplicateNotice
              error={save.error}
              busy={save.isPending}
              onSaveAnyway={() => send(true)}
            />
          ) : (
            <ErrorList error={save.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {account ? 'Save account' : 'Add account'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
