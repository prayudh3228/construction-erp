import { type PoLineView, formatRateBp } from '@erp/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { Money } from '@/components/format';
import { Button } from '@/components/ui/button';
import { quantityShown } from '../documents/common';
import { paiseOf } from './common';

const th = 'px-3 py-2 font-medium';
const num = `${th} text-right`;

const money = (text: string | null) =>
  text === null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <Money value={paiseOf(text)} />
  );

/** The lines of one purchase order. Edit and Remove only appear on an editable draft. */
export function PoLinesTable({
  lines,
  onEdit,
  onRemove,
}: {
  lines: PoLineView[];
  onEdit?: (line: PoLineView) => void;
  onRemove?: (line: PoLineView) => void;
}) {
  const actions = onEdit !== undefined || onRemove !== undefined;
  const hideRates =
    lines.length > 0 &&
    lines.every(
      (line) =>
        line.rate === null &&
        line.discountBp === null &&
        line.gstRateBp === null &&
        line.taxable === null,
    );
  return (
    <div
      className="max-h-[70vh] overflow-auto rounded-lg border border-border"
      role="region"
      aria-label="Purchase order lines"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Items ordered on this purchase order</caption>
        <thead className="sticky top-0 bg-surface-muted text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              Line
            </th>
            <th scope="col" className={th}>
              Item
            </th>
            <th scope="col" className={th}>
              Cost code
            </th>
            <th scope="col" className={th}>
              From indent
            </th>
            <th scope="col" className={num}>
              Quantity
            </th>
            <th scope="col" className={th}>
              Unit
            </th>
            {!hideRates && (
              <th scope="col" className={num}>
                Rate
              </th>
            )}
            {!hideRates && (
              <th scope="col" className={num}>
                Discount %
              </th>
            )}
            {!hideRates && (
              <th scope="col" className={num}>
                GST %
              </th>
            )}
            {!hideRates && (
              <th scope="col" className={num}>
                Taxable
              </th>
            )}
            {!hideRates && (
              <th scope="col" className={num}>
                GST
              </th>
            )}
            {!hideRates && (
              <th scope="col" className={num}>
                Total
              </th>
            )}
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
              <td className="px-3 py-2">
                {l.description}
                {l.remarks && (
                  <span className="block text-xs text-muted-foreground">{l.remarks}</span>
                )}
              </td>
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
              <td className="px-3 py-2">
                {l.indentNumber ? (
                  <span className="tabular">
                    {l.indentNumber} line {l.indentLinePosition}
                    {l.rfqNumber && (
                      <span className="block text-xs text-muted-foreground">
                        Awarded on {l.rfqNumber}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="tabular px-3 py-2 text-right">{quantityShown(l.quantity)}</td>
              <td className="px-3 py-2">{l.unit}</td>
              {!hideRates && (
                <td className="px-3 py-2 text-right">
                  {l.rate === null ? (
                    <span className="text-muted-foreground">No rate</span>
                  ) : (
                    <Money value={paiseOf(l.rate)} />
                  )}
                </td>
              )}
              {!hideRates && (
                <td className="tabular px-3 py-2 text-right">
                  {l.discountBp === null ? '' : formatRateBp(l.discountBp)}
                </td>
              )}
              {!hideRates && (
                <>
                  <td className="tabular px-3 py-2 text-right">
                    {l.gstRateBp === null ? (
                      <span className="text-muted-foreground">Not set</span>
                    ) : (
                      formatRateBp(l.gstRateBp)
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">{money(l.taxable)}</td>
                  <td className="px-3 py-2 text-right">{money(l.tax)}</td>
                  <td className="px-3 py-2 text-right">{money(l.total)}</td>
                </>
              )}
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
      </table>
    </div>
  );
}
