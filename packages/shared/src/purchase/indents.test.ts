import { describe, expect, it } from 'vitest';
import { type Paise, rupees } from '../money/money.js';
import { type ApprovalPolicy, approvalRoute } from '../settings/approvals.js';
import {
  addIndentLinesRequestSchema,
  createIndentRequestSchema,
  DEFAULT_PURCHASE_SETTINGS,
  indentAmountsByCode,
  indentBudgetCheck,
  indentLineAmount,
  indentLineInputSchema,
  indentReasonRequestSchema,
  indentRouteAmount,
  indentSubmitProblems,
  indentTotal,
  purchaseSettingsSchema,
  updateIndentLineRequestSchema,
} from './indents.js';

const p = (n: bigint | number) => BigInt(n) as Paise;
const m = (entries: [string, bigint][]) => new Map(entries.map(([k, v]) => [k, p(v)]));

describe('indent line amounts', () => {
  it('multiplies quantity by the estimated rate, rounding half up once per line', () => {
    // 250 bags x ₹385.00 = ₹96,250.00
    expect(indentLineAmount('250', rupees('385'))).toBe(9_625_000n);
    // 2.375 MT x ₹62,450.50 = ₹1,48,319.9375 -> 14,831,993.75 paise -> 14,831,994 (half up)
    expect(indentLineAmount('2.375', rupees('62450.50'))).toBe(14_831_994n);
    // 0.001 x ₹5.00 = 0.5 paise -> 1 paisa
    expect(indentLineAmount('0.001', rupees('5'))).toBe(1n);
  });

  it('adds rounded line amounts and leaves lines without a rate out', () => {
    const half = indentLineAmount('0.001', rupees('5'));
    expect(indentTotal([{ amount: half }, { amount: half }, { amount: null }])).toBe(2n);
    expect(indentTotal([])).toBe(0n);
  });

  it('adds amounts per cost code in first-seen order, skipping uncoded or unpriced lines', () => {
    const byCode = indentAmountsByCode([
      { costCodeId: 'b', amount: p(100) },
      { costCodeId: 'a', amount: p(50) },
      { costCodeId: 'b', amount: p(25) },
      { costCodeId: null, amount: p(999) },
      { costCodeId: 'a', amount: null },
    ]);
    expect([...byCode]).toEqual([
      ['b', 125n],
      ['a', 50n],
    ]);
  });
});

describe('indentBudgetCheck', () => {
  it('works out budget - committed - this indent per cost code', () => {
    // Cement: budget ₹10,00,000; other indents ₹6,00,000; this ₹3,00,000 -> ₹1,00,000 left.
    // Steel:  budget ₹5,00,000; other indents ₹4,50,000; this ₹1,00,000 -> ₹50,000 over.
    const check = indentBudgetCheck(
      m([
        ['cement', 30_000_000n],
        ['steel', 10_000_000n],
      ]),
      m([
        ['cement', 100_000_000n],
        ['steel', 50_000_000n],
      ]),
      m([
        ['cement', 60_000_000n],
        ['steel', 45_000_000n],
      ]),
      true,
    );
    expect(check.rows).toEqual([
      {
        costCodeId: 'cement',
        budget: 100_000_000n,
        committed: 60_000_000n,
        thisIndent: 30_000_000n,
        remaining: 10_000_000n,
        status: 'within',
      },
      {
        costCodeId: 'steel',
        budget: 50_000_000n,
        committed: 45_000_000n,
        thisIndent: 10_000_000n,
        remaining: -5_000_000n,
        status: 'over',
      },
    ]);
    expect(check.overBudget).toBe(true);
  });

  it('treats using the budget exactly as within, one paisa more as over', () => {
    const exact = indentBudgetCheck(m([['a', 400n]]), m([['a', 1000n]]), m([['a', 600n]]), true);
    expect(exact.rows[0]).toMatchObject({ remaining: 0n, status: 'within' });
    expect(exact.overBudget).toBe(false);
    const over = indentBudgetCheck(m([['a', 401n]]), m([['a', 1000n]]), m([['a', 600n]]), true);
    expect(over.rows[0]).toMatchObject({ remaining: -1n, status: 'over' });
  });

  it('flags a cost code with no budget, and every code when there is no baseline', () => {
    const some = indentBudgetCheck(
      m([
        ['a', 10n],
        ['b', 10n],
      ]),
      m([['a', 100n]]),
      new Map(),
      true,
    );
    expect(some.rows.map((r) => r.status)).toEqual(['within', 'no_budget']);
    expect(some.overBudget).toBe(true);
    const none = indentBudgetCheck(m([['a', 10n]]), new Map(), new Map(), false);
    expect(none).toMatchObject({ hasBaseline: false, overBudget: true });
    expect(none.rows[0]).toMatchObject({ budget: 0n, remaining: -10n, status: 'no_budget' });
  });

  it('is within budget with nothing to check', () => {
    expect(indentBudgetCheck(new Map(), new Map(), new Map(), true).overBudget).toBe(false);
  });
});

