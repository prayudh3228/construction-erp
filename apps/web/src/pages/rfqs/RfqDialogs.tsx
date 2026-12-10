import {
  basisPointsText,
  formatDate,
  percentToBasisPoints,
  QUOTE_REF_MAX,
  QUOTE_TERMS_MAX,
  RFQ_REASON_MAX,
  RFQ_TERMS_MAX,
  RFQ_TITLE_MAX,
  type RfqDetail,
  type RfqVendorView,
  rupees,
  toIsoDateInIndia,
  toRupeeString,
} from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Money } from '@/components/format';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import {
  invalidateRfqs,
  useAddRfqLines,
  useAddRfqVendors,
  useAvailableRfqLines,
  useAwardRfq,
  useCancelRfq,
  useRevokeRfqAward,
  useRfqVendorOptions,
  useSaveQuotation,
  useUpdateRfq,
} from '@/data/rfqs';
import { quantityShown } from '../documents/common';
import { paiseOf } from '../indents/common';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { CheckRow, isRfqStale, toggle } from './common';

/** Shared shell: a form dialog that reports server errors and a stale copy. */
function FormDialog({
  title,
  description,
  onClose,
  onSubmit,
  pending,
  error,
  confirmLabel,
  danger,
  wide,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
  error: unknown;
  confirmLabel: string;
  danger?: boolean;
  wide?: boolean;
  children?: ReactNode;
}) {
  const queryClient = useQueryClient();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={`max-h-[90vh] overflow-y-auto ${wide ? 'sm:max-w-3xl' : ''}`}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          {children}
          {error && isRfqStale(error) ? (
            <StaleNotice
              what="RFQ"
              onReload={() => {
                void invalidateRfqs(queryClient);
                onClose();
              }}
            />
          ) : (
            <ErrorList error={error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={pending}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const done = (message: string, onClose: () => void) => ({
  onSuccess: () => {
    toast.success(message);
    onClose();
  },
});

/** Title, quote due date and terms (draft or out for quotes). */
export function EditRfqDialog({ rfq, onClose }: { rfq: RfqDetail; onClose: () => void }) {
  const [title, setTitle] = useState(rfq.title);
  const [dueDate, setDueDate] = useState(rfq.dueDate);
  const [terms, setTerms] = useState(rfq.terms ?? '');
  const [tried, setTried] = useState(false);
  const update = useUpdateRfq();
  const problems = {
    title: title.trim() === '' ? 'Give the RFQ a title.' : undefined,
    dueDate: dueDate === '' ? 'Choose the date quotes are due.' : undefined,
  };
  return (
    <FormDialog
      title="Edit RFQ details"
      description="Extend the due date or correct the title and terms."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problems.title || problems.dueDate) return;
        update.mutate(
          {
            id: rfq.id,
            input: {
              title: title.trim(),
              dueDate,
              terms: terms.trim() === '' ? null : terms.trim(),
              expectedUpdatedAt: rfq.updatedAt,
            },
          },
          done('RFQ details saved.', onClose),
        );
      }}
      pending={update.isPending}
      error={update.error}
      confirmLabel="Save details"
    >
      <FormField label="Title" required error={tried ? problems.title : undefined}>
        <Input value={title} maxLength={RFQ_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
      </FormField>
      <FormField label="Quotes due by" required error={tried ? problems.dueDate : undefined}>
        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </FormField>
      <FormField label="Terms for vendors">
        <Textarea
          value={terms}
          maxLength={RFQ_TERMS_MAX}
          onChange={(e) => setTerms(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Add approved indent lines of the project that no live RFQ holds. */
export function AddLinesDialog({ rfq, onClose }: { rfq: RfqDetail; onClose: () => void }) {
  const lines = useAvailableRfqLines(rfq.projectId);
  const [chosen, setChosen] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const add = useAddRfqLines();
  const problem = chosen.length === 0 ? 'Choose at least one line.' : undefined;
  return (
    <FormDialog
      title="Add indent lines"
      description="Approved indent lines of this project that are not on another RFQ."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        add.mutate(
          { id: rfq.id, input: { indentLineIds: chosen, expectedUpdatedAt: rfq.updatedAt } },
          done(`${chosen.length} line${chosen.length === 1 ? '' : 's'} added.`, onClose),
        );
      }}
      pending={add.isPending}
      error={add.error}
      confirmLabel="Add lines"
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">Indent lines</legend>
        {lines.isPending ? (
          <p className="text-sm text-muted-foreground">Loading approved indent lines…</p>
        ) : (lines.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No approved indent lines are waiting for an RFQ on this project.
          </p>
        ) : (
          (lines.data ?? []).map((l) => (
            <CheckRow
              key={l.indentLineId}
              checked={chosen.includes(l.indentLineId)}
              onChange={(on) => setChosen(toggle(chosen, l.indentLineId, on))}
              label={l.description}
              detail={`${quantityShown(l.quantity)} ${l.unit} · ${l.indentNumber ?? 'Indent'} line ${l.position} · needed by ${formatDate(l.requiredBy)}`}
            />
          ))
        )}
      </fieldset>
      {tried && problem && <p className="text-sm text-danger">{problem}</p>}
    </FormDialog>
  );
}

/** Invite more vendors (draft or out for quotes). */
export function InviteVendorsDialog({ rfq, onClose }: { rfq: RfqDetail; onClose: () => void }) {
  const options = useRfqVendorOptions();
  const [chosen, setChosen] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const add = useAddRfqVendors();
  const invited = new Set(rfq.vendors.map((v) => v.partyId));
  const open = (options.data ?? []).filter((o) => !invited.has(o.id));
  const problem = chosen.length === 0 ? 'Choose at least one vendor.' : undefined;
  return (
    <FormDialog
      title="Invite vendors"
      description="Active creditors from the party master."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        add.mutate(
          { id: rfq.id, input: { partyIds: chosen, expectedUpdatedAt: rfq.updatedAt } },
          done('Vendors invited.', onClose),
        );
      }}
      pending={add.isPending}
      error={add.error}
      confirmLabel="Invite"
    >
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Vendors</legend>
        {options.isPending ? (
          <p className="text-sm text-muted-foreground">Loading vendors…</p>
        ) : open.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every active vendor is already invited.</p>
        ) : (
          open.map((v) => (
            <CheckRow
              key={v.id}
              checked={chosen.includes(v.id)}
              onChange={(on) => setChosen(toggle(chosen, v.id, on))}
              label={v.tallyName}
              detail={v.city ?? undefined}
            />
          ))
        )}
      </fieldset>
      {tried && problem && <p className="text-sm text-danger">{problem}</p>}
    </FormDialog>
  );
}

const rupeeText = (paise: string) => (paise === '0' ? '' : toRupeeString(paiseOf(paise)));

/** Rupees as typed -> paise text, or an error. Blank counts as zero when allowed. */
function paiseFrom(text: string, blankZero: boolean): string | { error: string } {
  const t = text.trim().replace(/,/g, '');
  if (t === '') return blankZero ? '0' : { error: 'Enter an amount.' };
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(t)) return { error: 'Use rupees with at most two decimals.' };
  return rupees(t).toString();
}

