import { type BoqItemView, type Paise, boqTotals, fromPaiseString } from '@erp/shared';
import { Pencil } from 'lucide-react';
import { useMemo } from 'react';
import { Money } from '@/components/format';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { quantityShown } from './common';

const paise = (text: string | null): Paise | null =>
  text === null ? null : (fromPaiseString(text) as Paise);

/**
 * The lines of one revision. Headings are bold and indented by level. With rates shown it adds
 * Rate and Amount, a subtotal on each heading and the grand total.
 */
export function BoqLinesTable({
  items,
  showRates,
  onEdit,
}: {
  items: BoqItemView[];
  showRates: boolean;
  /** Given only when the lines can be edited (draft, documents:edit). */
  onEdit?: (item: BoqItemView) => void;
}) {
  const totals = useMemo(
    () =>
      showRates
        ? boqTotals(items.map((i) => ({ kind: i.kind, level: i.level, amount: paise(i.amount) })))
        : null,
    [items, showRates],
  );
  const columns = 5 + (showRates ? 2 : 0) + (onEdit ? 1 : 0);

  return (
    <div
      className="max-h-[70vh] overflow-auto rounded-lg border border-border"
      role="region"
      aria-label="BOQ lines"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Lines of the selected BOQ revision</caption>
        <thead className="sticky top-0 bg-surface-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Item no
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Description
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Unit
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Quantity
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Cost code
            </th>
            {showRates && (
              <>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Rate
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Amount
                </th>
              </>
            )}
            {onEdit && (
              <th scope="col" className="px-3 py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {items.map((i, index) => {
            const heading = i.kind === 'heading';
            const rate = paise(i.rate);
            const amount = heading ? (totals?.headings[index] ?? null) : paise(i.amount);
            return (
              <tr key={i.id} className={cn('align-top', heading && 'bg-surface-muted/50')}>
                <td className={cn('tabular px-3 py-2', heading && 'font-semibold')}>
                  {i.itemRef ?? ''}
                </td>
                <td
                  className={cn('px-3 py-2', heading && 'font-semibold')}
                  style={
                    heading
                      ? { paddingLeft: `${0.75 + ((i.level ?? 1) - 1) * 1.25}rem` }
                      : undefined
                  }
                >
                  {i.description}
                </td>
                <td className="px-3 py-2">{i.unit ?? ''}</td>
                <td className="tabular px-3 py-2 text-right">{quantityShown(i.quantity)}</td>
                <td className="tabular px-3 py-2">{i.costCode ?? ''}</td>
                {showRates && (
                  <>
                    <td className="px-3 py-2 text-right">
                      {rate !== null && <Money value={rate} />}
                    </td>
                    <td className={cn('px-3 py-2 text-right', heading && 'font-semibold')}>
                      {amount !== null && <Money value={amount} />}
                    </td>
                  </>
                )}
                {onEdit && (
                  <td className="px-3 py-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Edit ${heading ? 'heading' : 'line'} ${i.itemRef ?? i.description}`}
                      onClick={() => onEdit(i)}
                    >
                      <Pencil aria-hidden />
                      Edit
                    </Button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        {totals && (
          <tfoot className="bg-surface-muted font-semibold">
            <tr>
              <th scope="row" colSpan={columns - (onEdit ? 2 : 1)} className="px-3 py-2 text-right">
                Grand total
              </th>
              <td className="px-3 py-2 text-right">
                <Money value={totals.total} />
              </td>
              {onEdit && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
