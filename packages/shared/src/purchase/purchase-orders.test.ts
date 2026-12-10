import { describe, expect, it } from 'vitest';
import { type Paise, rupees } from '../money/money.js';
import { DEFAULT_PURCHASE_SETTINGS, purchaseSettingsSchema } from './indents.js';
import {
  addPoLinesFromIndentRequestSchema,
  addQuantities,
  createGstRateVersionRequestSchema,
  createPoRequestSchema,
  DEFAULT_GST_RATE_VERSION,
  formatRateBp,
  gstRateListProblems,
  gstRatesOn,
  indentOpenAmount,
  issuePoRequestSchema,
  openQuantity,
  poDeliveryState,
  poLabel,
  poLineInputSchema,
  poLineMoney,
  poListQuerySchema,
  poReasonRequestSchema,
  poSubmitProblems,
  poSupplyType,
  poTotals,
  quantityExceeds,
  reschedulePoRequestSchema,
  updatePoLineRequestSchema,
} from './purchase-orders.js';

const p = (n: bigint | number) => BigInt(n) as Paise;

describe('PO line money', () => {
  it('works out gross, discount, taxable and split GST within the state', () => {
    // 250 bags x ₹385.00 = ₹96,250.00; 2% off = ₹1,925.00; taxable ₹94,325.00
    // 18% within the state: CGST 9% = ₹8,489.25, SGST the same; total ₹1,11,303.50
    const m = poLineMoney('250', rupees('385'), 200, 1800, 'intra');
    expect(m.gross).toBe(9_625_000n);
    expect(m.discount).toBe(192_500n);
    expect(m.taxable).toBe(9_432_500n);
    expect(m.cgst).toBe(848_925n);
    expect(m.sgst).toBe(848_925n);
    expect(m.igst).toBe(0n);
    expect(m.tax).toBe(1_697_850n);
    expect(m.total).toBe(11_130_350n);
  });

  it('charges IGST at the full rate across states', () => {
    // 2.375 MT x ₹62,450.50 = 14,831,993.75 paise -> 14,831,994; no discount
    // IGST 18% = 2,669,758.92 -> 2,669,759; total 17,501,753
    const m = poLineMoney('2.375', rupees('62450.50'), 0, 1800, 'inter');
    expect(m.taxable).toBe(14_831_994n);
    expect(m.igst).toBe(2_669_759n);
    expect(m.cgst + m.sgst).toBe(0n);
    expect(m.total).toBe(17_501_753n);
  });

  it('rounds each half of the GST on its own, half up', () => {
    // taxable 101 paise at 5%: each half 2.5% = 2.525 -> 3 paise; IGST 5.05 -> 5 paise
    expect(poLineMoney('1', p(101), 0, 500, 'intra').tax).toBe(6n);
    expect(poLineMoney('1', p(101), 0, 500, 'inter').tax).toBe(5n);
    // 0.25% within the state: each half 0.125% of ₹1,000 = ₹1.25
    expect(poLineMoney('1', rupees('1000'), 0, 25, 'intra').cgst).toBe(125n);
    // discount of 0.5 paise rounds up to 1 paisa: 1 x 100 paise at 0.5%
    expect(poLineMoney('1', p(100), 50, 0, 'intra').discount).toBe(1n);
  });

  it('handles nil GST, a full discount and zero quantity', () => {
    expect(poLineMoney('10', rupees('50'), 0, 0, 'intra').total).toBe(50_000n);
    expect(poLineMoney('10', rupees('50'), 10_000, 1800, 'intra').total).toBe(0n);
    expect(poLineMoney('0', rupees('50'), 0, 1800, 'inter').total).toBe(0n);
  });

  it('adds rounded line figures for the order totals', () => {
    const a = poLineMoney('1', p(101), 0, 500, 'intra');
    const b = poLineMoney('1', p(101), 0, 500, 'intra');
    const t = poTotals([a, b]);
    expect(t.taxable).toBe(202n);
    expect(t.cgst).toBe(6n);
    expect(t.sgst).toBe(6n);
    expect(t.tax).toBe(12n);
    expect(t.total).toBe(214n);
    expect(poTotals([]).total).toBe(0n);
  });
});

describe('place of supply', () => {
  it('compares the vendor state with the place of supply', () => {
    expect(poSupplyType({ stateCode: '27', gstin: null }, '27').supply).toBe('intra');
    expect(poSupplyType({ stateCode: '29', gstin: null }, '27').supply).toBe('inter');
  });
  it('falls back to the GSTIN, then to within the state with a warning', () => {
    expect(poSupplyType({ stateCode: null, gstin: '29ABCDE1234F1Z5' }, '27')).toEqual({
      supply: 'inter',
      vendorState: '29',
      vendorStateKnown: true,
    });
    expect(poSupplyType({ stateCode: null, gstin: null }, '27')).toEqual({
      supply: 'intra',
      vendorState: null,
      vendorStateKnown: false,
    });
  });
});

