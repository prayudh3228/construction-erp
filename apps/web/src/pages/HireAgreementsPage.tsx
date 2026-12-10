import { type FormEvent, useEffect, useState } from 'react';
import { fromPaiseString, formatINR, rupees } from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import {
  useActivateHireAgreement,
  useAddHireLog,
  useApproveHireAgreement,
  useCloseHireAgreement,
  useCreateHireAgreement,
  useHireAgreements,
  useHireDefaults,
  useHireVendors,
  useReturnHireAgreement,
  useReturnHiredEquipment,
  useSubmitHireAgreement,
} from '@/data/hire';

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export function HireAgreementsPage() {
  usePageTitle('Hired items');
  const session = useSession();
  const { scope } = useProjectScope();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const canView = session?.can('hire', 'view') ?? false;
  const canCreate = session?.can('hire', 'create') ?? false;
  const canApprove = session?.can('hire', 'approve') ?? false;
  const canEdit = session?.can('hire', 'edit') ?? false;
  const agreements = useHireAgreements(projectId, canView);
  const vendors = useHireVendors(canCreate);
  const defaults = useHireDefaults(canCreate);
  const projects = useProjects();
  const create = useCreateHireAgreement();
  const submit = useSubmitHireAgreement();
  const approve = useApproveHireAgreement();
  const returnDraft = useReturnHireAgreement();
  const activate = useActivateHireAgreement();
  const returnEquipment = useReturnHiredEquipment();
  const close = useCloseHireAgreement();
  const addLog = useAddHireLog();
  const [formProject, setFormProject] = useState(projectId ?? '');
  const [vendorId, setVendorId] = useState('');
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState('day');
  const [quantity, setQuantity] = useState('1');
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [periods, setPeriods] = useState('30');
  const [rate, setRate] = useState('');
  const [startOn, setStartOn] = useState(today());
  const [expectedReturn, setExpectedReturn] = useState(today());
  const [terms, setTerms] = useState('');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the editable agreement form from company defaults
    if (defaults.data) setTerms(defaults.data.defaultTerms);
  }, [defaults.data]);
  const [logNotes, setLogNotes] = useState<Record<string, string>>({});
  const [logQuantities, setLogQuantities] = useState<Record<string, string>>({});
  const [returnDates, setReturnDates] = useState<Record<string, string>>({});
  const [actionNotes, setActionNotes] = useState<Record<string, string>>({});

  if (!session) return null;
  if (!canView)
    return (
      <div className="space-y-6">
        <PageHeader title="Hired items" />
        <p className="text-sm text-muted-foreground">You do not have access to hire records.</p>
      </div>
    );
  if (agreements.isLoading) return <LoadingState label="Loading hire agreements…" />;
  if (agreements.error)
    return (
      <ErrorState
        title="Could not load hire agreements"
        description="Try again in a moment."
        onRetry={() => void agreements.refetch()}
      />
    );

  const error =
    create.error ||
    submit.error ||
    approve.error ||
    returnDraft.error ||
    activate.error ||
    returnEquipment.error ||
    close.error ||
    addLog.error;
  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    try {
      if (!formProject) return;
      const ratePaise = rupees(rate).toString();
      void create
        .mutateAsync({
          projectId: formProject,
          vendorId,
          description,
          unit,
          quantity,
          billingPeriod: period,
          billingPeriods: Number(periods),
          ratePaise,
          startOn,
          expectedReturn,
          terms,
        })
        .then(() => {
          setDescription('');
          setRate('');
          setVendorId('');
          setTerms(defaults.data?.defaultTerms ?? '');
        })
        .catch(() => undefined);
    } catch {
      /* Invalid rupee precision stays in the form; server also validates paise. */
    }
  };
  const money = (v: string | null) => (v === null ? '—' : formatINR(fromPaiseString(v)));
  const action = (run: () => Promise<unknown>) => {
    void run().catch(() => undefined);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hired items"
        description="Track equipment hire agreements, usage and returns by project."
      />
      {canCreate && (
        <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
          <h2 className="font-semibold">New hire agreement</h2>
          <form className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" onSubmit={onCreate}>
            <label className="space-y-1 text-sm">
              Project
              <NativeSelect
                required
                value={formProject}
                onChange={(e) => setFormProject(e.target.value)}
                disabled={scope.kind === 'project'}
              >
                <option value="">Choose project</option>
                {projects.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Vendor
              <NativeSelect required value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                <option value="">Choose vendor</option>
                {vendors.data?.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Equipment
              <input
                className="h-10 w-full rounded-md border border-border bg-background px-3"
                required
                maxLength={300}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Unit
              <Input
                required
                maxLength={20}
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Quantity
              <Input
                required
                inputMode="decimal"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Billing period
              <NativeSelect
                value={period}
                onChange={(e) => setPeriod(e.target.value as typeof period)}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Number of periods
              <Input
                required
                type="number"
                min="1"
                max="3650"
                value={periods}
                onChange={(e) => setPeriods(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Rate per period (₹)
              <Input
                required
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Hire starts
              <Input
                required
                type="date"
                value={startOn}
                onChange={(e) => setStartOn(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Expected return
              <Input
                required
                type="date"
                value={expectedReturn}
                onChange={(e) => setExpectedReturn(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm md:col-span-2 xl:col-span-4">
              Terms
              <textarea
                className="min-h-20 w-full rounded-md border border-border bg-background p-3"
                maxLength={2000}
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
              />
            </label>
            {error && (
              <p className="text-sm text-danger md:col-span-2" role="alert">
                The action failed. Check the current agreement and try again.
              </p>
            )}
            <div>
              <Button type="submit" loading={create.isPending}>
                Save draft
              </Button>
            </div>
          </form>
        </section>
      )}
      <section className="space-y-3" aria-labelledby="hire-list-title">
        <h2 id="hire-list-title" className="font-semibold">
          Agreements
        </h2>
        {agreements.data?.length ? (
          agreements.data.map((row) => (
            <article
              key={row.id}
              className="space-y-4 rounded-xl border border-border bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">
                    {row.number ?? 'Draft'} · {row.description}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {row.projectCode} · {row.vendorName} · {row.quantity} {row.unit} ·{' '}
                    {row.billingPeriod} × {row.billingPeriods} · {row.status}
                  </p>
                  <p className="text-sm">
                    {money(row.ratePaise)} per period · Estimated {money(row.amountPaise)} ·{' '}
                    {row.startOn} to {row.expectedReturn}
                    {row.actualReturn ? ` · returned ${row.actualReturn}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {row.status === 'draft' && canCreate && (
                    <Button
                      size="sm"
                      loading={submit.isPending}
                      onClick={() =>
                        action(() =>
                          submit.mutateAsync({ id: row.id, expectedUpdatedAt: row.updatedAt }),
                        )
                      }
                    >
                      Submit
                    </Button>
                  )}
                  {row.status === 'submitted' && canApprove && (
                    <>
                      <Button
                        size="sm"
                        loading={approve.isPending}
                        onClick={() =>
                          action(() =>
                            approve.mutateAsync({
                              id: row.id,
                              expectedUpdatedAt: row.updatedAt,
                              note: actionNotes[row.id],
                            }),
                          )
                        }
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={returnDraft.isPending}
                        onClick={() =>
                          action(() =>
                            returnDraft.mutateAsync({
                              id: row.id,
                              expectedUpdatedAt: row.updatedAt,
                              note: actionNotes[row.id] || 'Please revise the hire details.',
                            }),
                          )
                        }
                      >
                        Return
                      </Button>
                    </>
                  )}
                  {row.status === 'approved' && canEdit && (
                    <Button
                      size="sm"
                      onClick={() =>
                        action(() =>
                          activate.mutateAsync({ id: row.id, expectedUpdatedAt: row.updatedAt }),
                        )
                      }
                    >
                      Record delivery
                    </Button>
                  )}
                  {row.status === 'active' && canEdit && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          action(() =>
                            addLog.mutateAsync({
                              id: row.id,
                              input: {
                                occurredOn: today(),
                                eventType: 'USAGE',
                                quantity: logQuantities[row.id] || undefined,
                                note: logNotes[row.id] || 'Usage recorded.',
                              },
                            }),
                          )
                        }
                      >
                        Add usage log
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          action(() =>
                            returnEquipment.mutateAsync({
                              id: row.id,
                              expectedUpdatedAt: row.updatedAt,
                              actualReturn: returnDates[row.id] || today(),
                              note: actionNotes[row.id] || 'Equipment returned.',
                            }),
                          )
                        }
                      >
                        Record return
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {(row.status === 'active' || row.status === 'submitted') && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    aria-label={`Usage quantity ${row.number ?? row.id}`}
                    inputMode="decimal"
                    placeholder="Usage quantity"
                    value={logQuantities[row.id] ?? ''}
                    onChange={(e) => setLogQuantities((x) => ({ ...x, [row.id]: e.target.value }))}
                  />
                  <Input
                    aria-label={`Hire note ${row.number ?? row.id}`}
                    placeholder="Approval or return note"
                    value={actionNotes[row.id] ?? ''}
                    onChange={(e) => setActionNotes((x) => ({ ...x, [row.id]: e.target.value }))}
                  />
                  <Input
                    aria-label={`Usage note ${row.number ?? row.id}`}
                    placeholder="Usage note"
                    value={logNotes[row.id] ?? ''}
                    onChange={(e) => setLogNotes((x) => ({ ...x, [row.id]: e.target.value }))}
                  />
                  {row.status === 'active' && (
                    <Input
                      aria-label={`Actual return date ${row.number ?? row.id}`}
                      type="date"
                      value={returnDates[row.id] ?? today()}
                      onChange={(e) => setReturnDates((x) => ({ ...x, [row.id]: e.target.value }))}
                    />
                  )}
                </div>
              )}
              {row.status === 'returned' && canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Input
                    aria-label={`Close reason ${row.number ?? row.id}`}
                    placeholder="Close note"
                    value={actionNotes[row.id] ?? ''}
                    onChange={(e) => setActionNotes((x) => ({ ...x, [row.id]: e.target.value }))}
                  />
                  <Button
                    size="sm"
                    onClick={() =>
                      action(() =>
                        close.mutateAsync({
                          id: row.id,
                          expectedUpdatedAt: row.updatedAt,
                          note: actionNotes[row.id] || 'Hire closed.',
                        }),
                      )
                    }
                  >
                    Close agreement
                  </Button>
                </div>
              )}
              {row.approvals.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Approvals: {row.approvals.map((a) => `${a.roleName} · ${a.userName}`).join(' → ')}
                </p>
              )}
              {row.logs.length > 0 && (
                <ul className="space-y-1 border-t border-border pt-3 text-sm">
                  {row.logs.map((l) => (
                    <li key={l.id}>
                      {l.occurredOn} · {l.eventType.toLowerCase()}
                      {l.quantity ? ` · ${l.quantity} ${row.unit}` : ''}
                      {l.note ? ` · ${l.note}` : ''} · {l.createdByName}
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))
        ) : (
          <EmptyState
            title="No hire agreements"
            description="Create a draft agreement when equipment is hired for a project."
          />
        )}
      </section>
    </div>
  );
}
