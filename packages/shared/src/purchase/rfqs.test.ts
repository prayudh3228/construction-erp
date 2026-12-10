import { describe, expect, it } from 'vitest';
import { type Paise, rupees } from '../money/money.js';
import {
  awardProblems,
  awardRfqRequestSchema,
  basisPointsOf,
  basisPointsText,
  compareQuotes,
  type CompareQuote,
  createQuotationRequestSchema,
  createRfqRequestSchema,
  lowestChoices,
  percentToBasisPoints,
  quoteCosts,
  type QuoteLineIn,
  rfqGstCounts,
  rfqSendProblems,
} from './rfqs.js';
import { DEFAULT_PURCHASE_SETTINGS, purchaseSettingsSchema } from './indents.js';

const p = (n: bigint | number) => BigInt(n) as Paise;
const line = (key: string, quantity: string, rate: string, discountBp = 0, gstRateBp = 1800) =>
  ({ key, quantity, rate: rupees(rate), discountBp, gstRateBp }) satisfies QuoteLineIn;

describe('percentages in basis points', () => {
  it('reads percentages with up to two decimals', () => {
    expect(percentToBasisPoints('18')).toBe(1800);
    expect(percentToBasisPoints('2.5')).toBe(250);
    expect(percentToBasisPoints('0.25')).toBe(25);
    expect(percentToBasisPoints('100')).toBe(10_000);
    expect(percentToBasisPoints(' 5 ')).toBe(500);
  });

  it('refuses more than two decimals, negatives, text and above 100', () => {
    expect(percentToBasisPoints('18.125')).toBeNull();
    expect(percentToBasisPoints('-1')).toBeNull();
    expect(percentToBasisPoints('abc')).toBeNull();
    expect(percentToBasisPoints('100.01')).toBeNull();
    expect(percentToBasisPoints('')).toBeNull();
  });

  it('writes basis points back as short percentages', () => {
    expect(basisPointsText(1800)).toBe('18');
    expect(basisPointsText(250)).toBe('2.5');
    expect(basisPointsText(25)).toBe('0.25');
    expect(basisPointsText(5)).toBe('0.05');
    expect(basisPointsText(0)).toBe('0');
  });

  it('takes a percentage of an amount, rounding half up to the paisa', () => {
    // 999 paise x 2.5% = 24.975 -> 25
    expect(basisPointsOf(p(999), 250)).toBe(25n);
    // 1,000 paise x 18% = 180
    expect(basisPointsOf(p(1000), 1800)).toBe(180n);
    // 3 paise x 50% = 1.5 -> 2 (half up)
    expect(basisPointsOf(p(3), 5000)).toBe(2n);
  });
});

