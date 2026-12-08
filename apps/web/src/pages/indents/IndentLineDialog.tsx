import {
  type IndentDetail,
  type IndentLineView,
  findMaterial,
  fromPaiseString,
  indentLineInputSchema,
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
import {
  invalidateIndents,
  useAddIndentLines,
  useMaterials,
  useUpdateIndentLine,
} from '@/data/indents';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { quantityShown } from '../documents/common';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import { isIndentStale } from './common';

const RATE_FORMAT = /^\d{1,13}(\.\d{1,2})?$/;

/** Add a line to a draft indent, or change one. Rates are typed in rupees and sent as paise. */
export function IndentLineDialog({
  indent,
  line,
  onClose,
}: {
  indent: IndentDetail;
  /** The line to change; omitted to add a new one. */
  line?: IndentLineView;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [costCodeId, setCostCodeId] = useState(line?.costCodeId ?? '');
  const [description, setDescription] = useState(line?.description ?? '');
  const [unit, setUnit] = useState(line?.unit ?? '');
  const [quantity, setQuantity] = useState(line ? quantityShown(line.quantity) : '');
  const [rate, setRate] = useState(line?.rate ? toRupeeString(fromPaiseString(line.rate)) : '');
  const [remarks, setRemarks] = useState(line?.remarks ?? '');
  const [submitted, setSubmitted] = useState(false);
  const materialListId = useId();
  const materials = useMaterials();
  const picked = findMaterial(materials.data ?? [], description);
  /** Picking a material from the list fills its unit; a typed unit can still be changed. */
  const changeDescription = (text: string) => {
    setDescription(text);
    const match = findMaterial(materials.data ?? [], text);
    if (match) setUnit(match.unit);
  };

  const codes = useQuery({
    queryKey: projectMasterKeys.costCodes(indent.projectId),
    queryFn: () => projectMasterClient().listCostCodes(indent.projectId),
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
      indentLineInputSchema.omit({ costCodeId: true }).safeParse({
        description,
        unit,
        quantity: quantity.trim(),
        rate: rateText === '' ? null : toPaiseString(rupees(rateText)),
        remarks,
      });
  const errors: Record<string, string | undefined> = {
    ...(parsed && !parsed.success ? issueMap(parsed.error.issues) : {}),
    ...(rateProblem ? { rate: rateProblem } : {}),
  };
  const shown = submitted ? errors : {};

  const add = useAddIndentLines();
  const change = useUpdateIndentLine();
  const save = line ? change : add;
  const done = async () => {
    toast.success(line ? 'Line saved.' : 'Line added.');
    onClose();
  };

  const title = line ? `Edit line ${line.position}` : 'Add line';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Amount is quantity times the estimated rate, rounded to the paisa. Only a draft can be
          changed.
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
                  id: indent.id,
                  lineId: line.id,
                  input: { ...parsed.data, costCodeId: code, expectedUpdatedAt: indent.updatedAt },
                },
                { onSuccess: done },
              );
            } else {
              add.mutate(
                {
                  id: indent.id,
                  input: {
                    lines: [{ ...parsed.data, costCodeId: code }],
                    expectedUpdatedAt: indent.updatedAt,
                  },
                },
                { onSuccess: done },
              );
            }
          }}
        >
          <FormField
            label="Material"
            required
            error={shown.description}
            hint={
              picked
                ? `From the material list (${picked.category}).`
                : 'Pick from the material list, or type a material that is not on it.'
            }
          >
            <Input
              value={description}
              list={materialListId}
              autoComplete="off"
              onChange={(e) => changeDescription(e.target.value)}
            />
          </FormField>
          <datalist id={materialListId} data-testid="material-list">
            {(materials.data ?? []).map((m) => (
              <option key={m.id} value={m.name}>
                {m.unit}, {m.category}
              </option>
            ))}
          </datalist>
          <FormField
            label="Cost code"
            hint="Only codes that can be booked to are listed. Needed before the indent is submitted."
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
            <FormField label="Estimated rate (₹ per unit)" error={shown.rate}>
              <Input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} />
            </FormField>
          </div>
          <FormField label="Remarks" error={shown.remarks}>
            <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </FormField>
          <p className="text-xs text-muted-foreground">
            Quantity can have up to 3 decimals. A line without a rate adds nothing to the total, and
            the indent cannot be submitted until every line has one.
          </p>
          {save.error && isIndentStale(save.error) ? (
            <StaleNotice
              what="indent"
              onReload={() => {
                void invalidateIndents(queryClient);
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