describe('GST rate list', () => {
  const versions = [
    { effectiveFrom: '2025-09-22', ratesBp: [0, 500, 1800, 4000] },
    { effectiveFrom: '2017-07-01', ratesBp: [0, 500, 1200, 1800, 2800] },
  ];
  it('picks the version in force on the date', () => {
    expect(gstRatesOn(versions, '2025-09-21')).toContain(1200);
    expect(gstRatesOn(versions, '2025-09-22')).not.toContain(1200);
    expect(gstRatesOn(versions, '2017-06-30')).toBeNull();
  });
  it('formats basis points as a percentage', () => {
    expect(formatRateBp(1800)).toBe('18%');
    expect(formatRateBp(25)).toBe('0.25%');
    expect(formatRateBp(250)).toBe('2.5%');
    expect(formatRateBp(0)).toBe('0%');
  });
  it('starts from the demo default list', () => {
    expect(DEFAULT_GST_RATE_VERSION.ratesBp).toEqual([0, 25, 300, 500, 1800, 4000]);
  });
  it('checks a new list', () => {
    expect(gstRateListProblems([0, 500])).toEqual([]);
    expect(gstRateListProblems([])).toContain('Add at least one rate.');
    expect(gstRateListProblems([500, 500])).toContain('Each rate can appear only once.');
    expect(gstRateListProblems([10_001])).toHaveLength(1);
    expect(gstRateListProblems([1.5])).toHaveLength(1);
    expect(
      createGstRateVersionRequestSchema.safeParse({ effectiveFrom: '2027-04-01', ratesBp: [] })
        .success,
    ).toBe(false);
  });
});

describe('indent quantities still open', () => {
  it('subtracts what is ordered and never goes below zero', () => {
    expect(openQuantity('100', '40.5')).toBe('59.500');
    expect(openQuantity('100', '120')).toBe('0.000');
    expect(addQuantities('0.001', '2.5')).toBe('2.501');
    expect(quantityExceeds('10.001', '10')).toBe(true);
    expect(quantityExceeds('10.000', '10')).toBe(false);
  });
  it('commits the estimated rate on the open quantity only', () => {
    // 100 bags at ₹380, 60 ordered: 40 x ₹380 = ₹15,200
    expect(indentOpenAmount('100', '60', rupees('380'))).toBe(1_520_000n);
    expect(indentOpenAmount('100', '100', rupees('380'))).toBe(0n);
    expect(indentOpenAmount('100', '0', null)).toBe(0n);
  });
});

describe('delivery tracking', () => {
  it('tracks only approved and sent orders', () => {
    expect(poDeliveryState('draft', '2026-01-01', '2026-12-10', 3)).toBe('none');
    expect(poDeliveryState('closed', '2026-01-01', '2026-12-10', 3)).toBe('none');
  });
  it('is overdue after the date, due soon inside the window', () => {
    expect(poDeliveryState('issued', '2026-12-09', '2026-12-10', 3)).toBe('overdue');
    expect(poDeliveryState('issued', '2026-12-10', '2026-12-10', 3)).toBe('due_soon');
    expect(poDeliveryState('approved', '2026-12-13', '2026-12-10', 3)).toBe('due_soon');
    expect(poDeliveryState('approved', '2026-12-14', '2026-12-10', 3)).toBe('on_time');
    expect(poDeliveryState('approved', '2026-12-10', '2026-12-10', 0)).toBe('due_soon');
    // across a year end
    expect(poDeliveryState('issued', '2027-01-02', '2026-12-30', 3)).toBe('due_soon');
  });
});

