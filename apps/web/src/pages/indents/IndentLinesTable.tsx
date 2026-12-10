import { type IndentLineView, type Paise } from '@erp/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { Money } from '@/components/format';
import { Button } from '@/components/ui/button';
import { quantityShown } from '../documents/common';
import { paiseOf } from './common';

const th = 'px-3 py-2 font-medium';

/** The lines of one indent. Edit and Remove only appear on an editable draft. */
export function IndentLinesTable({
  lines,
  total,
  showOrdered = false,
  onEdit,
  onRemove,
}: {
  lines: IndentLineView[];
  total: Paise;
  /** Approved indents show how much purchase orders have ordered of each line. */
  showOrdered?: boolean;
  onEdit?: (line: IndentLineView) => void;
  onRemove?: (line: IndentLineView) => void;
}) {
  const actions = onEdit !== undefined || onRemove !== undefined;
  return (
    <div
      className="max-h-[70vh] overflow-auto rounded-lg border border-border"
      role="region"
      aria-label="Indent lines"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Materials asked for on this indent</caption>
        <thead className="sticky top-0 bg-surface-muted text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              Line
            </th>
            <th scope="col" className={th}>
              Material
            </th>
            <th scope="col" className={th}>
              Cost code
            </th>
            <th scope="col" className={th}>
              Unit
            </th>
            <th scope="col" className={`${th} text-right`}>
              Quantity
            </th>
            {showOrdered && (
              <th scope="col" className={`${th} text-right`}>
                Ordered
              </th>
            )}
            <th scope="col" className={`${th} text-right`}>
              Estimated rate
            </th>
            <th scope="col" className={`${th} text-right`}>
              Amount
            </th>
            <th scope="col" className={th}>
              Remarks
            </th>
            {actions && (
              <th scope="col" className={th}>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {lines.map((l) => (
            <tr key={l.id} className="align-top">
              <td className="tabular px-3 py-2">{l.position}</td>
              <td className="px-3 py-2">{l.description}</td>
              <td className="px-3 py-2">
                {l.costCode ? (
                  <>
                    <span className="tabular">{l.costCode}</span>
                    <span className="block text-xs text-muted-foreground">{l.costCodeName}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Not set</span>
                )}
              </td>
              <td className="px-3 py-2">{l.unit}</td>
              <td className="tabular px-3 py-2 text-right">{quantityShown(l.quantity)}</td>
              {showOrdered && (
                <td className="tabular px-3 py-2 text-right">{quantityShown(l.ordered)}</td>
              )}
              <td className="px-3 py-2 text-right">
                {l.rate === null ? (
                  <span className="text-muted-foreground">No rate</span>
                ) : (
                  <Money value={paiseOf(l.rate)} />
                )}
              </td>
              <td className="px-3 py-2 text-right">
                {l.amount !== null && <Money value={paiseOf(l.amount)} />}
              </td>
              <td className="px-3 py-2">{l.remarks ?? ''}</td>
              {actions && (
                <td className="px-3 py-2">
                  <div className="flex gap-1">
                    {onEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Edit line ${l.position}`}
                        onClick={() => onEdit(l)}
                      >
                        <Pencil aria-hidden />
                        Edit
                      </Button>
                    )}
                    {onRemove && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove line ${l.position}`}
                        onClick={() => onRemove(l)}
                      >
                        <Trash2 aria-hidden />
                        Remove
                      </Button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-surface-muted font-semibold">
          <tr>
            <th scope="row" colSpan={showOrdered ? 7 : 6} className="px-3 py-2 text-right">
              Total
            </th>
            <td className="px-3 py-2 text-right">
              <Money value={total} />
            </td>
            <td />
            {actions && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
