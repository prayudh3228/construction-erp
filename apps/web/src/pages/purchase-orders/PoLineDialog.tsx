import {
  type PoDetail,
  type PoLineView,
  findMaterial,
  formatRateBp,
  fromPaiseString,
  poLineInputSchema,
  rupees,
  toPaiseString,
  toRupeeString,
} from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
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
import { useMaterials } from '@/data/indents';
import { invalidatePurchaseOrders, useAddPoLines, useUpdatePoLine } from '@/data/purchase-orders';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { quantityShown } from '../documents/common';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import { bpToPercent, isPoStale, percentToBp } from './common';

const RATE_FORMAT = /^\d{1,13}(\.\d{1,2})?$/;

/**
 * Add a line to a draft order, or change one. The rate is typed in rupees and sent as paise; the
 * discount is typed as a percentage (two decimals at most) and sent as basis points.
 */
export function PoLineDialog({
  po,
  line,
  onClose,
}: {
  po: PoDetail;
  /** The line to change; omitted to add a new one. */
  line?: PoLineView;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [costCodeId, setCostCodeId] = useState(line?.costCodeId ?? '');
  const [description, setDescription] = useState(line?.description ?? '');
  const [unit, setUnit] = useState(line?.unit ?? '');
  const [quantity, setQuantity] = useState(line ? quantityShown(line.quantity) : '');
  const [rate, setRate] = useState(line?.rate ? toRupeeString(fromPaiseString(line.rate)) : '');
  const [discount, setDiscount] = useState(
    line?.discountBp !== null && line !== undefined ? bpToPercent(line.discountBp) : '',
  );
  const [gst, setGst] = useState(line?.gstRateBp === null || !line ? '' : String(line.gstRateBp));
  const [remarks, setRemarks] = useState(line?.remarks ?? '');
  const [submitted, setSubmitted] = useState(false);
  const materialListId = useId();
  const materials = useMaterials();
  const picked = findMaterial(materials.data ?? [], description);
  const changeDescription = (value: string) => {
    setDescription(value);
    const match = findMaterial(materials.data ?? [], value);
    if (match) setUnit(match.unit);
  };

  const codes = useQuery({
    queryKey: projectMasterKeys.costCodes(po.projectId),
    queryFn: () => projectMasterClient().listCostCodes(po.projectId),
  });
  const usable = (codes.data ?? []).filter((c) => c.usable);
  const currentMissing = line?.costCodeId && !usable.some((c) => c.id === line.costCodeId);
  const currentGst = line?.gstRateBp;
  const gstOptions =
    currentGst !== null && currentGst !== undefined && !po.gstRatesBp.includes(currentGst)
      ? [...po.gstRatesBp, currentGst].sort((a, b) => a - b)
      : po.gstRatesBp;

  const rateText = rate.trim();
  const rateProblem =
    rateText !== '' && !RATE_FORMAT.test(rateText)
      ? 'Enter the rate in rupees, like 5450 or 5450.50.'
      : undefined;
  const discountBp = percentToBp(discount);
  const discountProblem =
    discountBp === null
      ? 'Enter the discount as a percentage with at most two decimals, like 2.5.'
      : undefined;
  const parsed =
    rateProblem || discountProblem
      ? null
      : // The server checks the cost code id itself; here only the other fields are checked.
        poLineInputSchema.omit({ costCodeId: true }).safeParse({
          description,
          unit,
          quantity: quantity.trim(),
          rate: rateText === '' ? null : toPaiseString(rupees(rateText)),
          discountBp: discountBp ?? 0,
          gstRateBp: gst === '' ? null : Number(gst),
          remarks,
        });
  const errors: Record<string, string | undefined> = {
    ...(parsed && !parsed.success ? issueMap(parsed.error.issues) : {}),
    ...(rateProblem ? { rate: rateProblem } : {}),
    ...(discountProblem ? { discountBp: discountProblem } : {}),
  };
  const shown = submitted ? errors : {};

  const add = useAddPoLines();
  const change = useUpdatePoLine();
  const save = line ? change : add;
  const done = () => {
    toast.success(line ? 'Line saved.' : 'Line added.');
    onClose();
  };

  const title = line ? `Edit line ${line.position}` : 'Add line';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Taxable amount is quantity times rate, less the discount; GST is worked out on it. Only a
          draft can be changed.
        </DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (!parsed?.success) return;
            const code = costCodeId === '' ? null : costCodeId;
            if (line) {
              change.mutate(
                {
                  id: po.id,
                  lineId: line.id,
                  input: { ...parsed.data, costCodeId: code, expectedUpdatedAt: po.updatedAt },
                },
                { onSuccess: done },
              );
            } else {
              add.mutate(
                {
                  id: po.id,
                  input: {
                    lines: [{ ...parsed.data, costCodeId: code }],
                    expectedUpdatedAt: po.updatedAt,
                  },
                },
                { onSuccess: done },
              );
            }
          }}
        >
          <FormField
            label="Item"
            required
            error={shown.description}
            hint={
              picked
                ? `From the material list (${picked.category}).`
                : 'Pick from the material list, or type an item that is not on it.'
            }
          >
            <Input
              value={description}
              list={materialListId}
              autoComplete="off"
              onChange={(e) => changeDescription(e.target.value)}
            />
          </FormField>
          <datalist id={materialListId}>
            {(materials.data ?? []).map((m) => (
              <option key={m.id} value={m.name}>
                {m.unit}, {m.category}
              </option>
            ))}
          </datalist>
          <FormField
            label="Cost code"
            hint="Only codes that can be booked to are listed. Needed before the order is submitted."
          >
            <NativeSelect value={costCodeId} onChange={(e) => setCostCodeId(e.target.value)}>
              <option value="">Choose a cost code</option>
              {currentMissing && (
                <option value={line?.costCodeId ?? ''}>{line?.costCode} (current)</option>
              )}
              {usable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Unit" required error={shown.unit}>
              <Input value={unit} maxLength={20} onChange={(e) => setUnit(e.target.value)} />
            </FormField>
            <FormField label="Quantity" required error={shown.quantity}>
              <Input
                value={quantity}
                inputMode="decimal"
                onChange={(e) => setQuantity(e.target.value)}
              />
            </FormField>
            <FormField label="Rate (₹ per unit)" error={shown.rate}>
              <Input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} />
            </FormField>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Discount (%)" error={shown.discountBp}>
              <Input
                value={discount}
                inputMode="decimal"
                onChange={(e) => setDiscount(e.target.value)}
              />
            </FormField>
            <FormField
              label="GST rate"
              hint="From the list of allowed rates."
              error={shown.gstRateBp}
            >
              <NativeSelect value={gst} onChange={(e) => setGst(e.target.value)}>
                <option value="">Choose the GST rate</option>
                {gstOptions.map((bp) => (
                  <option key={bp} value={String(bp)}>
                    {formatRateBp(bp)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
          <FormField label="Remarks" error={shown.remarks}>
            <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </FormField>
          <p className="text-xs text-muted-foreground">
            Quantity can have up to 3 decimals. A line without a rate or GST rate adds nothing to
            the total, and the order cannot be submitted until every line has both.
          </p>
          {save.error && isPoStale(save.error) ? (
            <StaleNotice
              what="purchase order"
              onReload={() => {
                void invalidatePurchaseOrders(queryClient);
                onClose();
              }}
            />
          ) : (
            <ErrorList error={save.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {line ? 'Save line' : 'Add line'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