describe('quoteCosts (landed cost)', () => {
  // Worked example:
  //   L1 10 cum x ₹5,500.00 = ₹55,000.00, less 2% (₹1,100.00) = net ₹53,900.00
  //   L2 2,000 nos x ₹4.25 = ₹8,500.00, no discount = net ₹8,500.00
  //   charges ₹2,000 freight + ₹496 other = ₹2,496.00, split 53,900 : 8,500 of 62,400
  //     L1 ₹2,156.00, L2 ₹340.00 (exact)
  //   taxable L1 ₹56,056.00, L2 ₹8,840.00; GST 18%: ₹10,090.08 and ₹1,591.20
  const lines = [line('L1', '10', '5500', 200), line('L2', '2000', '4.25')];
  const charges = rupees('2496');

  it('works out gross, discount, net, charges share, GST and landed per line', () => {
    const c = quoteCosts(lines, charges, true);
    expect(c.lines.map((l) => [l.gross, l.discount, l.net])).toEqual([
      [5_500_000n, 110_000n, 5_390_000n],
      [850_000n, 0n, 850_000n],
    ]);
    expect(c.lines.map((l) => l.chargesShare)).toEqual([215_600n, 34_000n]);
    expect(c.lines.map((l) => l.taxable)).toEqual([5_605_600n, 884_000n]);
    expect(c.lines.map((l) => l.gst)).toEqual([1_009_008n, 159_120n]);
    expect(c.lines.map((l) => l.landed)).toEqual([6_614_608n, 1_043_120n]);
    // ₹66,146.08 / 10 = ₹6,614.608 -> ₹6,614.61 ; ₹10,431.20 / 2000 = ₹5.2156 -> ₹5.22
    expect(c.lines.map((l) => l.landedPerUnit)).toEqual([661_461n, 522n]);
    expect(c.net).toBe(6_240_000n);
    expect(c.charges).toBe(249_600n);
    expect(c.gst).toBe(1_168_128n);
    expect(c.landed).toBe(7_657_728n);
    expect(c.invoice).toBe(7_657_728n);
  });

  it('leaves GST out of landed cost when it does not count, but keeps it on the invoice', () => {
    const c = quoteCosts(lines, charges, false);
    expect(c.lines.map((l) => l.landed)).toEqual([5_605_600n, 884_000n]);
    // ₹56,056.00 / 10 = ₹5,605.60 ; ₹8,840.00 / 2000 = ₹4.42
    expect(c.lines.map((l) => l.landedPerUnit)).toEqual([560_560n, 442n]);
    expect(c.landed).toBe(6_489_600n);
    expect(c.invoice).toBe(7_657_728n);
  });

  it('splits charges so the shares always add back exactly (largest remainder)', () => {
    // Three equal lines, ₹1.00 of freight: 34 + 33 + 33 paise.
    const c = quoteCosts(
      [line('a', '1', '10'), line('b', '1', '10'), line('c', '1', '10')],
      p(100),
      false,
    );
    expect(c.lines.map((l) => l.chargesShare)).toEqual([34n, 33n, 33n]);
    expect(c.charges).toBe(100n);
  });

  it('splits charges evenly when every line nets to zero (100% discount)', () => {
    const c = quoteCosts(
      [line('a', '1', '10', 10_000), line('b', '1', '10', 10_000)],
      p(101),
      false,
    );
    expect(c.lines.map((l) => l.net)).toEqual([0n, 0n]);
    expect(c.lines.map((l) => l.chargesShare)).toEqual([51n, 50n]);
  });

  it('rounds each line once: 2.375 MT x ₹62,450.50 less 1.5%', () => {
    // gross 14,831,993.75 -> 14,831,994; discount 1.5% = 222,479.91 -> 222,480; net 14,609,514
    const c = quoteCosts([line('s', '2.375', '62450.50', 150, 1800)], p(0), false);
    expect(c.lines[0]).toMatchObject({ gross: 14_831_994n, discount: 222_480n, net: 14_609_514n });
    // GST 18% of 14,609,514 = 2,629,712.52 -> 2,629,713
    expect(c.lines[0]!.gst).toBe(2_629_713n);
  });

  it('handles a quote with no lines', () => {
    const c = quoteCosts([], p(5000), true);
    expect(c.lines).toEqual([]);
    expect(c.charges).toBe(0n);
    expect(c.landed).toBe(0n);
  });
});

describe('rfqGstCounts', () => {
  it('follows the project type by default: development includes GST, contract does not', () => {
    expect(rfqGstCounts('by_project_type', 'development')).toBe(true);
    expect(rfqGstCounts('by_project_type', 'contract')).toBe(false);
    expect(rfqGstCounts('always', 'contract')).toBe(true);
    expect(rfqGstCounts('never', 'development')).toBe(false);
  });
});

describe('compareQuotes (comparative statement)', () => {
  const keys = ['L1', 'L2'];
  const quote = (id: string, valid: boolean, l1: string | null, l2: string | null, freight = 0) => {
    const lines = [
      ...(l1 ? [line('L1', '10', l1, 0, 0)] : []),
      ...(l2 ? [line('L2', '100', l2, 0, 0)] : []),
    ];
    return { quotationId: id, valid, costs: quoteCosts(lines, rupees(String(freight)), false) };
  };

  it('ranks valid quotes by landed cost per line and marks the lowest', () => {
    // A: L1 ₹1,000 x 10 = ₹10,000; L2 ₹50 x 100 = ₹5,000; freight ₹1,500 split 10,000:5,000
    //    -> L1 ₹11,000, L2 ₹5,500 landed
    // B: L1 ₹1,050 x 10 = ₹10,500 landed; L2 ₹52 x 100 = ₹5,200 landed (no freight)
    const a = quote('A', true, '1000', '50', 1500);
    const b = quote('B', true, '1050', '52');
    const cmp = compareQuotes(keys, [a, b]);
    const [l1, l2] = cmp.lines;
    expect(l1!.entries.map((e) => [e.quotationId, e.rank, e.lowest, e.cost.landed])).toEqual([
      ['B', 1, true, 1_050_000n],
      ['A', 2, false, 1_100_000n],
    ]);
    expect(l2!.entries.map((e) => [e.quotationId, e.rank, e.lowest])).toEqual([
      ['B', 1, true],
      ['A', 2, false],
    ]);
    expect(l1!.lowestLanded).toBe(1_050_000n);
    // Whole RFQ: A ₹16,500, B ₹15,700
    expect(cmp.vendors.map((v) => [v.quotationId, v.landed, v.complete, v.rank])).toEqual([
      ['A', 1_650_000n, true, 2],
      ['B', 1_570_000n, true, 1],
    ]);
  });

  it('gives expired quotes no rank and never calls them lowest, listing them last', () => {
    const a = quote('A', true, '1000', '50');
    const c = quote('C', false, '900', '40');
    const cmp = compareQuotes(keys, [c, a]);
    expect(cmp.lines[0]!.entries.map((e) => [e.quotationId, e.rank, e.lowest])).toEqual([
      ['A', 1, true],
      ['C', null, false],
    ]);
    expect(cmp.vendors.find((v) => v.quotationId === 'C')?.rank).toBeNull();
  });

  it('lets ties share the lowest mark and rank', () => {
    const cmp = compareQuotes(keys, [
      quote('A', true, '1000', null),
      quote('B', true, '1000', null),
    ]);
    expect(cmp.lines[0]!.entries.map((e) => [e.rank, e.lowest])).toEqual([
      [1, true],
      [1, true],
    ]);
    // Nobody priced L2.
    expect(cmp.lines[1]).toEqual({ key: 'L2', entries: [], lowestLanded: null });
    // Neither prices every line, so neither ranks for the whole RFQ.
    expect(cmp.vendors.every((v) => !v.complete && v.rank === null)).toBe(true);
  });

  it('suggests the lowest valid quote per line, or nothing', () => {
    const cmp = compareQuotes(keys, [
      quote('A', true, '1000', null),
      quote('B', true, '990', null),
    ]);
    expect(lowestChoices(cmp)).toEqual([
      { key: 'L1', quotationId: 'B' },
      { key: 'L2', quotationId: null },
    ]);
  });
});

