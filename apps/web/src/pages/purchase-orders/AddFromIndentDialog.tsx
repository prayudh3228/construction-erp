import { type PoDetail, formatRateBp } from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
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
import { NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { IndianDate } from '@/components/format';
import { ErrorState, LoadingState } from '@/components/states';
import {
  invalidatePurchaseOrders,
  purchaseOrdersClient,
  useOrderableIndents,
} from '@/data/purchase-orders';
import { quantityShown } from '../documents/common';
import { StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isPoStale } from './common';

/**
 * Copy the open lines of approved indents onto a draft order, each for the quantity the indent
 * still has left to order. One GST rate is chosen for the copied lines; they can be changed after.
 */
export function AddFromIndentDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const indents = useOrderableIndents(po.projectId);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [gst, setGst] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (lineId: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });

  const submit = async () => {
    setTried(true);
    if (picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      // One indent at a time; each answer carries the order's new stamp for the next call.
      let stamp = po.updatedAt;
      for (const indent of indents.data ?? []) {
        const ids = indent.lines.filter((l) => picked.has(l.id)).map((l) => l.id);
        if (ids.length === 0) continue;
        const result = await purchaseOrdersClient().addFromIndent(po.id, {
          indentId: indent.id,
          indentLineIds: ids,
          gstRateBp: gst === '' ? null : Number(gst),
          expectedUpdatedAt: stamp,
        });
        stamp = result.poUpdatedAt;
      }
      toast.success('Lines added from the indent.');
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      void invalidatePurchaseOrders(queryClient);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>Add from indent</DialogTitle>
        <DialogDescription>
          Tick the indent lines to order. Each is copied for the quantity still open on the indent,
          at the indent&apos;s estimated rate.
        </DialogDescription>
        <form
          noValidate
          aria-label="Add from indent"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {indents.isPending ? (
            <LoadingState label="Loading indents…" rows={2} />
          ) : indents.isError ? (
            <ErrorState
              title="Could not load the indents"
              description="Check your connection and try again."
              onRetry={() => void indents.refetch()}
              retrying={indents.isFetching}
            />
          ) : indents.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No approved indent of this project has material left to order.
            </p>
          ) : (
            <div className="space-y-4">
              {indents.data.map((indent) => (
                <fieldset key={indent.id} className="space-y-2 rounded-md border border-border p-3">
                  <legend className="px-1 text-sm font-medium">
                    <span className="tabular">{indent.number}</span>, needed by{' '}
                    <IndianDate value={indent.requiredBy} />
                  </legend>
                  {indent.lines.map((l) => (
                    <label key={l.id} className="flex cursor-pointer items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={picked.has(l.id)}
                        onChange={() => toggle(l.id)}
                      />
                      <span>
                        <span className="block">
                          {indent.number} line {l.position}: {l.description}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {quantityShown(l.open)} {l.unit} open of {quantityShown(l.quantity)}
                          {l.costCode ? `, cost code ${l.costCode}` : ''}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
              <FormField
                label="GST rate for these lines"
                hint="Optional now; set it before submitting."
              >
                <NativeSelect value={gst} onChange={(e) => setGst(e.target.value)}>
                  <option value="">Choose later</option>
                  {po.gstRatesBp.map((bp) => (
                    <option key={bp} value={String(bp)}>
                      {formatRateBp(bp)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              {tried && picked.size === 0 && (
                <p role="alert" className="text-sm text-danger">
                  Tick at least one line.
                </p>
              )}
            </div>
          )}
          {error && isPoStale(error) ? (
            <StaleNotice
              what="purchase order"
              onReload={() => {
                void invalidatePurchaseOrders(queryClient);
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
            <Button
              type="submit"
              loading={busy}
              disabled={!indents.data || indents.data.length === 0}
            >
              Add lines
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
