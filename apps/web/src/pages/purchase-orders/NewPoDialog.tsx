import { type ProjectSummary, toIsoDateInIndia } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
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
import { useCreatePo } from '@/data/purchase-orders';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { ErrorList } from '../settings/shared';
import { useVendors } from './common';

const addDays = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Start a purchase order: project (limited to the one chosen in the project switcher, if any), the
 * vendor, an optional block and the expected delivery date. Lines are added on the next page.
 */
export function NewPoDialog({
  projects: allowed,
  onClose,
}: {
  /** The projects the person may order for. */
  projects: readonly ProjectSummary[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState(allowed.length === 1 ? (allowed[0]?.id ?? '') : '');
  const [vendorId, setVendorId] = useState('');
  const [blockId, setBlockId] = useState('');
  const [expectedDelivery, setExpectedDelivery] = useState(
    addDays(toIsoDateInIndia(new Date()), 7),
  );
  const [tried, setTried] = useState(false);
  const create = useCreatePo();
  const { vendors } = useVendors();

  const blocks = useQuery({
    queryKey: projectMasterKeys.blocks(projectId),
    queryFn: () => projectMasterClient().listBlocks(projectId),
    enabled: projectId !== '',
  });
  const activeBlocks = (blocks.data ?? []).filter((b) => b.active);

  const problems = {
    project: projectId === '' ? 'Choose a project.' : undefined,
    expectedDelivery:
      expectedDelivery === '' ? 'Choose the date the material is expected.' : undefined,
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>New purchase order</DialogTitle>
        <DialogDescription>
          Say which project the order is for and who supplies it. You add the items on the next
          page, from an approved indent or by hand.
        </DialogDescription>
        <form
          noValidate
          aria-label="New purchase order"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (problems.project || problems.expectedDelivery) return;
            create.mutate(
              {
                projectId,
                vendorId: vendorId === '' ? null : vendorId,
                blockId: blockId === '' ? null : blockId,
                expectedDelivery,
              },
              {
                onSuccess: (po) => {
                  toast.success('Purchase order started. Add the items now.');
                  onClose();
                  void navigate({ to: '/purchase-orders/$poId', params: { poId: po.id } });
                },
              },
            );
          }}
        >
          <FormField label="Project" required error={tried ? problems.project : undefined}>
            <NativeSelect
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setBlockId('');
              }}
            >
              <option value="">Choose a project</option>
              {allowed.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} {p.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="Vendor" hint="Optional now; needed before the order is submitted.">
            <NativeSelect value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">Choose a vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.tallyName}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Block" hint="Optional.">
              <NativeSelect
                value={blockId}
                disabled={projectId === ''}
                onChange={(e) => setBlockId(e.target.value)}
              >
                <option value="">No block</option>
                {activeBlocks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} {b.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField
              label="Expected delivery"
              required
              error={tried ? problems.expectedDelivery : undefined}
            >
              <Input
                type="date"
                value={expectedDelivery}
                onChange={(e) => setExpectedDelivery(e.target.value)}
              />
            </FormField>
          </div>
          <ErrorList error={create.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Start purchase order
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