interface LineEntry {
  rate: string;
  discount: string;
  gst: string;
}

/** Enter or revise one vendor's quotation. A line left without a rate is "not quoted". */
export function QuoteDialog({
  rfq,
  vendor,
  onClose,
}: {
  rfq: RfqDetail;
  vendor: RfqVendorView;
  onClose: () => void;
}) {
  const existing = rfq.quotations.find((q) => q.id === vendor.quotationId);
  const today = toIsoDateInIndia(new Date());
  const [vendorRef, setVendorRef] = useState(existing?.vendorRef ?? '');
  const [quoteDate, setQuoteDate] = useState(existing?.quoteDate ?? today);
  const [validUntil, setValidUntil] = useState(existing?.validUntil ?? '');
  const [freight, setFreight] = useState(rupeeText(existing?.freight ?? '0'));
  const [other, setOther] = useState(rupeeText(existing?.otherCharges ?? '0'));
  const [deliveryDays, setDeliveryDays] = useState(existing?.deliveryDays?.toString() ?? '');
  const [paymentTerms, setPaymentTerms] = useState(existing?.paymentTerms ?? '');
  const [remarks, setRemarks] = useState(existing?.remarks ?? '');
  const [lines, setLines] = useState<Record<string, LineEntry>>(() =>
    Object.fromEntries(
      rfq.lines.map((l) => {
        const q = existing?.lines.find((x) => x.rfqLineId === l.id);
        return [
          l.id,
          q
            ? {
                rate: toRupeeString(paiseOf(q.rate)),
                discount: basisPointsText(q.discountBp),
                gst: basisPointsText(q.gstRateBp),
              }
            : { rate: '', discount: '0', gst: '18' },
        ];
      }),
    ),
  );
  const [tried, setTried] = useState(false);
  const save = useSaveQuotation();

  const lineProblems: Record<string, string | undefined> = {};
  const priced: { rfqLineId: string; rate: string; discountBp: number; gstRateBp: number }[] = [];
  for (const l of rfq.lines) {
    const e = lines[l.id]!;
    if (e.rate.trim() === '') continue;
    const rate = paiseFrom(e.rate, false);
    const discountBp = percentToBasisPoints(e.discount === '' ? '0' : e.discount);
    const gstRateBp = percentToBasisPoints(e.gst);
    if (typeof rate !== 'string') lineProblems[l.id] = rate.error;
    else if (rate === '0') lineProblems[l.id] = 'Enter a rate above zero.';
    else if (discountBp === null) lineProblems[l.id] = 'Use a discount from 0 to 100%.';
    else if (gstRateBp === null) lineProblems[l.id] = 'Use a GST rate from 0 to 100%.';
    else priced.push({ rfqLineId: l.id, rate, discountBp, gstRateBp });
  }
  const freightPaise = paiseFrom(freight, true);
  const otherPaise = paiseFrom(other, true);
  const days = deliveryDays.trim() === '' ? null : Number(deliveryDays);
  const problems = {
    quoteDate: quoteDate === '' ? 'Enter the quote date.' : undefined,
    validUntil:
      validUntil === ''
        ? 'Enter the date the quote is valid until.'
        : validUntil < quoteDate
          ? 'Use the quote date or later.'
          : undefined,
    freight: typeof freightPaise === 'string' ? undefined : freightPaise.error,
    other: typeof otherPaise === 'string' ? undefined : otherPaise.error,
    deliveryDays:
      days !== null && (!Number.isInteger(days) || days < 0 || days > 365)
        ? 'Use whole days from 0 to 365.'
        : undefined,
    lines:
      priced.length === 0 && Object.keys(lineProblems).length === 0
        ? 'Enter a rate for at least one line.'
        : undefined,
  };
  const blocked = Object.values(problems).some(Boolean) || Object.keys(lineProblems).length > 0;
  const setLine = (id: string, patch: Partial<LineEntry>) =>
    setLines((all) => ({ ...all, [id]: { ...all[id]!, ...patch } }));

  return (
    <FormDialog
      title={existing ? `Revise the quote of ${vendor.name}` : `Enter the quote of ${vendor.name}`}
      description="Rates per unit before GST. Leave a rate blank for a line the vendor did not quote."
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (blocked) return;
        save.mutate(
          {
            id: rfq.id,
            expectedUpdatedAt: rfq.updatedAt,
            quotationId: existing?.id ?? null,
            rfqVendorId: vendor.id,
            input: {
              vendorRef: vendorRef.trim() === '' ? null : vendorRef.trim(),
              quoteDate,
              validUntil,
              freight: freightPaise as string,
              otherCharges: otherPaise as string,
              deliveryDays: days,
              paymentTerms: paymentTerms.trim() === '' ? null : paymentTerms.trim(),
              remarks: remarks.trim() === '' ? null : remarks.trim(),
              lines: priced,
            },
          },
          done(existing ? 'Quote revised.' : 'Quote entered.', onClose),
        );
      }}
      pending={save.isPending}
      error={save.error}
      confirmLabel={existing ? 'Save quote' : 'Enter quote'}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="Vendor's quote no">
          <Input
            value={vendorRef}
            maxLength={QUOTE_REF_MAX}
            onChange={(e) => setVendorRef(e.target.value)}
          />
        </FormField>
        <FormField label="Quote date" required error={tried ? problems.quoteDate : undefined}>
          <Input
            type="date"
            value={quoteDate}
            max={today}
            onChange={(e) => setQuoteDate(e.target.value)}
          />
        </FormField>
        <FormField label="Valid until" required error={tried ? problems.validUntil : undefined}>
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </FormField>
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Rates quoted per line</caption>
          <thead className="bg-surface-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Line
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Rate (₹ per unit)
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Discount %
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                GST %
              </th>
            </tr>
          </thead>
          <tbody>
            {rfq.lines.map((l) => {
              const e = lines[l.id]!;
              const problem = tried ? lineProblems[l.id] : undefined;
              return (
                <tr key={l.id} className="border-t border-border align-top">
                  <th scope="row" className="px-3 py-2 font-normal">
                    <span className="block font-medium">
                      {l.position}. {l.description}
                    </span>
                    <span className="text-muted-foreground">
                      {quantityShown(l.quantity)} {l.unit}
                    </span>
                    {problem && <span className="block text-danger">{problem}</span>}
                  </th>
                  <td className="px-3 py-2">
                    <Input
                      aria-label={`Rate for line ${l.position}`}
                      inputMode="decimal"
                      value={e.rate}
                      onChange={(ev) => setLine(l.id, { rate: ev.target.value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      aria-label={`Discount for line ${l.position}`}
                      inputMode="decimal"
                      value={e.discount}
                      onChange={(ev) => setLine(l.id, { discount: ev.target.value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      aria-label={`GST for line ${l.position}`}
                      inputMode="decimal"
                      value={e.gst}
                      onChange={(ev) => setLine(l.id, { gst: ev.target.value })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {tried && problems.lines && <p className="text-sm text-danger">{problems.lines}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField
          label="Freight (₹)"
          hint="For the whole quote."
          error={tried ? problems.freight : undefined}
        >
          <Input inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} />
        </FormField>
        <FormField
          label="Other charges (₹)"
          hint="Loading, packing and the like."
          error={tried ? problems.other : undefined}
        >
          <Input inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value)} />
        </FormField>
        <FormField label="Delivery (days)" error={tried ? problems.deliveryDays : undefined}>
          <Input
            inputMode="numeric"
            value={deliveryDays}
            onChange={(e) => setDeliveryDays(e.target.value)}
          />
        </FormField>
      </div>
      <FormField label="Payment terms">
        <Input
          value={paymentTerms}
          maxLength={QUOTE_TERMS_MAX}
          onChange={(e) => setPaymentTerms(e.target.value)}
        />
      </FormField>
      <FormField label="Remarks">
        <Textarea
          value={remarks}
          maxLength={QUOTE_TERMS_MAX}
          onChange={(e) => setRemarks(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

const NOT_AWARDED = '';

/**
 * Award each line: the lowest valid quote is chosen to start with; picking another vendor asks
 * for the reason. Fewer valid quotes than the company asks for needs a note.
 */
export function AwardDialog({ rfq, onClose }: { rfq: RfqDetail; onClose: () => void }) {
  const cmp = rfq.comparison!;
  const [choice, setChoice] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      cmp.lines.map((l) => [
        l.rfqLineId,
        l.entries.find((e) => e.lowest)?.quotationId ?? NOT_AWARDED,
      ]),
    ),
  );
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const award = useAwardRfq();
  const short = cmp.validQuotes < cmp.minQuotes;

  const problems: Record<string, string | undefined> = {};
  for (const l of cmp.lines) {
    const chosen = l.entries.find((e) => e.quotationId === choice[l.rfqLineId]);
    if (chosen && !chosen.lowest && (reasons[l.rfqLineId] ?? '').trim() === '') {
      problems[l.rfqLineId] = 'Give the reason for not choosing the lowest landed cost.';
    }
  }
  const nothing = Object.values(choice).every((c) => c === NOT_AWARDED);
  const noteProblem = short && note.trim() === '' ? 'Say why fewer quotes are enough.' : undefined;
  const blocked = Object.values(problems).some(Boolean) || nothing || !!noteProblem;

  return (
    <FormDialog
      title={`Award ${rfq.number ?? 'this RFQ'}`}
      description={`Landed cost ${cmp.gstCounts ? 'includes' : 'leaves out'} GST. Quotes valid on ${formatDate(cmp.date)} can be chosen.`}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (blocked) return;
        award.mutate(
          {
            id: rfq.id,
            input: {
              expectedUpdatedAt: rfq.updatedAt,
              ...(note.trim() ? { note: note.trim() } : {}),
              lines: cmp.lines.map((l) => {
                const q = choice[l.rfqLineId] ?? NOT_AWARDED;
                const chosen = l.entries.find((e) => e.quotationId === q);
                // A reason typed for another vendor is dropped once the lowest is chosen again.
                const reason = chosen && !chosen.lowest ? (reasons[l.rfqLineId] ?? '').trim() : '';
                return {
                  rfqLineId: l.rfqLineId,
                  quotationId: q === NOT_AWARDED ? null : q,
                  ...(reason && q !== NOT_AWARDED ? { reason } : {}),
                };
              }),
            },
          },
          done('RFQ awarded.', onClose),
        );
      }}
      pending={award.isPending}
      error={award.error}
      confirmLabel="Award"
    >
      {short && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Only {cmp.validQuotes} valid quote{cmp.validQuotes === 1 ? '' : 's'} came in; the
            company asks for {cmp.minQuotes}. Say why in the award note.
          </p>
        </div>
      )}
      {!rfq.can.awardAboveLowest && (
        <p className="text-sm text-muted-foreground">
          You can award each line to its lowest quote. To award a line to another vendor, ask the
          Director to award this RFQ.
        </p>
      )}
      {cmp.lines.map((l) => {
        const line = rfq.lines.find((x) => x.id === l.rfqLineId)!;
        const chosen = l.entries.find((e) => e.quotationId === choice[l.rfqLineId]);
        const needsReason = chosen !== undefined && !chosen.lowest;
        return (
          <div key={l.rfqLineId} className="space-y-2 rounded-md border border-border p-3">
            <FormField label={`Line ${line.position}: ${line.description}`}>
              <NativeSelect
                value={choice[l.rfqLineId] ?? NOT_AWARDED}
                onChange={(e) => {
                  award.reset();
                  setChoice({ ...choice, [l.rfqLineId]: e.target.value });
                }}
              >
                {l.entries.map((e) => (
                  <option
                    key={e.quotationId}
                    value={e.quotationId}
                    disabled={!e.valid || (!e.lowest && !rfq.can.awardAboveLowest)}
                  >
                    {e.vendorName}: ₹{toRupeeString(paiseOf(e.landed))} landed
                    {e.lowest ? ' (lowest)' : ''}
                    {!e.valid ? ' (expired)' : ''}
                    {e.valid && !e.lowest && !rfq.can.awardAboveLowest ? ' (Director only)' : ''}
                  </option>
                ))}
                <option value={NOT_AWARDED}>Do not award this line</option>
              </NativeSelect>
            </FormField>
            {needsReason && (
              <FormField
                label={`Reason for line ${line.position}`}
                required
                error={tried ? problems[l.rfqLineId] : undefined}
              >
                <Input
                  value={reasons[l.rfqLineId] ?? ''}
                  maxLength={RFQ_REASON_MAX}
                  onChange={(e) => setReasons({ ...reasons, [l.rfqLineId]: e.target.value })}
                />
              </FormField>
            )}
            {l.lowestLanded && chosen && (
              <p className="text-xs text-muted-foreground">
                Lowest landed <Money value={paiseOf(l.lowestLanded)} />; chosen{' '}
                <Money value={paiseOf(chosen.landed)} />.
              </p>
            )}
          </div>
        );
      })}
      {tried && nothing && <p className="text-sm text-danger">Award at least one line.</p>}
      <FormField label="Award note" required={short} error={tried ? noteProblem : undefined}>
        <Textarea
          value={note}
          maxLength={RFQ_REASON_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

const REASON_TEXT = {
  cancel: {
    title: 'Cancel this RFQ?',
    description: 'No quote can be entered or awarded after this. Its indent lines are free again.',
    confirm: 'Cancel RFQ',
    done: 'RFQ cancelled.',
    danger: true,
  },
  revoke: {
    title: 'Revoke the award?',
    description:
      'The RFQ goes back to comparing quotes; quotes can be revised and it can be awarded again.',
    confirm: 'Revoke award',
    done: 'Award revoked.',
    danger: true,
  },
} as const;

export type RfqReasonKind = keyof typeof REASON_TEXT;

export function RfqReasonDialog({
  kind,
  rfq,
  onClose,
}: {
  kind: RfqReasonKind;
  rfq: RfqDetail;
  onClose: () => void;
}) {
  const text = REASON_TEXT[kind];
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = reason.trim() === '' ? 'Give the reason.' : undefined;
  const cancel = useCancelRfq();
  const revoke = useRevokeRfqAward();
  const run = kind === 'cancel' ? cancel : revoke;
  return (
    <FormDialog
      title={text.title}
      description={text.description}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        run.mutate(
          { id: rfq.id, input: { reason: reason.trim(), expectedUpdatedAt: rfq.updatedAt } },
          done(text.done, onClose),
        );
      }}
      pending={run.isPending}
      error={run.error}
      confirmLabel={text.confirm}
      danger={text.danger}
    >
      <FormField label="Reason" required error={tried ? problem : undefined}>
        <Textarea
          value={reason}
          maxLength={RFQ_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
