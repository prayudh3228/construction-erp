import { DEMO_RFQ_INDENT, DEMO_RFQS } from '@erp/shared/demo';
import {
  compareQuotes,
  financialYearOf,
  type Paise,
  percentToBasisPoints,
  quoteCosts,
  rfqGstCounts,
  rupees,
} from '@erp/shared';
import { insertDemoIndent } from './demo-indents';
import { type Seed } from './seeds';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** 11:00 in India on a day. */
const morning = (iso: string) => new Date(`${iso}T05:30:00.000Z`);
const bp = (pct: string) => {
  const v = percentToBasisPoints(pct);
  if (v === null) throw new Error(`Bad demo percentage ${pct}`);
  return v;
};

/**
 * FAKE Phase 11 data: an approved indent on PRJ-001 (block A1) and two RFQs from its lines, one
 * awarded (one line not to the lowest, with the reason) and one out for quotes with two quotes
 * in, worked out with the same landed-cost rules the API uses.
 */
export function demoRfqsSeed(): Seed {
  return {
    name: '0014-demo-rfqs',
    description: 'Demo RFQs with quotes, a comparative statement and an award (all fake).',
    async run(tx) {
      const indentId = await insertDemoIndent(tx, DEMO_RFQ_INDENT);
      if (!indentId) return;
      const indent = await tx.indent.findUniqueOrThrow({
        where: { id: indentId },
        include: { lines: { orderBy: { position: 'asc' } }, project: true },
      });
      if (indent.status !== 'APPROVED') return;
      const users = new Map(
        (await tx.user.findMany({ where: { username: { startsWith: 'demo.' } } })).map((u) => [
          u.username,
          u,
        ]),
      );
      const parties = new Map(
        (
          await tx.party.findMany({ where: { isCreditor: true, active: true, mergedIntoId: null } })
        ).map((p) => [p.tallyName, p]),
      );
      const settings = await tx.purchaseSettings.findUnique({ where: { id: 1 } });
      const gstCounts = rfqGstCounts(
        (settings?.rfqGstInLandedCost as 'by_project_type' | 'always' | 'never' | undefined) ??
          'by_project_type',
        indent.project.type === 'DEVELOPMENT' ? 'development' : 'contract',
      );
      for (const d of DEMO_RFQS) {
        const creator = users.get(d.createdBy);
        if (!creator) continue;
        const created = morning(d.sentOn);
        const rfq = await tx.rfq.create({
          data: {
            projectId: indent.projectId,
            title: d.title,
            dueDate: day(d.dueDate),
            terms: d.terms,
            createdById: creator.id,
            createdByName: creator.displayName,
            createdAt: created,
            updatedAt: created,
          },
        });
        const lineIds = new Map<number, string>();
        for (const [i, pos] of d.indentLines.entries()) {
          const il = indent.lines.find((l) => l.position === pos);
          if (!il) continue;
          const line = await tx.rfqLine.create({
            data: { rfqId: rfq.id, position: i + 1, indentLineId: il.id },
          });
          lineIds.set(pos, line.id);
        }
        const vendorIds = new Map<string, string>();
        for (const name of d.vendors) {
          const party = parties.get(name);
          if (!party) continue;
          const v = await tx.rfqVendor.create({
            data: { rfqId: rfq.id, partyId: party.id, createdAt: created },
          });
          vendorIds.set(name, v.id);
        }
        if (lineIds.size === 0 || vendorIds.size === 0) continue;

        // Sent: numbered from the company RFQ series.
        const fy = financialYearOf(d.sentOn).label;
        const counter = await tx.numberCounter.findUnique({
          where: {
            seriesKey_period_scopeKey: { seriesKey: 'rfq', period: fy, scopeKey: 'company' },
          },
        });
        const next = Number(counter?.lastValue ?? 0) + 1;
        const number = `RFQ/${fy}/${String(next).padStart(4, '0')}`;
        await tx.$executeRaw`
          INSERT INTO number_counters (series_key, period, scope_key, last_value)
          VALUES ('rfq', ${fy}, 'company', ${next})
          ON CONFLICT (series_key, period, scope_key) DO UPDATE SET last_value = ${next}`;
        await tx.issuedNumber.create({ data: { seriesKey: 'rfq', number, issuedAt: created } });
        await tx.rfq.update({
          where: { id: rfq.id },
          data: {
            status: 'SENT',
            number,
            rfqDate: day(d.sentOn),
            sentById: creator.id,
            sentByName: creator.displayName,
            sentAt: created,
          },
        });

        // Quotes, entered by the RFQ's creator.
        const quotes: {
          id: string;
          vendor: string;
          validUntil: string;
          lines: Map<string, string>;
        }[] = [];
        for (const q of d.quotes) {
          const vendorId = vendorIds.get(q.vendor);
          if (!vendorId) continue;
          const at = morning(q.quoteDate);
          const quotation = await tx.quotation.create({
            data: {
              rfqId: rfq.id,
              rfqVendorId: vendorId,
              vendorRef: q.vendorRef,
              quoteDate: day(q.quoteDate),
              validUntil: day(q.validUntil),
              freightPaise: rupees(q.freight),
              otherChargesPaise: rupees(q.otherCharges),
              deliveryDays: q.deliveryDays,
              paymentTerms: q.paymentTerms,
              enteredById: creator.id,
              enteredByName: creator.displayName,
              createdAt: at,
              updatedAt: at,
            },
          });
          const qLines = new Map<string, string>();
          for (const l of q.lines) {
            const rfqLineId = lineIds.get(l.indentLine);
            if (!rfqLineId) continue;
            const ql = await tx.quotationLine.create({
              data: {
                quotationId: quotation.id,
                rfqLineId,
                ratePaise: rupees(l.rate),
                discountBp: bp(l.discount),
                gstRateBp: bp(l.gst),
              },
            });
            qLines.set(rfqLineId, ql.id);
          }
          quotes.push({
            id: quotation.id,
            vendor: q.vendor,
            validUntil: q.validUntil,
            lines: qLines,
          });
        }
        const lastQuote = d.quotes.reduce((m, q) => (q.quoteDate > m ? q.quoteDate : m), d.sentOn);
        await tx.rfq.update({ where: { id: rfq.id }, data: { updatedAt: morning(lastQuote) } });
        if (!d.award) continue;

        // The award, with the comparison as the API works it out on the award day.
        const awarder = users.get(d.award.by);
        if (!awarder) continue;
        const qty = new Map(
          [...lineIds].map(([pos, id]) => [
            id,
            indent.lines.find((l) => l.position === pos)!.quantity.toFixed(3),
          ]),
        );
        const rows = await tx.quotationLine.findMany({
          where: { quotationId: { in: quotes.map((q) => q.id) } },
        });
        const ordered = [...lineIds.values()];
        const costs = new Map(
          quotes.map((q) => {
            const dq = d.quotes.find((x) => x.vendor === q.vendor)!;
            const mine = rows
              .filter((r) => r.quotationId === q.id)
              .sort((a, b) => ordered.indexOf(a.rfqLineId) - ordered.indexOf(b.rfqLineId));
            return [
              q.id,
              quoteCosts(
                mine.map((r) => ({
                  key: r.rfqLineId,
                  quantity: qty.get(r.rfqLineId)!,
                  rate: r.ratePaise as Paise,
                  discountBp: r.discountBp,
                  gstRateBp: r.gstRateBp,
                })),
                (rupees(dq.freight) + rupees(dq.otherCharges)) as Paise,
                gstCounts,
              ),
            ] as const;
          }),
        );
        const comparison = compareQuotes(
          ordered,
          quotes.map((q) => ({
            quotationId: q.id,
            valid: q.validUntil >= d.award!.on,
            costs: costs.get(q.id)!,
          })),
        );
        for (const a of d.award.lines) {
          const rfqLineId = lineIds.get(a.indentLine);
          const q = quotes.find((x) => x.vendor === a.vendor);
          if (!rfqLineId || !q) continue;
          const qlId = q.lines.get(rfqLineId)!;
          const r = rows.find((x) => x.id === qlId)!;
          const cost = costs.get(q.id)!.lines.find((c) => c.key === rfqLineId)!;
          const entry = comparison.lines
            .find((l) => l.key === rfqLineId)!
            .entries.find((e) => e.quotationId === q.id)!;
          await tx.rfqAward.create({
            data: {
              rfqId: rfq.id,
              rfqLineId,
              quotationId: q.id,
              quotationLineId: qlId,
              quantity: indent.lines.find((l) => l.position === a.indentLine)!.quantity,
              ratePaise: r.ratePaise,
              discountBp: r.discountBp,
              gstRateBp: r.gstRateBp,
              netPaise: cost.net,
              chargesSharePaise: cost.chargesShare,
              gstPaise: cost.gst,
              landedPaise: cost.landed,
              lowest: entry.lowest,
              reason: entry.lowest ? null : (a.reason ?? 'Better delivery terms.'),
              createdAt: morning(d.award.on),
            },
          });
        }
        await tx.rfq.update({
          where: { id: rfq.id },
          data: {
            status: 'AWARDED',
            awardedById: awarder.id,
            awardedByName: awarder.displayName,
            awardedAt: morning(d.award.on),
            awardNote: d.award.note ?? null,
            awardGstCounts: gstCounts,
            updatedAt: morning(d.award.on),
          },
        });
      }
    },
  };
}
