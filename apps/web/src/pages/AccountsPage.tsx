import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  formatINR,
  fromPaiseString,
  formatRateBp,
  gstRatesOn,
  poLineMoney,
  poSupplyType,
  rupees,
  toIsoDateInIndia,
} from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useGstRates } from '@/data/purchase-orders';
import {
  useApproveVendorBill,
  useApprovePayment,
  useBillMatchOptions,
  useCreatePayment,
  useCreateVendorBill,
  useMarkPaymentPaid,
  usePaymentMethods,
  usePayments,
  useReturnPayment,
  useReturnVendorBill,
  useSubmitPayment,
  useSubmitVendorBill,
  useUpdatePayment,
  useUpdateVendorBill,
  useVendorBills,
} from '@/data/accounts';

const today = () => toIsoDateInIndia(new Date());
const money = (p: string) => formatINR(fromPaiseString(p));
const rupeeTextToPaise = (value: string) => rupees(value).toString();
const paiseToRupeeText = (value: string) => {
  const p = BigInt(value);
  return `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
};

export function AccountsPage() {
  usePageTitle('Bills and payments');
  const session = useSession();
  const { scope } = useProjectScope();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const canView = session?.can('bills_payments', 'view') ?? false;
  const canCreate = session?.can('bills_payments', 'create') ?? false;
  const canApprove = session?.can('bills_payments', 'approve') ?? false;
  const canEdit = session?.can('bills_payments', 'edit') ?? false;
  const bills = useVendorBills(projectId, canView);
  const payments = usePayments(projectId, canView);
  const paymentMethods = usePaymentMethods(canView);
  const options = useBillMatchOptions(projectId, canCreate);
  const gstQuery = useGstRates(canCreate);
  const createBill = useCreateVendorBill();
  const updateBill = useUpdateVendorBill();
  const submitBill = useSubmitVendorBill();
  const approveBill = useApproveVendorBill();
  const returnBill = useReturnVendorBill();
  const createPayment = useCreatePayment();
  const updatePayment = useUpdatePayment();
  const submitPayment = useSubmitPayment();
  const approvePayment = useApprovePayment();
  const returnPayment = useReturnPayment();
  const markPaid = useMarkPaymentPaid();
  const [tab, setTab] = useState<'bills' | 'payments'>('bills');
  const [billProject, setBillProject] = useState(projectId ?? '');
  const [vendorId, setVendorId] = useState('');
  const [poId, setPoId] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [dueDate, setDueDate] = useState(today());
  const [poLineId, setPoLineId] = useState('');
  const [receiptLineId, setReceiptLineId] = useState('');
  const [qty, setQty] = useState('1');
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState('each');
  const [rate, setRate] = useState('');
  const [gstBp, setGstBp] = useState(0);
  const [extraBillLines, setExtraBillLines] = useState<
    { poLineId: string; receiptLineId: string; quantity: string }[]
  >([]);
  const [nonPoReason, setNonPoReason] = useState('');
  const [paymentBill, setPaymentBill] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [extraAllocations, setExtraAllocations] = useState<{ billId: string; amount: string }[]>(
    [],
  );
  const [paymentDate, setPaymentDate] = useState(today());
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const actionNotes: Record<string, string> = {};
  const [editingBill, setEditingBill] = useState<{ id: string; expectedUpdatedAt: string } | null>(
    null,
  );
  const [editingPayment, setEditingPayment] = useState<{
    id: string;
    expectedUpdatedAt: string;
  } | null>(null);

  const selectedPo = options.data?.purchaseOrders.find((p) => p.id === poId);
  const selectedLine = selectedPo?.lines.find((l) => l.purchaseOrderLineId === poLineId);
  const selectedReceipt = selectedLine?.receipts.find((r) => r.receiptLineId === receiptLineId);
  const projectRows = options.data?.projects ?? [];
  const billablePos = (options.data?.purchaseOrders ?? []).filter(
    (p) => !billProject || p.projectId === billProject,
  );
  const availableGst = useMemo(
    () => (gstQuery.data ? (gstRatesOn(gstQuery.data, invoiceDate) ?? []) : []),
    [gstQuery.data, invoiceDate],
  );
  const isInterState = selectedPo?.supplyType === 'inter';
  const selectedVendor = options.data?.vendors.find((v) => v.id === vendorId);
  const selectedProject = projectRows.find((p) => p.id === billProject);
  const nonPoSupply = selectedVendor
    ? poSupplyType(
        { stateCode: selectedVendor.stateCode, gstin: null },
        selectedProject?.stateCode ?? options.data?.companyStateCode ?? null,
      ).supply
    : 'intra';
  let computed: ReturnType<typeof poLineMoney> | null = null;
  try {
    const ratePaise = selectedLine?.ratePaise ?? (rate ? rupeeTextToPaise(rate) : '0');
    if (BigInt(ratePaise) >= 0n)
      computed = poLineMoney(
        qty,
        fromPaiseString(ratePaise),
        selectedLine?.discountBp ?? 0,
        selectedLine?.gstRateBp ?? gstBp,
        selectedPo ? (isInterState ? 'inter' : 'intra') : nonPoSupply,
      );
  } catch {
    computed = null;
  }
  const outstandingBills = (bills.data ?? []).filter(
    (b) => ['approved', 'part_paid'].includes(b.status) && BigInt(b.outstandingPaise) > 0n,
  );
  const chosenBill = outstandingBills.find((b) => b.id === paymentBill);
  const relatedBills = chosenBill
    ? outstandingBills.filter(
        (b) => b.projectId === chosenBill.projectId && b.vendorId === chosenBill.vendorId,
      )
    : [];

  useEffect(() => {
    if (paymentMethods.data?.length && !paymentMethods.data.some((x) => x.key === method))
      // eslint-disable-next-line react-hooks/set-state-in-effect -- choose the company default for an untouched form field
      setMethod(paymentMethods.data[0]!.key);
  }, [paymentMethods.data, method]);

  if (!session) return null;
  if (!canView)
    return (
      <div className="space-y-6">
        <PageHeader title="Bills and payments" />
        <p className="text-sm text-muted-foreground">
          You do not have access to bills or payments.
        </p>
      </div>
    );
  if (bills.isLoading || payments.isLoading) return <LoadingState label="Loading accounts…" />;
  if (bills.error || payments.error || paymentMethods.error)
    return (
      <ErrorState
        title="Could not load bills and payments"
        description="Try again in a moment."
        onRetry={() => {
          void bills.refetch();
          void payments.refetch();
          void paymentMethods.refetch();
        }}
      />
    );

  const err =
    createBill.error ||
    updateBill.error ||
    submitBill.error ||
    approveBill.error ||
    returnBill.error ||
    createPayment.error ||
    updatePayment.error ||
    submitPayment.error ||
    approvePayment.error ||
    returnPayment.error ||
    markPaid.error;
  const action = (run: () => Promise<unknown>) => {
    void run().catch(() => undefined);
  };
  const createBillForm = (event: FormEvent) => {
    event.preventDefault();
    if (
      !billProject ||
      !vendorId ||
      !computed ||
      (poId &&
        (!poLineId ||
          !receiptLineId ||
          extraBillLines.some((l) => !l.poLineId || !l.receiptLineId)))
    )
      return;
    const line = (
      poLine: typeof selectedLine,
      receiptId: string,
      quantity: string,
      nonPo = false,
    ) => {
      const calc = poLine
        ? poLineMoney(
            quantity,
            fromPaiseString(poLine.ratePaise),
            poLine.discountBp,
            poLine.gstRateBp,
            isInterState ? 'inter' : 'intra',
          )
        : computed!;
      return {
        ...(poLine && !nonPo
          ? { purchaseOrderLineId: poLine.purchaseOrderLineId, receiptLineId: receiptId }
          : {}),
        description: poLine?.description ?? description,
        unit: poLine?.unit ?? unit,
        quantity,
        ratePaise: poLine?.ratePaise ?? rupeeTextToPaise(rate),
        taxablePaise: calc.taxable.toString(),
        gstRateBp: poLine?.gstRateBp ?? gstBp,
        cgstPaise: calc.cgst.toString(),
        sgstPaise: calc.sgst.toString(),
        igstPaise: calc.igst.toString(),
      };
    };
    let lines;
    try {
      lines = [
        line(poId ? selectedLine : undefined, receiptLineId, qty, !poId),
        ...extraBillLines.map((extra) => {
          const poLine = selectedPo?.lines.find((l) => l.purchaseOrderLineId === extra.poLineId);
          if (!poLine) throw new Error('Choose a valid PO line.');
          return line(poLine, extra.receiptLineId, extra.quantity);
        }),
      ];
    } catch {
      return;
    }
    const values = {
      projectId: billProject,
      vendorId,
      supplierInvoiceNumber: invoiceNo,
      invoiceDate,
      dueDate,
      ...(poId ? { purchaseOrderId: poId } : { nonPoReason }),
      lines,
    };
    if (editingBill)
      action(() =>
        updateBill.mutateAsync({ ...editingBill, values }).then((v) => {
          setEditingBill(null);
          return v;
        }),
      );
    else action(() => createBill.mutateAsync(values));
  };
  const createPaymentForm = (event: FormEvent) => {
    event.preventDefault();
    if (!chosenBill || !paymentAmount || extraAllocations.some((a) => !a.billId || !a.amount))
      return;
    let allocations: { billId: string; amountPaise: string }[];
    try {
      allocations = [
        { billId: chosenBill.id, amountPaise: rupeeTextToPaise(paymentAmount) },
        ...extraAllocations.map((a) => ({
          billId: a.billId,
          amountPaise: rupeeTextToPaise(a.amount),
        })),
      ];
    } catch {
      return;
    }
    const values = {
      projectId: chosenBill.projectId,
      vendorId: chosenBill.vendorId,
      paymentDate,
      method,
      reference,
      allocations,
    };
    if (editingPayment)
      action(() =>
        updatePayment.mutateAsync({ ...editingPayment, values }).then((v) => {
          setEditingPayment(null);
          return v;
        }),
      );
    else action(() => createPayment.mutateAsync(values));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bills and payments"
        description="Match supplier invoices to accepted deliveries, approve bills, and record bill allocations paid."
      />
      <div className="flex gap-2" role="tablist" aria-label="Accounts areas">
        <Button
          type="button"
          variant={tab === 'bills' ? 'primary' : 'secondary'}
          role="tab"
          aria-selected={tab === 'bills'}
          onClick={() => setTab('bills')}
        >
          Vendor bills
        </Button>
        <Button
          type="button"
          variant={tab === 'payments' ? 'primary' : 'secondary'}
          role="tab"
          aria-selected={tab === 'payments'}
          onClick={() => setTab('payments')}
        >
          Payments
        </Button>
      </div>
      {tab === 'bills' ? (
        <>
          {canCreate && (
            <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
              <h2 className="font-semibold">
                {editingBill ? 'Edit draft supplier bill' : 'Register a supplier bill'}
              </h2>
              <form className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" onSubmit={createBillForm}>
                <label className="space-y-1 text-sm">
                  Project
                  <NativeSelect
                    required
                    value={billProject}
                    disabled={scope.kind === 'project'}
                    onChange={(e) => {
                      setBillProject(e.target.value);
                      setPoId('');
                    }}
                  >
                    <option value="">Choose project</option>
                    {projectRows.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.name}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="space-y-1 text-sm">
                  Bill source
                  <NativeSelect
                    value={poId ? 'po' : 'nonpo'}
                    onChange={(e) => {
                      const next = e.target.value === 'po' ? billablePos[0] : undefined;
                      setPoId(next?.id ?? '');
                      setVendorId(next?.vendorId ?? vendorId);
                      setExtraBillLines([]);
                      if (next) setBillProject(next.projectId);
                    }}
                  >
                    <option value="nonpo">Non-PO overhead</option>
                    <option value="po" disabled={billablePos.length === 0}>
                      Match a purchase order
                    </option>
                  </NativeSelect>
                </label>
                {poId ? (
                  <label className="space-y-1 text-sm md:col-span-2">
                    Purchase order
                    <NativeSelect
                      required
                      value={poId}
                      onChange={(e) => {
                        const p = billablePos.find((x) => x.id === e.target.value);
                        setPoId(e.target.value);
                        setVendorId(p?.vendorId ?? '');
                        setPoLineId('');
                        setReceiptLineId('');
                        setExtraBillLines([]);
                      }}
                    >
                      <option value="">Choose issued order</option>
                      {billablePos.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.number} · {p.projectCode} · {p.vendorName}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                ) : (
                  <label className="space-y-1 text-sm">
                    Vendor
                    <NativeSelect
                      required
                      value={vendorId}
                      onChange={(e) => setVendorId(e.target.value)}
                    >
                      <option value="">Choose vendor</option>
                      {options.data?.vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                )}
                <label className="space-y-1 text-sm">
                  Supplier invoice number
                  <Input
                    required
                    maxLength={80}
                    value={invoiceNo}
                    onChange={(e) => setInvoiceNo(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  Invoice date
                  <Input
                    required
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  Due date
                  <Input
                    required
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </label>
                {poId ? (
                  <>
                    <label className="space-y-1 text-sm">
                      Received PO line
                      <NativeSelect
                        required
                        value={poLineId}
                        onChange={(e) => {
                          setPoLineId(e.target.value);
                          setReceiptLineId('');
                        }}
                      >
                        <option value="">Choose line</option>
                        {selectedPo?.lines.map((l) => (
                          <option key={l.purchaseOrderLineId} value={l.purchaseOrderLineId}>
                            {l.description} · {l.unit} · {money(l.ratePaise)}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1 text-sm">
                      Posted receipt
                      <NativeSelect
                        required
                        value={receiptLineId}
                        onChange={(e) => setReceiptLineId(e.target.value)}
                      >
                        <option value="">Choose receipt line</option>
                        {selectedLine?.receipts.map((r) => (
                          <option key={r.receiptLineId} value={r.receiptLineId}>
                            {r.receiptNumber} · remaining {r.acceptedRemaining}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1 text-sm">
                      Bill quantity
                      <Input
                        required
                        inputMode="decimal"
                        max={selectedReceipt?.acceptedRemaining}
                        value={qty}
                        onChange={(e) => setQty(e.target.value)}
                      />
                    </label>
                    {extraBillLines.map((extra, index) => {
                      const extraLine = selectedPo?.lines.find(
                        (l) => l.purchaseOrderLineId === extra.poLineId,
                      );
                      const extraReceipt = extraLine?.receipts.find(
                        (r) => r.receiptLineId === extra.receiptLineId,
                      );
                      return (
                        <div
                          key={index}
                          className="grid gap-3 md:col-span-2 md:grid-cols-3 xl:col-span-4 xl:grid-cols-4"
                        >
                          <label className="space-y-1 text-sm">
                            Additional PO line
                            <NativeSelect
                              required
                              value={extra.poLineId}
                              onChange={(e) =>
                                setExtraBillLines((rows) =>
                                  rows.map((x, i) =>
                                    i === index
                                      ? { ...x, poLineId: e.target.value, receiptLineId: '' }
                                      : x,
                                  ),
                                )
                              }
                            >
                              <option value="">Choose line</option>
                              {selectedPo?.lines.map((l) => (
                                <option key={l.purchaseOrderLineId} value={l.purchaseOrderLineId}>
                                  {l.description} · {money(l.ratePaise)}
                                </option>
                              ))}
                            </NativeSelect>
                          </label>
                          <label className="space-y-1 text-sm">
                            Posted receipt
                            <NativeSelect
                              required
                              value={extra.receiptLineId}
                              onChange={(e) => {
                                const r = extraLine?.receipts.find(
                                  (x) => x.receiptLineId === e.target.value,
                                );
                                setExtraBillLines((rows) =>
                                  rows.map((x, i) =>
                                    i === index
                                      ? {
                                          ...x,
                                          receiptLineId: e.target.value,
                                          quantity: r?.acceptedRemaining ?? '1',
                                        }
                                      : x,
                                  ),
                                );
                              }}
                            >
                              <option value="">Choose receipt</option>
                              {extraLine?.receipts.map((r) => (
                                <option key={r.receiptLineId} value={r.receiptLineId}>
                                  {r.receiptNumber} · remaining {r.acceptedRemaining}
                                </option>
                              ))}
                            </NativeSelect>
                          </label>
                          <label className="space-y-1 text-sm">
                            Bill quantity
                            <Input
                              required
                              inputMode="decimal"
                              max={extraReceipt?.acceptedRemaining}
                              value={extra.quantity}
                              onChange={(e) =>
                                setExtraBillLines((rows) =>
                                  rows.map((x, i) =>
                                    i === index ? { ...x, quantity: e.target.value } : x,
                                  ),
                                )
                              }
                            />
                          </label>
                          <div className="self-end">
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() =>
                                setExtraBillLines((rows) => rows.filter((_, i) => i !== index))
                              }
                            >
                              Remove line
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                    {poId && (
                      <div className="md:col-span-2 xl:col-span-4">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() =>
                            setExtraBillLines((rows) => [
                              ...rows,
                              { poLineId: '', receiptLineId: '', quantity: '1' },
                            ])
                          }
                        >
                          Add another bill line
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <label className="space-y-1 text-sm">
                      Description
                      <Input
                        required
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      Unit
                      <Input required value={unit} onChange={(e) => setUnit(e.target.value)} />
                    </label>
                    <label className="space-y-1 text-sm">
                      Quantity
                      <Input
                        required
                        inputMode="decimal"
                        value={qty}
                        onChange={(e) => setQty(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      Rate (₹)
                      <Input
                        required
                        inputMode="decimal"
                        value={rate}
                        onChange={(e) => setRate(e.target.value)}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      GST rate
                      <NativeSelect
                        value={gstBp}
                        onChange={(e) => setGstBp(Number(e.target.value))}
                      >
                        {availableGst.map((bp) => (
                          <option key={bp} value={bp}>
                            {formatRateBp(bp)}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1 text-sm md:col-span-2">
                      Why is this not linked to a PO?
                      <Input
                        required
                        maxLength={500}
                        value={nonPoReason}
                        onChange={(e) => setNonPoReason(e.target.value)}
                      />
                    </label>
                  </>
                )}
                {computed && (
                  <p className="text-sm md:col-span-2 xl:col-span-4">
                    Primary line total: <strong>{money(computed.total.toString())}</strong> · tax{' '}
                    {money(computed.tax.toString())}.{' '}
                    {selectedReceipt
                      ? `Accepted quantity remaining: ${selectedReceipt.acceptedRemaining}.`
                      : ''}{' '}
                    Extra lines are calculated when saved.
                  </p>
                )}
                {err && (
                  <p role="alert" className="text-sm text-danger md:col-span-2">
                    The action failed. Reload the records and check the bill before retrying.
                  </p>
                )}
                <div className="flex gap-2">
                  <Button type="submit" loading={createBill.isPending || updateBill.isPending}>
                    {editingBill ? 'Update draft bill' : 'Save draft bill'}
                  </Button>
                  {editingBill && (
                    <Button type="button" variant="secondary" onClick={() => setEditingBill(null)}>
                      Stop editing
                    </Button>
                  )}
                </div>
              </form>
            </section>
          )}
          <section className="space-y-3">
            <h2 className="font-semibold">Vendor bills</h2>
            {bills.data?.length ? (
              bills.data.map((b) => (
                <article
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4"
                >
                  <div>
                    <h3 className="font-semibold">
                      {b.number ?? 'Draft'} · {b.vendorName} · {b.supplierInvoiceNumber}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {b.projectCode} · {b.invoiceDate} · due {b.dueDate} · {b.status} ·{' '}
                      {money(b.totalPaise)} · outstanding {money(b.outstandingPaise)}
                    </p>
                    {b.purchaseOrderNumber && (
                      <p className="text-xs text-muted-foreground">
                        Matched to {b.purchaseOrderNumber}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {b.status === 'draft' && canEdit && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const line = b.lines[0];
                          if (!line) return;
                          setEditingBill({ id: b.id, expectedUpdatedAt: b.updatedAt });
                          setBillProject(b.projectId);
                          setVendorId(b.vendorId);
                          setPoId(b.purchaseOrderId ?? '');
                          setInvoiceNo(b.supplierInvoiceNumber);
                          setInvoiceDate(b.invoiceDate);
                          setDueDate(b.dueDate);
                          setPoLineId(line.purchaseOrderLineId ?? '');
                          setReceiptLineId(line.receiptLineId ?? '');
                          setQty(line.quantity);
                          setDescription(line.description);
                          setUnit(line.unit);
                          setRate(paiseToRupeeText(line.ratePaise));
                          setGstBp(line.gstRateBp);
                          setNonPoReason(b.nonPoReason ?? '');
                          setExtraBillLines(
                            b.lines.slice(1).map((x) => ({
                              poLineId: x.purchaseOrderLineId ?? '',
                              receiptLineId: x.receiptLineId ?? '',
                              quantity: x.quantity,
                            })),
                          );
                          setTab('bills');
                        }}
                      >
                        Edit
                      </Button>
                    )}
                    {b.status === 'draft' && canCreate && (
                      <Button
                        size="sm"
                        onClick={() =>
                          action(() =>
                            submitBill.mutateAsync({ id: b.id, expectedUpdatedAt: b.updatedAt }),
                          )
                        }
                      >
                        Submit
                      </Button>
                    )}
                    {b.status === 'submitted' && canApprove && (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            action(() =>
                              approveBill.mutateAsync({ id: b.id, expectedUpdatedAt: b.updatedAt }),
                            )
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            action(() =>
                              returnBill.mutateAsync({
                                id: b.id,
                                expectedUpdatedAt: b.updatedAt,
                                note: actionNotes[b.id] || 'Please revise this bill.',
                              }),
                            )
                          }
                        >
                          Return
                        </Button>
                      </>
                    )}
                  </div>
                </article>
              ))
            ) : (
              <EmptyState
                title="No vendor bills"
                description="Register a supplier invoice after the delivery has been received."
              />
            )}
          </section>
        </>
      ) : (
        <>
          {canCreate && (
            <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
              <h2 className="font-semibold">
                {editingPayment ? 'Edit draft payment voucher' : 'Prepare a payment voucher'}
              </h2>
              <form
                className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
                onSubmit={createPaymentForm}
              >
                <label className="space-y-1 text-sm">
                  Bill
                  <NativeSelect
                    required
                    value={paymentBill}
                    onChange={(e) => {
                      const b = outstandingBills.find((x) => x.id === e.target.value);
                      setPaymentBill(e.target.value);
                      setPaymentAmount(b ? paiseToRupeeText(b.outstandingPaise) : '');
                      setExtraAllocations([]);
                    }}
                  >
                    <option value="">Choose approved bill</option>
                    {outstandingBills.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.vendorName} · {b.supplierInvoiceNumber} · due {money(b.outstandingPaise)}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="space-y-1 text-sm">
                  Amount (₹)
                  <Input
                    required
                    inputMode="decimal"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  Payment date
                  <Input
                    required
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  Method
                  <NativeSelect value={method} onChange={(e) => setMethod(e.target.value)}>
                    {paymentMethods.data?.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="space-y-1 text-sm">
                  Reference
                  <Input
                    maxLength={100}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
                {chosenBill && (
                  <p className="text-sm md:col-span-2">
                    {chosenBill.projectCode} · {chosenBill.vendorName} · balance{' '}
                    {money(chosenBill.outstandingPaise)}
                  </p>
                )}
                {extraAllocations.map((allocation, index) => (
                  <div key={index} className="grid gap-3 md:col-span-2 md:grid-cols-3">
                    <label className="space-y-1 text-sm">
                      Additional bill
                      <NativeSelect
                        required
                        value={allocation.billId}
                        onChange={(e) => {
                          const b = relatedBills.find((x) => x.id === e.target.value);
                          setExtraAllocations((rows) =>
                            rows.map((x, i) =>
                              i === index
                                ? {
                                    billId: e.target.value,
                                    amount: b ? paiseToRupeeText(b.outstandingPaise) : '',
                                  }
                                : x,
                            ),
                          );
                        }}
                      >
                        <option value="">Choose bill</option>
                        {relatedBills
                          .filter(
                            (b) =>
                              b.id !== paymentBill &&
                              !extraAllocations.some((x, i) => i !== index && x.billId === b.id),
                          )
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.supplierInvoiceNumber} · due {money(b.outstandingPaise)}
                            </option>
                          ))}
                      </NativeSelect>
                    </label>
                    <label className="space-y-1 text-sm">
                      Amount (₹)
                      <Input
                        required
                        inputMode="decimal"
                        value={allocation.amount}
                        onChange={(e) =>
                          setExtraAllocations((rows) =>
                            rows.map((x, i) =>
                              i === index ? { ...x, amount: e.target.value } : x,
                            ),
                          )
                        }
                      />
                    </label>
                    <div className="self-end">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          setExtraAllocations((rows) => rows.filter((_, i) => i !== index))
                        }
                      >
                        Remove bill
                      </Button>
                    </div>
                  </div>
                ))}
                {chosenBill &&
                  relatedBills.some(
                    (b) => b.id !== paymentBill && !extraAllocations.some((x) => x.billId === b.id),
                  ) && (
                    <div className="md:col-span-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          setExtraAllocations((rows) => [...rows, { billId: '', amount: '' }])
                        }
                      >
                        Add another bill
                      </Button>
                    </div>
                  )}
                {err && (
                  <p role="alert" className="text-sm text-danger md:col-span-2">
                    The action failed. Reload the records and check the payment before retrying.
                  </p>
                )}
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    loading={createPayment.isPending || updatePayment.isPending}
                    disabled={!chosenBill}
                  >
                    {editingPayment ? 'Update draft payment' : 'Save draft payment'}
                  </Button>
                  {editingPayment && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setEditingPayment(null)}
                    >
                      Stop editing
                    </Button>
                  )}
                </div>
              </form>
            </section>
          )}
          <section className="space-y-3">
            <h2 className="font-semibold">Payments</h2>
            {payments.data?.length ? (
              payments.data.map((p) => (
                <article
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4"
                >
                  <div>
                    <h3 className="font-semibold">
                      {p.number ?? 'Draft'} · {p.vendorName} · {money(p.totalPaise)}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {p.projectCode} · {p.paymentDate} · {p.methodLabel} · {p.status}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {p.allocations
                        .map((a) => `${a.supplierInvoiceNumber}: ${money(a.amountPaise)}`)
                        .join(' · ')}
                    </p>
                    {p.status === 'paid' && BigInt(p.tdsPaise) > 0n && (
                      <p className="text-xs text-muted-foreground">
                        Gross bill settlement {money(p.grossPaise)} · TDS withheld{' '}
                        {money(p.tdsPaise)} · cash paid {money(p.totalPaise)}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {p.status === 'draft' && canEdit && p.allocations.length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const [a, ...rest] = p.allocations;
                          setEditingPayment({ id: p.id, expectedUpdatedAt: p.updatedAt });
                          setPaymentBill(a!.billId);
                          setPaymentAmount(paiseToRupeeText(a!.amountPaise));
                          setExtraAllocations(
                            rest.map((x) => ({
                              billId: x.billId,
                              amount: paiseToRupeeText(x.amountPaise),
                            })),
                          );
                          setPaymentDate(p.paymentDate);
                          setMethod(p.method);
                          setReference(p.reference ?? '');
                          setTab('payments');
                        }}
                      >
                        Edit
                      </Button>
                    )}
                    {p.status === 'draft' && canCreate && (
                      <Button
                        size="sm"
                        onClick={() =>
                          action(() =>
                            submitPayment.mutateAsync({ id: p.id, expectedUpdatedAt: p.updatedAt }),
                          )
                        }
                      >
                        Submit
                      </Button>
                    )}
                    {p.status === 'submitted' && canApprove && (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            action(() =>
                              approvePayment.mutateAsync({
                                id: p.id,
                                expectedUpdatedAt: p.updatedAt,
                              }),
                            )
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            action(() =>
                              returnPayment.mutateAsync({
                                id: p.id,
                                expectedUpdatedAt: p.updatedAt,
                                note: actionNotes[p.id] || 'Please revise this payment.',
                              }),
                            )
                          }
                        >
                          Return
                        </Button>
                      </>
                    )}
                    {p.status === 'approved' && canEdit && (
                      <Button
                        size="sm"
                        onClick={() =>
                          action(() =>
                            markPaid.mutateAsync({
                              id: p.id,
                              expectedUpdatedAt: p.updatedAt,
                              note: actionNotes[p.id] || 'Payment released and recorded.',
                            }),
                          )
                        }
                      >
                        Record paid
                      </Button>
                    )}
                  </div>
                </article>
              ))
            ) : (
              <EmptyState
                title="No payments"
                description="Prepare a payment voucher against an approved bill."
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}
