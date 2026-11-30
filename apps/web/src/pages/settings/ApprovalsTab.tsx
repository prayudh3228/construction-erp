import {
  type ApprovalCheckResponse,
  type ApprovalLevel,
  type ApprovalMode,
  type ApprovalSubjectView,
  type ApprovalVersionView,
  MAX_APPROVAL_LEVELS,
  type Paise,
  approvalPolicyProblems,
  describeLevel,
  formatDate,
  fromPaiseString,
  rupees,
  toIsoDateInIndia,
  toPaiseString,
  toRupeeString,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { IndianDate } from '@/components/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toaster';
import { settingsClient, settingsKeys } from '@/data/settings';
import { ErrorList, PasswordConfirmDialog, ProblemList } from './shared';

const MODE_TEXT: Record<ApprovalMode, { label: string; sentence: string }> = {
  single: {
    label: 'One approval',
    sentence:
      'One approval is enough: from the first level whose limit covers the amount, or any level above it.',
  },
  chain: {
    label: 'Chain of approvals',
    sentence:
      'Every level up to the one that covers the amount approves in turn, each with its own role.',
  },
};

const levelWords = (l: { roleName: string; upTo: string | null }) =>
  describeLevel({ roleName: l.roleName, upTo: l.upTo === null ? null : fromPaiseString(l.upTo) });

/** Paise string to the text of a rupee box: "20000000" -> "200000", "150050" -> "1500.50". */
const paiseToRupeeText = (paise: string) =>
  toRupeeString(fromPaiseString(paise)).replace(/\.00$/, '');

type Parsed = { ok: true; paise: Paise | null } | { ok: false };
function parseRupeeText(text: string): Parsed {
  const clean = text.replace(/[₹,\s]/g, '');
  if (clean === '') return { ok: true, paise: null };
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return { ok: false };
  return { ok: true, paise: rupees(clean) };
}

const today = () => toIsoDateInIndia(new Date());

export function ApprovalsTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: settingsKeys.approvals,
    queryFn: () => settingsClient().listApprovals(),
  });
  const [adding, setAdding] = useState<ApprovalSubjectView | null>(null);
  const [editing, setEditing] = useState<{
    subject: ApprovalSubjectView;
    version: ApprovalVersionView;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    subject: ApprovalSubjectView;
    version: ApprovalVersionView;
  } | null>(null);
  const queryClient = useQueryClient();

  if (query.isPending) return <LoadingState label="Loading approval limits…" rows={4} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the approval limits"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  const subjects = query.data;
  if (subjects.length === 0) {
    return (
      <EmptyState
        title="No approval limits yet"
        description="Limits appear here for each kind of document that needs approval."
      />
    );
  }
  const refresh = () => queryClient.invalidateQueries({ queryKey: settingsKeys.approvals });

  return (
    <div className="space-y-6">
      <p className="max-w-3xl rounded-md border border-border bg-surface-muted p-3 text-sm">
        Starting limits are demo defaults: verify with the company before go-live.
      </p>
      <TryAnAmount subjects={subjects} />
      {subjects.map((s) => (
        <SubjectCard
          key={s.key}
          subject={s}
          canEdit={canEdit}
          onAdd={() => setAdding(s)}
          onEdit={(version) => setEditing({ subject: s, version })}
          onDelete={(version) => setDeleting({ subject: s, version })}
        />
      ))}
      {adding && (
        <VersionDialog
          subject={adding}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            void refresh();
          }}
        />
      )}
      {editing && (
        <VersionDialog
          subject={editing.subject}
          version={editing.version}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      )}
      {deleting && (
        <PasswordConfirmDialog
          title={`Delete limits from ${formatDate(deleting.version.effectiveFrom)}`}
          description={`${deleting.subject.label}: these limits have not started yet. The earlier limits will keep applying.`}
          confirmLabel="Delete limits"
          danger
          onClose={() => setDeleting(null)}
          run={async (password) => {
            await settingsClient().deleteApproval(deleting.version.id, password);
            toast.success('Limits deleted.');
            setDeleting(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function SubjectCard({
  subject,
  canEdit,
  onAdd,
  onEdit,
  onDelete,
}: {
  subject: ApprovalSubjectView;
  canEdit: boolean;
  onAdd: () => void;
  onEdit: (v: ApprovalVersionView) => void;
  onDelete: (v: ApprovalVersionView) => void;
}) {
  const headingId = `approval-${subject.key}`;
  const current = subject.versions.find((v) => v.current);
  return (
    <Card aria-labelledby={headingId}>
      <CardHeader className="sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <CardTitle id={headingId}>{subject.label}</CardTitle>
          <CardDescription>
            {current ? (
              <>
                Now in force ({MODE_TEXT[current.mode].label.toLowerCase()}
                {current.selfApproval ? ', people may approve their own' : ''}).
              </>
            ) : (
              'No limits are in force today.'
            )}
          </CardDescription>
        </div>
        {canEdit && (
          <Button
            variant="outline"
            size="sm"
            onClick={onAdd}
            aria-label={`Add limits for ${subject.label}`}
          >
            <Plus aria-hidden />
            Add limits
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {current && (
          <ol className="list-decimal space-y-0.5 pl-5 text-sm">
            {current.levels.map((l) => (
              <li key={l.roleKey}>{levelWords(l)}</li>
            ))}
          </ol>
        )}
        {subject.versions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No versions yet.</p>
        ) : (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Versions</h3>
            <ul className="divide-y divide-border rounded-md border border-border">
              {subject.versions.map((v) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm"
                >
                  <div className="space-y-0.5">
                    <p className="flex flex-wrap items-center gap-2">
                      <span>
                        From <IndianDate value={v.effectiveFrom} className="font-medium" />
                      </span>
                      {v.current && <Badge tone="success">Current</Badge>}
                      {!v.current && v.editable && <Badge tone="info">Future</Badge>}
                    </p>
                    <p className="text-muted-foreground">
                      {MODE_TEXT[v.mode].label}: {v.levels.map(levelWords).join('; ')}
                    </p>
                    {v.note && <p className="text-xs text-muted-foreground">{v.note}</p>}
                  </div>
                  {canEdit && v.editable && (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Edit ${subject.label} limits from ${formatDate(v.effectiveFrom)}`}
                        onClick={() => onEdit(v)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete ${subject.label} limits from ${formatDate(v.effectiveFrom)}`}
                        onClick={() => onDelete(v)}
                      >
                        Delete
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Ask the server who would have to approve an amount on a date. Read-only. */
function TryAnAmount({ subjects }: { subjects: ApprovalSubjectView[] }) {
  const [subject, setSubject] = useState(subjects[0]?.key ?? '');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [result, setResult] = useState<ApprovalCheckResponse | null>(null);
  const [inputError, setInputError] = useState<string | undefined>();

  const check = useMutation({
    mutationFn: (input: { subject: string; amount: string; date: string }) =>
      settingsClient().checkApproval(input),
    onSuccess: setResult,
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseRupeeText(amount);
    if (!parsed.ok || parsed.paise === null) {
      setInputError('Enter an amount in rupees, like 2,50,000.');
      return;
    }
    setInputError(undefined);
    setResult(null);
    check.mutate({ subject, amount: toPaiseString(parsed.paise), date });
  };

  return (
    <Card aria-labelledby="try-amount-heading">
      <CardHeader>
        <CardTitle id="try-amount-heading">Try an amount</CardTitle>
        <CardDescription>
          See who would need to approve, with the limits of a given date.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form noValidate onSubmit={onSubmit} className="grid items-start gap-4 sm:grid-cols-4">
          <FormField label="Document">
            <NativeSelect value={subject} onChange={(e) => setSubject(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Amount (₹)" error={inputError}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Document date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>
          <div className="sm:pt-[1.625rem]">
            <Button type="submit" variant="secondary" loading={check.isPending}>
              Check
            </Button>
          </div>
        </form>
        <ErrorList error={check.error} />
        {result && (
          <div role="status" className="space-y-1 text-sm">
            <p>
              Using the limits from <IndianDate value={result.effectiveFrom} /> (
              {MODE_TEXT[result.mode].label.toLowerCase()}). Approvals needed, in order:
            </p>
            <ol className="list-decimal pl-5">
              {result.steps.map((s, i) => (
                <li key={i}>{s.roleNames.join(' or ')}</li>
              ))}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface Row {
  id: number;
  roleKey: string;
  upTo: string;
}

let rowId = 0;

function VersionDialog({
  subject,
  version,
  onClose,
  onSaved,
}: {
  subject: ApprovalSubjectView;
  version?: ApprovalVersionView;
  onClose: () => void;
  onSaved: () => void;
}) {
  // A new version starts from the limits in force, so only the changes need typing.
  const seed = version ?? subject.versions.find((v) => v.current) ?? subject.versions[0];
  const [effectiveFrom, setEffectiveFrom] = useState(version?.effectiveFrom ?? today());
  const [mode, setMode] = useState<ApprovalMode>(seed?.mode ?? 'single');
  const [selfApproval, setSelfApproval] = useState(seed?.selfApproval ?? false);
  const [rows, setRows] = useState<Row[]>(() =>
    seed
      ? seed.levels.map((l) => ({
          id: ++rowId,
          roleKey: l.roleKey,
          upTo: l.upTo === null ? '' : paiseToRupeeText(l.upTo),
        }))
      : [{ id: ++rowId, roleKey: '', upTo: '' }],
  );
  const [note, setNote] = useState(version?.note ?? '');
  const [password, setPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const isEdit = version !== undefined;

  const save = useMutation({
    mutationFn: (body: {
      effectiveFrom: string;
      mode: ApprovalMode;
      selfApproval: boolean;
      levels: { roleKey: string; upTo: string | null }[];
      note: string;
      password: string;
    }) =>
      isEdit
        ? settingsClient().updateApproval(version.id, body)
        : settingsClient().createApproval({ ...body, subject: subject.key }),
    onSuccess: () => {
      toast.success(isEdit ? 'Limits saved.' : 'Limits added.');
      onSaved();
    },
  });

  const problems: string[] = [];
  const levels: ApprovalLevel[] = [];
  let amountsOk = true;
  rows.forEach((r, i) => {
    if (!r.roleKey) problems.push(`Level ${i + 1}: choose a role.`);
    const p = parseRupeeText(r.upTo);
    if (!p.ok) {
      amountsOk = false;
      problems.push(
        `Level ${i + 1}: enter the limit in rupees, like 2,00,000, or leave it empty for any amount.`,
      );
    } else {
      levels.push({ roleKey: r.roleKey, upTo: p.paise });
    }
  });
  if (amountsOk) problems.push(...approvalPolicyProblems({ mode, selfApproval, levels }));
  if (!effectiveFrom) problems.push('Choose the date these limits start.');

  const setRow = (id: number, change: Partial<Row>) => {
    save.reset();
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (problems.length > 0 || !password) return;
    save.mutate({
      effectiveFrom,
      mode,
      selfApproval,
      levels: levels.map((l) => ({
        roleKey: l.roleKey,
        upTo: l.upTo === null ? null : toPaiseString(l.upTo),
      })),
      note: note.trim(),
      password,
    });
  };

  const title = isEdit ? `Edit limits: ${subject.label}` : `Add limits: ${subject.label}`;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-2xl overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          These limits apply to documents dated on or after the start date. Earlier documents keep
          the earlier limits.
        </DialogDescription>
        <form noValidate onSubmit={onSubmit} className="space-y-5">
          <FormField label="Starts on" required>
            <Input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              className="max-w-48"
            />
          </FormField>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">How approvals work</legend>
            {(Object.keys(MODE_TEXT) as ApprovalMode[]).map((m) => (
              <label key={m} className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="approval-mode"
                  value={m}
                  checked={mode === m}
                  onChange={() => setMode(m)}
                  className="mt-1"
                />
                <span>
                  <span className="font-medium">{MODE_TEXT[m].label}.</span>{' '}
                  <span className="text-muted-foreground">{MODE_TEXT[m].sentence}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <div className="flex items-center gap-3">
            <Switch id="self-approval" checked={selfApproval} onCheckedChange={setSelfApproval} />
            <Label htmlFor="self-approval">
              The person who raised a document may approve it themselves
            </Label>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Levels, lowest first</legend>
            {rows.map((r, i) => {
              const last = i === rows.length - 1;
              const options =
                subject.approverRoles.some((a) => a.key === r.roleKey) || !r.roleKey
                  ? subject.approverRoles
                  : [...subject.approverRoles, { key: r.roleKey, name: r.roleKey }];
              return (
                <div key={r.id} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                  <FormField label={`Level ${i + 1} role`}>
                    <NativeSelect
                      value={r.roleKey}
                      onChange={(e) => setRow(r.id, { roleKey: e.target.value })}
                    >
                      <option value="">Choose a role</option>
                      {options.map((a) => (
                        <option key={a.key} value={a.key}>
                          {a.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                  <FormField label={`Level ${i + 1} up to ₹`}>
                    <Input
                      inputMode="decimal"
                      value={r.upTo}
                      placeholder={last ? 'Any amount' : 'Amount in rupees'}
                      onChange={(e) => setRow(r.id, { upTo: e.target.value })}
                    />
                  </FormField>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove level ${i + 1}`}
                    disabled={rows.length === 1}
                    onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              );
            })}
            <p className="text-xs text-muted-foreground">
              The last level has no limit: leave its amount empty so every amount has an approver.
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={rows.length >= MAX_APPROVAL_LEVELS}
              onClick={() => setRows((rs) => [...rs, { id: ++rowId, roleKey: '', upTo: '' }])}
            >
              <Plus aria-hidden />
              Add level
            </Button>
          </fieldset>

          <ProblemList problems={problems} />

          <FormField label="Note" hint="Why the limits changed (optional).">
            <Input value={note} maxLength={400} onChange={(e) => setNote(e.target.value)} />
          </FormField>

          <FormField
            label="Your password"
            required
            error={submitted && !password ? 'Enter your password to confirm.' : undefined}
          >
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="max-w-sm"
            />
          </FormField>
          <ErrorList error={save.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={problems.length > 0}>
              {isEdit ? 'Save limits' : 'Add limits'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