describe('awardProblems', () => {
  const keys = ['L1', 'L2'];
  const q = (id: string, valid: boolean, l1: string, l2?: string): CompareQuote => ({
    quotationId: id,
    valid,
    costs: quoteCosts(
      [line('L1', '1', l1, 0, 0), ...(l2 ? [line('L2', '1', l2, 0, 0)] : [])],
      p(0),
      false,
    ),
  });
  const cmp = compareQuotes(keys, [
    q('A', true, '100', '50'),
    q('B', true, '110'),
    q('X', false, '90', '40'),
  ]);
  const positions = new Map([
    ['L1', 1],
    ['L2', 2],
  ]);
  const ok = { minQuotes: 1, validQuotes: 2 };

  it('accepts the lowest choices without reasons', () => {
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: 'A' },
          { key: 'L2', quotationId: 'A' },
        ],
        positions,
        ok,
      ),
    ).toEqual([]);
  });

  it('refuses a choice that is not the lowest to anyone but the Director (Q13)', () => {
    const choices = [
      { key: 'L1', quotationId: 'B', reason: 'Earlier delivery' },
      { key: 'L2', quotationId: 'A' },
    ];
    expect(awardProblems(cmp, choices, positions, { ...ok, mayAwardAboveLowest: false })).toEqual([
      'Line 1: only the Director can award a vendor that is not the lowest; ask the Director to award this RFQ.',
    ]);
    expect(awardProblems(cmp, choices, positions, { ...ok, mayAwardAboveLowest: true })).toEqual(
      [],
    );
    // The lowest needs nothing extra.
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: 'A' },
          { key: 'L2', quotationId: 'A' },
        ],
        positions,
        { ...ok, mayAwardAboveLowest: false },
      ),
    ).toEqual([]);
  });

  it('needs a reason for a choice that is not the lowest landed cost', () => {
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: 'B' },
          { key: 'L2', quotationId: 'A' },
        ],
        positions,
        ok,
      ),
    ).toEqual(['Line 1: give the reason for not choosing the lowest landed cost.']);
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: 'B', reason: 'Earlier delivery' },
          { key: 'L2', quotationId: null },
        ],
        positions,
        ok,
      ),
    ).toEqual([]);
  });

  it('refuses expired quotes, vendors who did not quote the line, and missing lines', () => {
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: 'X', reason: 'cheaper' },
          { key: 'L2', quotationId: 'B', reason: 'x' },
        ],
        positions,
        ok,
      ),
    ).toEqual([
      'Line 1: the chosen quote has expired.',
      'Line 2: the chosen vendor did not quote this line.',
    ]);
    expect(awardProblems(cmp, [{ key: 'L1', quotationId: 'A' }], positions, ok)).toEqual([
      'Line 2: choose a vendor or leave it unawarded.',
    ]);
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: 'A' },
          { key: 'L1', quotationId: 'A' },
          { key: 'L9', quotationId: 'A' },
          { key: 'L2', quotationId: null },
        ],
        positions,
        ok,
      ),
    ).toEqual(['Line 1: chosen twice.', 'Line ?: not a line of this RFQ.']);
  });

  it('needs at least one awarded line', () => {
    expect(
      awardProblems(
        cmp,
        [
          { key: 'L1', quotationId: null },
          { key: 'L2', quotationId: null },
        ],
        positions,
        ok,
      ),
    ).toEqual(['Award at least one line.']);
  });

  it('needs an award note when fewer valid quotes came in than the company asks for', () => {
    const choices = [
      { key: 'L1', quotationId: 'A' },
      { key: 'L2', quotationId: 'A' },
    ];
    expect(awardProblems(cmp, choices, positions, { minQuotes: 3, validQuotes: 2 })).toEqual([
      'Only 2 valid quotes (the company asks for 3); give the reason in the award note.',
    ]);
    expect(
      awardProblems(cmp, choices, positions, {
        minQuotes: 3,
        validQuotes: 2,
        note: 'Only two dealers stock it',
      }),
    ).toEqual([]);
  });
});

