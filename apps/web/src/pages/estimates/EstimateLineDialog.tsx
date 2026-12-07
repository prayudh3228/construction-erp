import {
  type EstimateDetail,
  type EstimateLineView,
  estimateLineInputSchema,
  fromPaiseString,
  rupees,
  toPaiseString,
  toRupeeString,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
import { estimatesClient, invalidateEstimates } from '@/data/estimates';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { quantityShown } from '../documents/common';
import { StaleNotice } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import { isEstimateStale } from './common';

const RATE_FORMAT = /^\d{1,13}(\.\d{1,2})?$/;

/** Add a line to a draft, or change one. Rates are typed in rupees and sent as paise. */
export function EstimateLineDialog({
  estimate,
  line,
  onClose,
}: {
  estimate: EstimateDetail;
  /** The line to change; omitted to add a new one. */
  line?: EstimateLineView;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [costCodeId, setCostCodeId] = useState(line?.costCodeId ?? '');
  const [itemRef, setItemRef] = useState(line?.itemRef ?? '');
  const [description, setDescription] = useState(line?.description ?? '');
  const [unit, setUnit] = useState(line?.unit ?? '');
  const [quantity, setQuantity] = useState(line ? quantityShown(line.quantity) : '');
  const [rate, setRate] = useState(line?.rate ? toRupeeString(fromPaiseString(line.rate)) : '');
  const [submitted, setSubmitted] = useState(false);

  const codes = useQuery({
    queryKey: projectMasterKeys.costCodes(estimate.projectId),
    queryFn: () => projectMasterClient().listCostCodes(estimate.projectId),
  });
  const usable = (codes.data ?? []).filter((c) => c.usable);
  const currentMissing = line?.costCodeId && !usable.some((c) => c.id === line.costCodeId);

  const rateText = rate.trim();
  const rateProblem =
    rateText !== '' && !RATE_FORMAT.test(rateText)
      ? 'Enter the rate in rupees, like 5450 or 5450.50.'
      : undefined;
  const parsed = rateProblem
    ? null
    : // The server checks the cost code id itself; here only the other fields are checked.
      estimateLineInputSchema.omit({ costCodeId: true }).safeParse({
        itemRef,
        description,
        unit,
        quantity: quantity.trim(),
        rate: rateText === '' ? null : toPaiseString(rupees(rateText)),
      });
  const errors: Record<string, string | undefined> = {
    ...(parsed && !parsed.success ? issueMap(parsed.error.issues) : {}),
    ...(rateProblem ? { rate: rateProblem } : {}),
  };
  const shown = submitted ? errors : {};

  const save = useMutation({
    mutationFn: () => {
      if (!parsed?.success) throw new Error('Check the fields marked in red.');
      return line
        ? estimatesClient().updateLine(estimate.id, line.id, {
            ...parsed.data,
            costCodeId: costCodeId === '' ? null : costCodeId,
            expectedUpdatedAt: estimate.updatedAt,
          })
        : estimatesClient().addLines(estimate.id, {
            lines: [{ ...parsed.data, costCodeId: costCodeId === '' ? null : costCodeId }],
            expectedUpdatedAt: estimate.updatedAt,
          });
    },
    onSuccess: async () => {
      await invalidateEstimates(queryClient);
      toast.success(line ? 'Line saved.' : 'Line added.');
      onClose();
    },
  });

  const title = line ? `Edit line ${line.position}` : 'Add line';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Amount is quantity times rate, rounded to the paisa. Only a draft can be changed.
        </DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (!parsed?.success) return;
            save.mutate();
          }}
        >
          <FormField
            label="Cost code"
            hint="Only codes that can be booked to are listed. Needed before the estimate is submitted."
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
          <FormField label="Item no" error={shown.itemRef}>
            <Input value={itemRef} maxLength={30} onChange={(e) => setItemRef(e.target.value)} />
          </FormField>
          <FormField label="Description" required error={shown.description}>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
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
          <p className="text-xs text-muted-foreground">
            Quantity can have up to 3 decimals. A line without a rate adds nothing to the total, and
            the estimate cannot be submitted until every line has one.
          </p>
          {save.error && isEstimateStale(save.error) ? (
            <StaleNotice
              what="estimate"
              onReload={() => {
                void invalidateEstimates(queryClient);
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
