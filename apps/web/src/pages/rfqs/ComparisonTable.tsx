import { formatDate, type RfqDetail } from '@erp/shared';
import { Money } from '@/components/format';
import { Badge } from '@/components/ui/badge';
import { quantityShown } from '../documents/common';
import { paiseOf } from '../indents/common';

const th = 'px-3 py-2 font-medium';

/**
 * The comparative statement: one row per RFQ line, one column per quote. Each cell shows the
 * landed cost per unit and for the line; the lowest valid quote per line is marked, expired
 * quotes are greyed, and the awarded choice is marked once awarded. The last row adds up each
 * quote that prices every line.
 */
export function ComparisonTable({ rfq }: { rfq: RfqDetail }) {
  const cmp = rfq.comparison;
  if (!cmp) return null;
  const quotes = rfq.quotations;
  const awarded = new Map((rfq.award?.lines ?? []).map((a) => [a.rfqLineId, a.quotationId]));
  if (quotes.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
        No quotes entered yet. The comparative statement appears as quotes come in.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Landed cost = rate less discount, plus a share of freight and other charges
        {cmp.gstCounts ? ', plus GST' : ' (GST left out: input credit is taken)'}. Quotes valid on{' '}
        {formatDate(cmp.date)} are ranked; {cmp.validQuotes} valid of {quotes.length}.
      </p>
      <div
        className="max-h-[70vh] overflow-auto rounded-lg border border-border"
        role="region"
        aria-label="Quotes compared"
        tabIndex={0}
      >
        <table className="w-full text-left text-sm">
          <caption className="sr-only">
            Landed cost of each quote per line; the lowest valid quote is marked
          </caption>
          <thead className="sticky top-0 bg-surface-muted text-muted-foreground">
            <tr>
              <th scope="col" className={th}>
                Line
              </th>
              {quotes.map((q) => (
                <th key={q.id} scope="col" className={`${th} text-right`}>
                  <span className="block text-foreground">{q.vendorName}</span>
                  <span className="block text-xs font-normal">
                    {q.valid ? `Valid until ${formatDate(q.validUntil)}` : 'Expired'}
                    {q.deliveryDays !== null ? ` · ${q.deliveryDays} days` : ''}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rfq.lines.map((line) => {
              const row = cmp.lines.find((l) => l.rfqLineId === line.id);
              return (
                <tr key={line.id} className="border-t border-border align-top">
                  <th scope="row" className="px-3 py-2 font-normal">
                    <span className="block font-medium">
                      {line.position}. {line.description}
                    </span>
                    <span className="text-muted-foreground">
                      {quantityShown(line.quantity)} {line.unit}
                      {line.estimatedRate && (
                        <>
                          {' '}
                          · estimated <Money value={paiseOf(line.estimatedRate)} />
                        </>
                      )}
                    </span>
                  </th>
                  {quotes.map((q) => {
                    const e = row?.entries.find((x) => x.quotationId === q.id);
                    if (!e) {
                      return (
                        <td key={q.id} className="px-3 py-2 text-right text-muted-foreground">
                          Not quoted
                        </td>
                      );
                    }
                    const isAwarded = awarded.get(line.id) === q.id;
                    return (
                      <td
                        key={q.id}
                        className={`px-3 py-2 text-right ${e.valid ? '' : 'text-muted-foreground line-through'} ${isAwarded ? 'bg-success-subtle' : ''}`}
                      >
                        <Money value={paiseOf(e.landedPerUnit)} className="block" />
                        <Money
                          value={paiseOf(e.landed)}
                          className="block text-xs text-muted-foreground"
                        />
                        <span className="mt-1 flex justify-end gap-1">
                          {e.lowest && <Badge tone="success">Lowest</Badge>}
                          {isAwarded && <Badge tone="info">Awarded</Badge>}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border bg-surface-muted">
              <th scope="row" className={th}>
                Whole RFQ
              </th>
              {quotes.map((q) => {
                const v = cmp.vendors.find((x) => x.quotationId === q.id);
                return (
                  <td key={q.id} className="px-3 py-2 text-right">
                    <Money value={paiseOf(q.landed)} className="block font-semibold" />
                    <span className="block text-xs text-muted-foreground">
                      {!v?.complete
                        ? 'Not every line quoted'
                        : v.rank === null
                          ? 'Expired'
                          : `Rank ${v.rank}`}
                    </span>
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