describe('submit checks', () => {
  const vendor = { isCreditor: true, active: true, merged: false };
  const line = {
    position: 1,
    costCodeId: 'cc',
    quantity: '10.000',
    rate: p(100),
    gstRateBp: 1800,
    openOnIndent: null,
  };
  const base = {
    vendor,
    lines: [line],
    expectedDelivery: '2026-12-20',
    today: '2026-12-10',
    gstRatesBp: [0, 500, 1800],
    total: p(1180),
  };
  const usable = () => 'usable' as const;

  it('passes a complete order', () => {
    expect(poSubmitProblems(base, usable)).toEqual([]);
  });

  it('needs a vendor that is an active, unmerged creditor', () => {
    expect(poSubmitProblems({ ...base, vendor: null }, usable)).toContain('Choose the vendor.');
    expect(poSubmitProblems({ ...base, vendor: { ...vendor, merged: true } }, usable)[0]).toMatch(
      /merged/,
    );
    expect(poSubmitProblems({ ...base, vendor: { ...vendor, active: false } }, usable)[0]).toMatch(
      /switched off/,
    );
    expect(
      poSubmitProblems({ ...base, vendor: { ...vendor, isCreditor: false } }, usable)[0],
    ).toMatch(/not a creditor/);
  });

  it('checks dates, lines and the GST list', () => {
    expect(poSubmitProblems({ ...base, expectedDelivery: '2026-12-09' }, usable)[0]).toMatch(
      /passed/,
    );
    expect(poSubmitProblems({ ...base, lines: [] }, usable)).toContain(
      'Add at least one line before submitting.',
    );
    expect(poSubmitProblems({ ...base, gstRatesBp: null }, usable)).toContain(
      'There is no list of GST rates for today.',
    );
    const bad = poSubmitProblems(
      {
        ...base,
        lines: [{ ...line, costCodeId: null, quantity: '0.000', rate: null, gstRateBp: 1200 }],
      },
      usable,
    );
    expect(bad).toEqual([
      'Line 1: choose a cost code.',
      'Line 1: enter a quantity above zero.',
      'Line 1: enter the rate.',
      'Line 1: GST 12% is not in the list of allowed rates for today.',
    ]);
    expect(poSubmitProblems({ ...base, lines: [{ ...line, gstRateBp: null }] }, usable)).toContain(
      'Line 1: choose the GST rate.',
    );
  });

  it('checks cost codes against the project list', () => {
    expect(poSubmitProblems(base, () => undefined)[0]).toMatch(/not in this project/);
    expect(poSubmitProblems(base, () => 'not_usable')[0]).toMatch(/heading or switched off/);
  });

  it('refuses ordering more than the indent line has open', () => {
    const over = poSubmitProblems(
      { ...base, lines: [{ ...line, quantity: '10.001', openOnIndent: '10.000' }] },
      usable,
    );
    expect(over[0]).toMatch(/more than the indent line has open \(10.000 left/);
    expect(
      poSubmitProblems({ ...base, lines: [{ ...line, openOnIndent: '10.000' }] }, usable),
    ).toEqual([]);
  });

  it('refuses a zero total once everything else is right', () => {
    expect(poSubmitProblems({ ...base, total: p(0) }, usable)).toEqual([
      'The order total is zero; a purchase order needs an amount.',
    ]);
  });
});

describe('requests', () => {
  const uuid = '00000000-0000-4000-8000-000000000001';
  it('reads a line with defaults and limits', () => {
    const l = poLineInputSchema.parse({
      costCodeId: null,
      description: ' Cement ',
      unit: 'bag',
      quantity: '10',
      rate: '38500',
      gstRateBp: 1800,
    });
    expect(l.discountBp).toBe(0);
    expect(l.description).toBe('Cement');
    const bad = poLineInputSchema.safeParse({
      costCodeId: null,
      description: 'x',
      unit: 'bag',
      quantity: '1.2345',
      rate: '-1',
      discountBp: 10_001,
      gstRateBp: 1.5,
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.path[0])).toEqual([
      'quantity',
      'rate',
      'discountBp',
      'gstRateBp',
    ]);
  });
  it('reads create, update, list and action requests', () => {
    expect(
      createPoRequestSchema.safeParse({ projectId: uuid, expectedDelivery: '2026-12-31' }).success,
    ).toBe(true);
    expect(
      createPoRequestSchema.safeParse({ projectId: uuid, expectedDelivery: '31-12-2026' }).success,
    ).toBe(false);
    expect(poListQuerySchema.parse({ overdue: 'true' }).overdue).toBe(true);
    expect(poListQuerySchema.safeParse({ status: 'open' }).success).toBe(false);
    const at = new Date().toISOString();
    expect(poReasonRequestSchema.safeParse({ expectedUpdatedAt: at, reason: ' ' }).success).toBe(
      false,
    );
    expect(
      issuePoRequestSchema.safeParse({
        expectedUpdatedAt: at,
        issuedOn: '2026-12-10',
        method: 'fax',
      }).success,
    ).toBe(false);
    expect(
      reschedulePoRequestSchema.safeParse({
        expectedUpdatedAt: at,
        expectedDelivery: '2026-12-31',
        reason: 'Vendor asked',
      }).success,
    ).toBe(true);
    expect(updatePoLineRequestSchema.safeParse({ expectedUpdatedAt: at }).success).toBe(true);
    expect(
      addPoLinesFromIndentRequestSchema.safeParse({ indentId: uuid, expectedUpdatedAt: at })
        .success,
    ).toBe(true);
  });
  it('reads the purchase settings with the PO fields', () => {
    expect(purchaseSettingsSchema.parse(DEFAULT_PURCHASE_SETTINGS)).toEqual(
      DEFAULT_PURCHASE_SETTINGS,
    );
    expect(
      purchaseSettingsSchema.safeParse({ ...DEFAULT_PURCHASE_SETTINGS, poDueSoonDays: 61 }).success,
    ).toBe(false);
  });
  it('labels numbers with their revision', () => {
    expect(poLabel(null, 0)).toBeNull();
    expect(poLabel('PO/2026-27/0001', 0)).toBe('PO/2026-27/0001');
    expect(poLabel('PO/2026-27/0001', 2)).toBe('PO/2026-27/0001 Rev 2');
  });
});
