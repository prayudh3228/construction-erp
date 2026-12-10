import { type PoDetail, formatRateBp } from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Money } from '@/components/format';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toaster';
import { ErrorState, LoadingState } from '@/components/states';
import {
  invalidatePurchaseOrders,
  purchaseOrdersClient,
  useOrderableAwards,
} from '@/data/purchase-orders';
import { quantityShown } from '../documents/common';
import { StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isPoStale, paiseOf } from './common';

/**
 * Copy awarded RFQ lines (Phase 11) of this order's project and vendor onto the draft, at the
 * awarded rate, discount and GST, for what the indent line still has open.
 */
export function AddFromAwardsDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const awards = useOrderableAwards(po.id);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    setTried(true);
    if (picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      await purchaseOrdersClient().addFromAwards(po.id, {
        awardIds: [...picked],
        expectedUpdatedAt: po.updatedAt,
      });
      toast.success('Lines added from the RFQ award.');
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
        <DialogTitle>Add from RFQ award</DialogTitle>
        <DialogDescription>
          Lines awarded to {po.vendorName ?? 'this vendor'} on RFQs of this project. Each is copied
          at the awarded rate, discount and GST, for the quantity still open on the indent.
        </DialogDescription>
        <form
          noValidate
          aria-label="Add from RFQ award"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {awards.isPending ? (
            <LoadingState label="Loading awards…" rows={2} />
          ) : awards.isError ? (
            <ErrorState
              title="Could not load the awards"
              description="Check your connection and try again."
              onRetry={() => void awards.refetch()}
              retrying={awards.isFetching}
            />
          ) : awards.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No awarded RFQ line of this project for this vendor is left to order.
            </p>
          ) : (
            <div className="space-y-2">
              {awards.data.map((a) => (
                <label key={a.id} className="flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={picked.has(a.id)}
                    onChange={() => toggle(a.id)}
                  />
                  <span>
                    <span className="block">
                      {a.rfqNumber}: {a.description}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {quantityShown(a.open)} {a.unit} open at <Money value={paiseOf(a.rate)} />
                      {a.discountBp ? `, ${formatRateBp(a.discountBp)} off` : ''}, GST{' '}
                      {formatRateBp(a.gstRateBp)} (indent {a.indentNumber} line{' '}
                      {a.indentLinePosition})
                    </span>
                  </span>
                </label>
              ))}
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
              disabled={!awards.data || awards.data.length === 0}
            >
              Add lines
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
