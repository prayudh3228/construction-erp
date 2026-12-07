import {
  BOQ_HEADING_MAX_LEVEL,
  type BoqDetail,
  type BoqItemView,
  fromPaiseString,
  rupees,
  toPaiseString,
  toRupeeString,
  updateBoqItemRequestSchema,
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
import { boqClient, invalidateBoqs } from '@/data/documents';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { StaleNotice } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import { isBoqStale } from './common';

const RATE_FORMAT = /^\d{1,13}(\.\d{1,2})?$/;

/**
 * Change one line of a draft. A rate can only be changed while rates are shown and the person
 * holds tender_pricing edit.
 */
export function BoqLineDialog({
  boq,
  projectId,
  item,
  canEditRate,
  onClose,
}: {
  boq: BoqDetail;
  projectId: string;
  item: BoqItemView;
  canEditRate: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const heading = item.kind === 'heading';
  const rateField = !heading && canEditRate && boq.ratesShown;
  const startRate = item.rate ? toRupeeString(fromPaiseString(item.rate)) : '';

  const [itemRef, setItemRef] = useState(item.itemRef ?? '');
  const [description, setDescription] = useState(item.description);
  const [level, setLevel] = useState(String(item.level ?? 1));
  const [unit, setUnit] = useState(item.unit ?? '');
  const [quantity, setQuantity] = useState(item.quantity ?? '');
  const [costCodeId, setCostCodeId] = useState(item.costCodeId ?? '');
  const [rate, setRate] = useState(startRate);
  const [submitted, setSubmitted] = useState(false);

  const codes = useQuery({
    queryKey: projectMasterKeys.costCodes(projectId),
    queryFn: () => projectMasterClient().listCostCodes(projectId),
    enabled: !heading,
  });
  const usable = (codes.data ?? []).filter((c) => c.usable);
  const currentMissing = item.costCodeId && !usable.some((c) => c.id === item.costCodeId);

  const rateProblem =
    rateField && rate.trim() !== '' && !RATE_FORMAT.test(rate.trim())
      ? 'Enter the rate in rupees, like 1250.50.'
      : undefined;

  const body = () => ({
    itemRef,
    description,
    ...(heading ? { level: Number(level) } : { unit, quantity }),
    ...(rateField && rate.trim() !== startRate
      ? { rate: rate.trim() === '' ? null : toPaiseString(rupees(rate.trim())) }
      : {}),
    expectedUpdatedAt: boq.updatedAt,
  });
  // The server checks the cost code id itself; here only the other fields are checked.
  const parsed = rateProblem
    ? null
    : updateBoqItemRequestSchema.omit({ costCodeId: true }).safeParse(body());
  const codeChanged = !heading && costCodeId !== (item.costCodeId ?? '');
  const errors = {
    ...(parsed && !parsed.success ? issueMap(parsed.error.issues) : {}),
    ...(rateProblem ? { rate: rateProblem } : {}),
  } as Record<string, string | undefined>;
  const shown = submitted ? errors : {};

  const save = useMutation({
    mutationFn: () => {
      if (!parsed?.success) throw new Error('Check the fields marked in red.');
      return boqClient().updateItem(boq.id, item.id, {
        ...parsed.data,
        ...(codeChanged ? { costCodeId: costCodeId === '' ? null : costCodeId } : {}),
      });
    },
    onSuccess: async () => {
      await invalidateBoqs(queryClient);
      toast.success('Line saved.');
      onClose();
    },
  });

  const title = heading ? 'Edit heading' : `Edit line ${item.itemRef ?? ''}`.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Only a draft revision can be changed. Changes are saved when you press Save line.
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
          <FormField label="Item no" error={shown.itemRef}>
            <Input value={itemRef} maxLength={30} onChange={(e) => setItemRef(e.target.value)} />
          </FormField>
          <FormField label="Description" required error={shown.description}>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
          </FormField>
          {heading ? (
            <FormField label="Level" error={shown.level}>
              <NativeSelect value={level} onChange={(e) => setLevel(e.target.value)}>
                {Array.from({ length: BOQ_HEADING_MAX_LEVEL }, (_, i) => String(i + 1)).map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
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
              </div>
              <FormField label="Cost code">
                <NativeSelect value={costCodeId} onChange={(e) => setCostCodeId(e.target.value)}>
                  <option value="">None</option>
                  {currentMissing && (
                    <option value={item.costCodeId ?? ''}>{item.costCode} (current)</option>
                  )}
                  {usable.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              {rateField ? (
                <FormField
                  label="Rate (₹ per unit)"
                  error={shown.rate}
                  hint="In rupees, like 1250.50. Leave empty to clear the rate."
                >
                  <Input
                    value={rate}
                    inputMode="decimal"
                    onChange={(e) => setRate(e.target.value)}
                  />
                </FormField>
              ) : (
                canEditRate && (
                  <p className="text-sm text-muted-foreground">
                    Turn on Show rates to change this line&rsquo;s rate.
                  </p>
                )
              )}
            </>
          )}
          {save.error && isBoqStale(save.error) ? (
            <StaleNotice
              what="BOQ"
              onReload={() => {
                void invalidateBoqs(queryClient);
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
              Save line
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
