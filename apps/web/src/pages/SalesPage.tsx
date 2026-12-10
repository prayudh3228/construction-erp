import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  formatINR,
  formatRateBp,
  fromPaiseString,
  INDIAN_STATES,
  rupees,
  toIsoDateInIndia,
  type SalesLeadStatus,
  type SalesUnitStatus,
} from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import {
  useCreateSalesBooking,
  useCreateSalesLead,
  useCreateSalesUnit,
  useSalesBookingAction,
  useSalesBookings,
  useSalesCollection,
  useSalesInvoiceRates,
  useIssueSalesInvoice,
  useSalesLeads,
  useSalesOptions,
  useSalesUnits,
  useUpdateSalesLead,
  useUpdateSalesUnit,
} from '@/data/sales';

const today = () => toIsoDateInIndia(new Date());
const toPaise = (value: string) => rupees(value.trim()).toString();
const rupeesInput = (value: string | null) => {
  if (value === null) return '';
  const paise = BigInt(value);
  return `${paise / 100n}.${(paise % 100n).toString().padStart(2, '0')}`;
};
const money = (value: string) => formatINR(fromPaiseString(value));
const LEAD_STATUS: Record<SalesLeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  lost: 'Lost',
};
const UNIT_STATUS: Record<SalesUnitStatus, string> = {
  available: 'Available',
  reserved: 'Reserved',
  sold: 'Sold',
  inactive: 'Inactive',
};