describe('indentRouteAmount', () => {
  const single: ApprovalPolicy = {
    mode: 'single',
    selfApproval: false,
    levels: [
      { roleKey: 'planning', upTo: rupees('500000') },
      { roleKey: 'director', upTo: null },
    ],
  };
  const chain: ApprovalPolicy = {
    mode: 'chain',
    selfApproval: false,
    levels: [
      { roleKey: 'planning', upTo: rupees('100000') },
      { roleKey: 'purchase', upTo: rupees('500000') },
      { roleKey: 'director', upTo: null },
    ],
  };

  it('keeps the total when within budget or when the rule only warns or blocks', () => {
    expect(indentRouteAmount(single, p(1000), false, 'top_approver')).toBe(1000n);
    expect(indentRouteAmount(single, p(1000), true, 'warn')).toBe(1000n);
    expect(indentRouteAmount(single, p(1000), true, 'block')).toBe(1000n);
  });

  it('sends an over-budget indent past every limit, to the last level', () => {
    // ₹10 over budget: route as if above ₹5,00,000 -> Director only (single mode).
    const amount = indentRouteAmount(single, p(1000), true, 'top_approver');
    expect(amount).toBe(rupees('500000') + 1n);
    expect(approvalRoute(single, amount)).toEqual([{ roleKeys: ['director'] }]);
    // Chain mode: every level signs.
    const chained = indentRouteAmount(chain, p(1000), true, 'top_approver');
    expect(approvalRoute(chain, chained).map((s) => s.roleKeys)).toEqual([
      ['planning'],
      ['purchase'],
      ['director'],
    ]);
  });

  it('keeps a total already above every limit', () => {
    expect(indentRouteAmount(single, rupees('900000'), true, 'top_approver')).toBe(
      rupees('900000'),
    );
  });

  it('handles a policy with one unlimited level', () => {
    const one: ApprovalPolicy = {
      mode: 'single',
      selfApproval: false,
      levels: [{ roleKey: 'director', upTo: null }],
    };
    expect(approvalRoute(one, indentRouteAmount(one, p(5), true, 'top_approver'))).toEqual([
      { roleKeys: ['director'] },
    ]);
  });
});

describe('indentSubmitProblems', () => {
  const line = (
    over: Partial<Parameters<typeof indentSubmitProblems>[0]['lines'][number]> = {},
  ) => ({
    position: 1,
    description: 'OPC 53 cement',
    costCodeId: 'c1',
    quantity: '10.000',
    rate: p(38_500),
    ...over,
  });
  const usable = (id: string) => (id === 'c1' ? 'usable' : id === 'h1' ? 'not_usable' : undefined);

  it('passes a complete indent', () => {
    expect(
      indentSubmitProblems(
        { lines: [line()], requiredBy: '2026-12-10', today: '2026-12-10' },
        usable,
      ),
    ).toEqual([]);
  });

  it('lists every problem in words', () => {
    expect(
      indentSubmitProblems(
        {
          lines: [
            line({ costCodeId: null }),
            line({ position: 2, costCodeId: 'h1', rate: null }),
            line({ position: 3, costCodeId: 'zz', quantity: '0.000' }),
          ],
          requiredBy: '2026-12-09',
          today: '2026-12-10',
        },
        usable,
      ),
    ).toEqual([
      'The required-by date has passed; choose today or a later date.',
      'Line 1: choose a cost code.',
      'Line 2: the cost code is a heading or switched off; use a code under it.',
      'Line 2: enter the estimated rate.',
      'Line 3: the cost code is not in this project.',
      'Line 3: enter a quantity above zero.',
    ]);
  });

  it('needs at least one line', () => {
    expect(
      indentSubmitProblems({ lines: [], requiredBy: '2026-12-10', today: '2026-12-10' }, usable),
    ).toEqual(['Add at least one line before submitting.']);
  });
});

describe('indent requests', () => {
  it('reads a new indent with defaults', () => {
    const r = createIndentRequestSchema.parse({
      projectId: '7f1c2d4e-0000-4000-8000-000000000001',
      requiredBy: '2026-12-20',
      purpose: '  ',
    });
    expect(r.priority).toBe('normal');
    expect(r.purpose).toBeNull();
    expect(
      createIndentRequestSchema.safeParse({
        projectId: '7f1c2d4e-0000-4000-8000-000000000001',
        requiredBy: '2026-02-30',
      }).success,
    ).toBe(false);
  });

  it('checks lines: quantity with three decimals, rate in paise within the limit', () => {
    const ok = {
      costCodeId: null,
      description: 'TMT bars 12 mm',
      unit: 'MT',
      quantity: '2.375',
      rate: '6245050',
    };
    expect(indentLineInputSchema.safeParse(ok).success).toBe(true);
    expect(indentLineInputSchema.safeParse({ ...ok, quantity: '1.2345' }).success).toBe(false);
    expect(indentLineInputSchema.safeParse({ ...ok, quantity: '-1' }).success).toBe(false);
    expect(indentLineInputSchema.safeParse({ ...ok, rate: '12.5' }).success).toBe(false);
    expect(indentLineInputSchema.safeParse({ ...ok, rate: '1000000000000001' }).success).toBe(
      false,
    );
    expect(indentLineInputSchema.safeParse({ ...ok, description: ' ' }).success).toBe(false);
    expect(
      addIndentLinesRequestSchema.safeParse({
        lines: [],
        expectedUpdatedAt: new Date().toISOString(),
      }).success,
    ).toBe(false);
    expect(
      updateIndentLineRequestSchema.safeParse({
        rate: null,
        expectedUpdatedAt: new Date().toISOString(),
      }).success,
    ).toBe(true);
  });

  it('needs a reason to return, reject or cancel', () => {
    const at = new Date().toISOString();
    expect(
      indentReasonRequestSchema.safeParse({ expectedUpdatedAt: at, reason: ' ' }).success,
    ).toBe(false);
    expect(
      indentReasonRequestSchema.safeParse({ expectedUpdatedAt: at, reason: 'Wrong grade' }).success,
    ).toBe(true);
  });

  it('checks the purchase settings', () => {
    expect(purchaseSettingsSchema.safeParse(DEFAULT_PURCHASE_SETTINGS).success).toBe(true);
    expect(purchaseSettingsSchema.safeParse({ indentOverBudget: 'ignore' }).success).toBe(false);
  });
});