describe('rfqSendProblems', () => {
  it('needs a line, a vendor and a due date not in the past', () => {
    expect(
      rfqSendProblems({ lines: 1, vendors: 1, dueDate: '2026-12-10', today: '2026-12-10' }),
    ).toEqual([]);
    expect(
      rfqSendProblems({ lines: 0, vendors: 0, dueDate: '2026-12-09', today: '2026-12-10' }),
    ).toEqual([
      'Add at least one indent line.',
      'Invite at least one vendor.',
      'The quote due date has passed; choose today or later.',
    ]);
  });
});

describe('request schemas', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const at = '2026-12-10T05:00:00.000Z';

  it('reads a new RFQ with optional lines and vendors', () => {
    const r = createRfqRequestSchema.parse({
      projectId: id,
      title: ' Cement ',
      dueDate: '2026-12-15',
      terms: '',
    });
    expect(r.title).toBe('Cement');
    expect(r.terms).toBeNull();
    expect(
      createRfqRequestSchema.safeParse({ projectId: id, title: '', dueDate: '2026-12-15' }).success,
    ).toBe(false);
    expect(
      createRfqRequestSchema.safeParse({ projectId: id, title: 'x', dueDate: '2026-02-30' })
        .success,
    ).toBe(false);
  });

  it('reads a quotation: positive rates in paise, rates in basis points, defaults for charges', () => {
    const q = createQuotationRequestSchema.parse({
      rfqVendorId: id,
      quoteDate: '2026-12-10',
      validUntil: '2026-12-31',
      lines: [{ rfqLineId: id, rate: '550000', gstRateBp: 1800 }],
      expectedUpdatedAt: at,
    });
    expect(q.freight).toBe('0');
    expect(q.lines[0]!.discountBp).toBe(0);
    const bad = (line: object) =>
      createQuotationRequestSchema.safeParse({
        rfqVendorId: id,
        quoteDate: '2026-12-10',
        validUntil: '2026-12-31',
        lines: [{ rfqLineId: id, ...line }],
        expectedUpdatedAt: at,
      }).success;
    expect(bad({ rate: '0', gstRateBp: 1800 })).toBe(false);
    expect(bad({ rate: '-5', gstRateBp: 1800 })).toBe(false);
    expect(bad({ rate: '12.5', gstRateBp: 1800 })).toBe(false);
    expect(bad({ rate: '100', gstRateBp: 10_001 })).toBe(false);
    expect(bad({ rate: '100', gstRateBp: 18.5 })).toBe(false);
    expect(bad({ rate: '100', gstRateBp: 1800, discountBp: -1 })).toBe(false);
    expect(bad({ rate: '1000000000000000000', gstRateBp: 1800 })).toBe(false);
  });

  it('reads an award with lines left unawarded', () => {
    const a = awardRfqRequestSchema.parse({
      lines: [{ rfqLineId: id, quotationId: null }],
      expectedUpdatedAt: at,
    });
    expect(a.lines[0]!.quotationId).toBeNull();
    expect(awardRfqRequestSchema.safeParse({ lines: [], expectedUpdatedAt: at }).success).toBe(
      false,
    );
  });

  it('keeps the RFQ settings in the purchase settings, with demo defaults', () => {
    expect(DEFAULT_PURCHASE_SETTINGS).toMatchObject({
      rfqGstInLandedCost: 'by_project_type',
      rfqMinQuotes: 3,
    });
    expect(
      purchaseSettingsSchema.safeParse({ ...DEFAULT_PURCHASE_SETTINGS, rfqMinQuotes: 0 }).success,
    ).toBe(false);
    expect(
      purchaseSettingsSchema.safeParse({
        ...DEFAULT_PURCHASE_SETTINGS,
        rfqGstInLandedCost: 'maybe',
      }).success,
    ).toBe(false);
  });
});