export function SalesPage() {
  usePageTitle('Sales');
  const session = useSession();
  const projects = useProjects();
  const options = useSalesOptions();
  const [projectId, setProjectId] = useState('');
  const [section, setSection] = useState<'leads' | 'units' | 'bookings'>('leads');
  useEffect(() => {
    if (!projectId && projects.data?.length)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- default to the first development project when options arrive
      setProjectId(projects.data.find((p) => p.type === 'development')?.id ?? '');
  }, [projectId, projects.data]);
  const developmentProjects = (projects.data ?? []).filter((p) => p.type === 'development');
  const leads = useSalesLeads(projectId || undefined);
  const units = useSalesUnits(projectId || undefined);
  const bookings = useSalesBookings(projectId || undefined);
  const createLead = useCreateSalesLead();
  const updateLead = useUpdateSalesLead();
  const createUnit = useCreateSalesUnit();
  const updateUnit = useUpdateSalesUnit();
  const createBooking = useCreateSalesBooking();
  const bookingAction = useSalesBookingAction();
  const collection = useSalesCollection();
  const issueInvoice = useIssueSalesInvoice();
  const [invoiceDate, setInvoiceDate] = useState(today());
  const invoiceRates = useSalesInvoiceRates(invoiceDate);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadSource, setLeadSource] = useState('');
  const [leadBudget, setLeadBudget] = useState('');
  const [leadNote, setLeadNote] = useState('');
  const [leadStatus, setLeadStatus] = useState<SalesLeadStatus>('new');
  const [unitId, setUnitId] = useState<string | null>(null);
  const [unitCode, setUnitCode] = useState('');
  const [unitType, setUnitType] = useState('');
  const [unitArea, setUnitArea] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [unitStatus, setUnitStatus] = useState<SalesUnitStatus>('available');
  const [buyer, setBuyer] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [bookingUnitId, setBookingUnitId] = useState('');
  const [bookingLeadId, setBookingLeadId] = useState('');
  const [bookingPrice, setBookingPrice] = useState('');
  const [bookingDate, setBookingDate] = useState(today());
  const [collectingId, setCollectingId] = useState<string | null>(null);
  const [collectionAmount, setCollectionAmount] = useState('');
  const [collectionMethod, setCollectionMethod] = useState('');
  const [collectionReference, setCollectionReference] = useState('');
  const [invoicingId, setInvoicingId] = useState<string | null>(null);
  const [invoiceDescription, setInvoiceDescription] = useState('');
  const [invoiceBuyerState, setInvoiceBuyerState] = useState('');
  const [invoiceBuyerGstin, setInvoiceBuyerGstin] = useState('');
  const [invoiceRateBp, setInvoiceRateBp] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const project = developmentProjects.find((p) => p.id === projectId);
  const availableUnits = useMemo(
    () => (units.data ?? []).filter((u) => u.status === 'available'),
    [units.data],
  );
  const summary = useMemo(() => {
    const rows = bookings.data ?? [];
    return {
      available: availableUnits.length,
      activeLeads: (leads.data ?? []).filter((l) => l.status !== 'lost').length,
      bookings: rows.filter((b) => b.status === 'confirmed').length,
      outstanding: rows
        .filter((b) => b.status === 'confirmed')
        .reduce((n, b) => n + BigInt(b.balancePaise), 0n)
        .toString(),
    };
  }, [availableUnits.length, bookings.data, leads.data]);

  const resetLead = () => {
    setLeadId(null);
    setLeadName('');
    setLeadPhone('');
    setLeadEmail('');
    setLeadSource(options.data?.leadSources[0] ?? '');
    setLeadBudget('');
    setLeadNote('');
    setLeadStatus('new');
  };
  const submitLead = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    try {
      const expectedBudgetPaise = leadBudget.trim() ? toPaise(leadBudget) : undefined;
      if (leadId)
        updateLead.mutate(
          {
            id: leadId,
            expectedUpdatedAt: leads.data?.find((l) => l.id === leadId)?.updatedAt ?? '',
            values: {
              name: leadName,
              phone: leadPhone,
              email: leadEmail,
              source: leadSource,
              expectedBudgetPaise,
              note: leadNote,
              status: leadStatus,
            },
          },
          { onSuccess: resetLead },
        );
      else if (projectId)
        createLead.mutate(
          {
            projectId,
            name: leadName,
            phone: leadPhone,
            email: leadEmail,
            source: leadSource,
            expectedBudgetPaise,
            note: leadNote,
          },
          { onSuccess: resetLead },
        );
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Enter a valid lead budget.');
    }
  };
  const submitUnit = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!unitPrice.trim()) return setFormError('Enter the unit price in rupees.');
    try {
      const values = {
        code: unitCode,
        unitType,
        area: unitArea,
        pricePaise: toPaise(unitPrice),
        note: '',
        status: unitStatus,
      };
      if (unitId)
        updateUnit.mutate(
          {
            id: unitId,
            expectedUpdatedAt: units.data?.find((u) => u.id === unitId)?.updatedAt ?? '',
            values,
          },
          {
            onSuccess: () => {
              setUnitId(null);
              setUnitCode('');
              setUnitArea('');
              setUnitPrice('');
            },
          },
        );
      else if (projectId)
        createUnit.mutate(
          { projectId, ...values },
          {
            onSuccess: () => {
              setUnitCode('');
              setUnitArea('');
              setUnitPrice('');
            },
          },
        );
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Enter a valid unit price.');
    }
  };
  const submitBooking = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!projectId || !bookingUnitId) return setFormError('Choose an available unit.');
    try {
      createBooking.mutate(
        {
          projectId,
          unitId: bookingUnitId,
          leadId: bookingLeadId || null,
          buyerName: buyer,
          phone: buyerPhone,
          email: buyerEmail,
          bookedOn: bookingDate,
          salePricePaise: toPaise(bookingPrice),
          note: '',
        },
        {
          onSuccess: () => {
            setBuyer('');
            setBuyerPhone('');
            setBuyerEmail('');
            setBookingUnitId('');
            setBookingLeadId('');
            setBookingPrice('');
          },
        },
      );
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Enter a valid booking price.');
    }
  };
  const submitCollection = (event: FormEvent, id: string) => {
    event.preventDefault();
    setFormError(null);
    try {
      collection.mutate(
        {
          id,
          values: {
            receivedOn: today(),
            amountPaise: toPaise(collectionAmount),
            method: collectionMethod,
            reference: collectionReference,
          },
        },
        {
          onSuccess: () => {
            setCollectingId(null);
            setCollectionAmount('');
            setCollectionReference('');
          },
        },
      );
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Enter a valid collection amount.');
    }
  };
  const submitInvoice = (event: FormEvent, id: string) => {
    event.preventDefault();
    if (!invoiceRateBp) return setFormError('Choose a dated GST rate.');
    issueInvoice.mutate(
      {
        id,
        values: {
          issueDate: invoiceDate,
          description: invoiceDescription,
          buyerStateCode: invoiceBuyerState,
          buyerGstin: invoiceBuyerGstin,
          gstRateBp: Number(invoiceRateBp),
        },
      },
      {
        onSuccess: () => {
          setInvoicingId(null);
          setInvoiceBuyerGstin('');
        },
      },
    );
  };

  if (!session?.can('sales', 'view'))
    return <p className="p-6">You do not have access to sales.</p>;
  if (projects.isLoading) return <LoadingState label="Loading development projects…" />;
  if (projects.isError)
    return (
      <ErrorState
        title="Could not load projects"
        description="Try again when the connection is available."
      />
    );
  if (developmentProjects.length === 0)
    return (
      <main className="space-y-6 p-6">
        <PageHeader
          title="Sales"
          description="Leads, development units, bookings and collections."
        />
        <EmptyState
          title="No development projects are assigned"
          description="Sales records are available only for development projects."
        />
      </main>
    );

  return (
    <main className="space-y-6 p-6">
      <PageHeader
        title="Sales"
        description="Manage development leads, units, bookings, tax invoices and collections. Booking price is the pre-GST base; verify property GST treatment and invoice wording with the company CA before go-live."
      />
      <label className="block max-w-xl space-y-1 text-sm font-medium">
        Development project
        <NativeSelect
          aria-label="Development project"
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            resetLead();
            setUnitId(null);
          }}
        >
          {developmentProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      {project && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Summary label="Available units" value={String(summary.available)} />
          <Summary label="Active leads" value={String(summary.activeLeads)} />
          <Summary label="Confirmed bookings" value={String(summary.bookings)} />
          <Summary label="Booking balance" value={money(summary.outstanding)} />
        </div>
      )}
      <div className="flex flex-wrap gap-2" aria-label="Sales sections">
        {(['leads', 'units', 'bookings'] as const).map((value) => (
          <Button
            key={value}
            variant={section === value ? 'primary' : 'outline'}
            onClick={() => setSection(value)}
          >
            {value[0]!.toUpperCase() + value.slice(1)}
          </Button>
        ))}
      </div>
      {formError && (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      )}

      {section === 'leads' && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
          {session.can('sales', leadId ? 'edit' : 'create') && (
            <Card>
              <CardHeader>
                <CardTitle>{leadId ? 'Edit lead' : 'Add a lead'}</CardTitle>
                <CardDescription>
                  Contact details are visible only to users with Sales access on this project.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={submitLead}>
                  <Input
                    aria-label="Lead name"
                    placeholder="Name"
                    required
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                  />
                  <Input
                    aria-label="Phone"
                    placeholder="Phone"
                    value={leadPhone}
                    onChange={(e) => setLeadPhone(e.target.value)}
                  />
                  <Input
                    aria-label="Email"
                    placeholder="Email"
                    type="email"
                    value={leadEmail}
                    onChange={(e) => setLeadEmail(e.target.value)}
                  />
                  <NativeSelect
                    aria-label="Lead source"
                    value={leadSource || options.data?.leadSources[0] || ''}
                    onChange={(e) => setLeadSource(e.target.value)}
                  >
                    {(options.data?.leadSources ?? []).map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </NativeSelect>
                  <Input
                    aria-label="Expected budget in rupees"
                    placeholder="Expected budget (₹)"
                    inputMode="decimal"
                    value={leadBudget}
                    onChange={(e) => setLeadBudget(e.target.value)}
                  />
                  {leadId && (
                    <NativeSelect
                      aria-label="Lead status"
                      value={leadStatus}
                      onChange={(e) => setLeadStatus(e.target.value as SalesLeadStatus)}
                    >
                      {Object.entries(LEAD_STATUS).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                  <Input
                    className="sm:col-span-2"
                    aria-label="Lead note"
                    placeholder="Notes"
                    value={leadNote}
                    onChange={(e) => setLeadNote(e.target.value)}
                  />
                  <div className="flex gap-2 sm:col-span-2">
                    <Button type="submit" disabled={createLead.isPending || updateLead.isPending}>
                      {leadId ? 'Save changes' : 'Add lead'}
                    </Button>
                    {leadId && (
                      <Button type="button" variant="outline" onClick={resetLead}>
                        Cancel
                      </Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
          <section className="space-y-3" aria-label="Leads">
            {(leads.data ?? []).length === 0 ? (
              <EmptyState
                title="No leads yet"
                description="Add the first enquiry for this project."
              />
            ) : (
              (leads.data ?? []).map((lead) => (
                <Card key={lead.id}>
                  <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-5">
                    <div>
                      <h2 className="font-semibold">{lead.name}</h2>
                      <p className="text-sm text-muted-foreground">
                        {[lead.phone, lead.email, lead.source].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-sm">
                        {lead.expectedBudgetPaise
                          ? `Budget ${money(lead.expectedBudgetPaise)}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge>{LEAD_STATUS[lead.status]}</Badge>
                      {session.can('sales', 'edit') && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setLeadId(lead.id);
                            setLeadName(lead.name);
                            setLeadPhone(lead.phone ?? '');
                            setLeadEmail(lead.email ?? '');
                            setLeadSource(lead.source);
                            setLeadBudget(rupeesInput(lead.expectedBudgetPaise));
                            setLeadNote(lead.note ?? '');
                            setLeadStatus(lead.status);
                          }}
                        >
                          Edit
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </section>
        </div>
      )}

      {section === 'units' && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
          {session.can('sales', unitId ? 'edit' : 'create') && (
            <Card>
              <CardHeader>
                <CardTitle>{unitId ? 'Edit unit' : 'Add a unit'}</CardTitle>
                <CardDescription>
                  Unit types come from Admin sales defaults. Unit prices use integer paise on the
                  server.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={submitUnit}>
                  <Input
                    aria-label="Unit code"
                    placeholder="Unit code"
                    required
                    value={unitCode}
                    onChange={(e) => setUnitCode(e.target.value)}
                  />
                  <NativeSelect
                    aria-label="Unit type"
                    value={unitType || options.data?.unitTypes[0] || ''}
                    onChange={(e) => setUnitType(e.target.value)}
                  >
                    {(options.data?.unitTypes ?? []).map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </NativeSelect>
                  <Input
                    aria-label="Area"
                    placeholder="Area / size"
                    value={unitArea}
                    onChange={(e) => setUnitArea(e.target.value)}
                  />
                  <Input
                    aria-label="Unit price in rupees"
                    placeholder="Price (₹)"
                    inputMode="decimal"
                    required
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                  />
                  {unitId && (
                    <NativeSelect
                      aria-label="Unit status"
                      value={unitStatus}
                      onChange={(e) => setUnitStatus(e.target.value as SalesUnitStatus)}
                    >
                      {(['available', 'inactive'] as const).map((s) => (
                        <option key={s} value={s}>
                          {UNIT_STATUS[s]}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                  <div className="flex gap-2 sm:col-span-2">
                    <Button type="submit" disabled={createUnit.isPending || updateUnit.isPending}>
                      {unitId ? 'Save changes' : 'Add unit'}
                    </Button>
                    {unitId && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setUnitId(null);
                          setUnitCode('');
                          setUnitArea('');
                          setUnitPrice('');
                        }}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
          <section className="space-y-3" aria-label="Saleable units">
            {(units.data ?? []).length === 0 ? (
              <EmptyState
                title="No units yet"
                description="Add the development project's first saleable unit."
              />
            ) : (
              (units.data ?? []).map((unit) => (
                <Card key={unit.id}>
                  <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-5">
                    <div>
                      <h2 className="font-semibold">
                        {unit.code} · {unit.unitType}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        {[unit.blockName, unit.area].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-sm">{money(unit.pricePaise)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge>{UNIT_STATUS[unit.status]}</Badge>
                      {session.can('sales', 'edit') &&
                        ['available', 'inactive'].includes(unit.status) && (
                          <Button
                            variant="outline"
                            onClick={() => {
                              setUnitId(unit.id);
                              setUnitCode(unit.code);
                              setUnitType(unit.unitType);
                              setUnitArea(unit.area ?? '');
                              setUnitPrice(rupeesInput(unit.pricePaise));
                              setUnitStatus(unit.status);
                            }}
                          >
                            Edit
                          </Button>
                        )}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </section>
        </div>
      )}

      {section === 'bookings' && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
          {session.can('sales', 'create') && (
            <Card>
              <CardHeader>
                <CardTitle>Create a booking draft</CardTitle>
                <CardDescription>
                  Confirmation reserves the unit. Collections are recorded in paise and cannot
                  exceed the booked balance.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={submitBooking}>
                  <NativeSelect
                    aria-label="Available unit"
                    value={bookingUnitId}
                    required
                    onChange={(e) => {
                      setBookingUnitId(e.target.value);
                      const u = availableUnits.find((x) => x.id === e.target.value);
                      if (u) setBookingPrice(rupeesInput(u.pricePaise));
                    }}
                  >
                    {availableUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code} · {u.unitType}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    aria-label="Related lead"
                    value={bookingLeadId}
                    onChange={(e) => setBookingLeadId(e.target.value)}
                  >
                    <option value="">No linked lead</option>
                    {(leads.data ?? [])
                      .filter((l) => l.status !== 'lost')
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                  </NativeSelect>
                  <Input
                    aria-label="Buyer name"
                    placeholder="Buyer name"
                    required
                    value={buyer}
                    onChange={(e) => setBuyer(e.target.value)}
                  />
                  <Input
                    aria-label="Buyer phone"
                    placeholder="Buyer phone"
                    value={buyerPhone}
                    onChange={(e) => setBuyerPhone(e.target.value)}
                  />
                  <Input
                    aria-label="Buyer email"
                    placeholder="Buyer email"
                    type="email"
                    value={buyerEmail}
                    onChange={(e) => setBuyerEmail(e.target.value)}
                  />
                  <Input
                    aria-label="Booking date"
                    type="date"
                    required
                    value={bookingDate}
                    onChange={(e) => setBookingDate(e.target.value)}
                  />
                  <Input
                    aria-label="Sale price in rupees"
                    placeholder="Agreed price (₹)"
                    inputMode="decimal"
                    required
                    value={bookingPrice}
                    onChange={(e) => setBookingPrice(e.target.value)}
                  />
                  <Button
                    type="submit"
                    disabled={createBooking.isPending || !availableUnits.length}
                  >
                    Create booking draft
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}
          <section className="space-y-3" aria-label="Bookings">
            {(bookings.data ?? []).length === 0 ? (
              <EmptyState
                title="No bookings yet"
                description="Draft and confirmed bookings will appear here."
              />
            ) : (
              (bookings.data ?? []).map((booking) => (
                <Card key={booking.id}>
                  <CardContent className="space-y-3 pt-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-semibold">
                          {booking.number} · {booking.unitCode}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                          {booking.buyerName} · {booking.bookedOn}
                        </p>
                        <p className="text-sm">
                          Price {money(booking.salePricePaise)} · Collected{' '}
                          {money(booking.collectedPaise)} · Balance {money(booking.balancePaise)}
                        </p>
                      </div>
                      <Badge>{booking.status}</Badge>
                    </div>
                    {booking.invoice ? (
                      <div className="rounded-md border border-border bg-surface-muted p-3 text-sm">
                        <p className="font-semibold">Tax invoice {booking.invoice.number}</p>
                        <p>
                          {booking.invoice.issueDate} · GST{' '}
                          {formatRateBp(booking.invoice.gstRateBp)}
                        </p>
                        <p>
                          Taxable {money(booking.invoice.taxablePaise)} · Total{' '}
                          {money(booking.invoice.totalPaise)}
                        </p>
                        <p>
                          {booking.invoice.igstPaise !== '0'
                            ? `IGST ${money(booking.invoice.igstPaise)}`
                            : `CGST ${money(booking.invoice.cgstPaise)} · SGST ${money(booking.invoice.sgstPaise)}`}
                        </p>
                      </div>
                    ) : null}
                    {booking.collections.length > 0 && (
                      <ul className="space-y-1 border-t pt-2 text-sm">
                        {booking.collections.map((row) => (
                          <li key={row.id}>
                            {row.receivedOn} · {money(row.amountPaise)} · {row.method}
                            {row.reference ? ` · ${row.reference}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {booking.status === 'draft' && session.can('sales', 'approve') && (
                        <Button
                          onClick={() =>
                            bookingAction.mutate({
                              id: booking.id,
                              action: 'confirm',
                              expectedUpdatedAt: booking.updatedAt,
                            })
                          }
                        >
                          Confirm booking
                        </Button>
                      )}
                      {booking.status !== 'cancelled' && session.can('sales', 'approve') && (
                        <Button
                          variant="outline"
                          onClick={() =>
                            bookingAction.mutate({
                              id: booking.id,
                              action: 'cancel',
                              expectedUpdatedAt: booking.updatedAt,
                            })
                          }
                        >
                          Cancel booking
                        </Button>
                      )}
                      {booking.status === 'confirmed' &&
                        !booking.invoice &&
                        session.can('sales', 'create') && (
                          <Button
                            variant="outline"
                            onClick={() => {
                              setInvoicingId(invoicingId === booking.id ? null : booking.id);
                              setInvoiceDescription(`${booking.unitCode} development unit`);
                              setInvoiceBuyerState('');
                              setInvoiceBuyerGstin('');
                              setInvoiceRateBp('');
                            }}
                          >
                            Issue tax invoice
                          </Button>
                        )}
                      {booking.status === 'confirmed' &&
                        BigInt(booking.balancePaise) > 0n &&
                        session.can('sales', 'create') && (
                          <Button
                            variant="outline"
                            onClick={() => {
                              setCollectingId(collectingId === booking.id ? null : booking.id);
                              setCollectionMethod(options.data?.collectionMethods[0] ?? '');
                            }}
                          >
                            Record collection
                          </Button>
                        )}
                    </div>
                    {invoicingId === booking.id && !booking.invoice && (
                      <form
                        className="grid gap-2 border-t pt-3 sm:grid-cols-2"
                        onSubmit={(event) => submitInvoice(event, booking.id)}
                      >
                        <Input
                          aria-label="Invoice date"
                          type="date"
                          required
                          value={invoiceDate}
                          onChange={(e) => setInvoiceDate(e.target.value)}
                        />
                        <Input
                          aria-label="Invoice description"
                          required
                          value={invoiceDescription}
                          onChange={(e) => setInvoiceDescription(e.target.value)}
                        />
                        <NativeSelect
                          aria-label="Buyer state"
                          required
                          value={invoiceBuyerState}
                          onChange={(e) => setInvoiceBuyerState(e.target.value)}
                        >
                          <option value="">Buyer state</option>
                          {INDIAN_STATES.map((state) => (
                            <option key={state.code} value={state.code}>
                              {state.code} · {state.name}
                            </option>
                          ))}
                        </NativeSelect>
                        <NativeSelect
                          aria-label="Dated GST rate"
                          required
                          value={invoiceRateBp || String(invoiceRates.data?.ratesBp[0] ?? '')}
                          onChange={(e) => setInvoiceRateBp(e.target.value)}
                        >
                          <option value="">GST rate</option>
                          {(invoiceRates.data?.ratesBp ?? []).map((rate) => (
                            <option key={rate} value={rate}>
                              {formatRateBp(rate)}
                            </option>
                          ))}
                        </NativeSelect>
                        <Input
                          className="sm:col-span-2"
                          aria-label="Buyer GSTIN"
                          placeholder="Buyer GSTIN (optional)"
                          value={invoiceBuyerGstin}
                          onChange={(e) => setInvoiceBuyerGstin(e.target.value.toUpperCase())}
                        />
                        <p className="text-xs text-muted-foreground sm:col-span-2">
                          Rates come from {invoiceRates.data?.source ?? 'Admin dated GST settings'}.
                          The API checks the rate on the invoice date and splits
                          interstate/intrastate tax from the project and buyer states.
                        </p>
                        <div className="flex gap-2 sm:col-span-2">
                          <Button
                            type="submit"
                            disabled={issueInvoice.isPending || !invoiceRates.data?.ratesBp.length}
                          >
                            {issueInvoice.isPending ? 'Issuing…' : 'Issue invoice'}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setInvoicingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    )}
                    {collectingId === booking.id && (
                      <form
                        className="grid gap-2 border-t pt-3 sm:grid-cols-2"
                        onSubmit={(e) => submitCollection(e, booking.id)}
                      >
                        <Input
                          aria-label="Collection amount in rupees"
                          placeholder="Amount (₹)"
                          inputMode="decimal"
                          required
                          value={collectionAmount}
                          onChange={(e) => setCollectionAmount(e.target.value)}
                        />
                        <NativeSelect
                          aria-label="Collection method"
                          value={collectionMethod}
                          onChange={(e) => setCollectionMethod(e.target.value)}
                        >
                          {(options.data?.collectionMethods ?? []).map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </NativeSelect>
                        <Input
                          aria-label="Collection reference"
                          placeholder="Reference (optional)"
                          value={collectionReference}
                          onChange={(e) => setCollectionReference(e.target.value)}
                        />
                        <Button type="submit" disabled={collection.isPending}>
                          Save collection
                        </Button>
                      </form>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}
