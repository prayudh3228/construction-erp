import { describe, expect, it } from 'vitest';
import { type Paise, rupees } from '../money/money.js';
import { amountsByCostCode, budgetTree, type BudgetCodeRow } from './budget.js';
import {
  createEstimateRequestSchema,
  estimateLineAmount,
  estimateLineInputSchema,
  estimateSubmitProblems,
  estimateTotal,
  estimateVersionLabel,
  returnEstimateRequestSchema,
  updateEstimateLineRequestSchema,
} from './estimates.js';

const p = (n: bigint | number) => BigInt(n) as Paise;

describe('estimate line amounts', () => {
  it('multiplies quantity by rate and rounds half up to the paisa once per line', () => {
    // 12.345 cum x ₹5,450.00 = ₹67,280.25 exactly
    expect(estimateLineAmount('12.345', rupees('5450'))).toBe(6_728_025n);
    // 0.333 x ₹0.05 = ₹0.01665 -> 1.665 paise -> 2 paise (half up)
    expect(estimateLineAmount('0.333', rupees('0.05'))).toBe(2n);
    // 0.001 x ₹4.99 = 0.499 paise -> 0 paise
    expect(estimateLineAmount('0.001', rupees('4.99'))).toBe(0n);
    // 0.001 x ₹5.00 = 0.5 paise -> 1 paisa (half up)
    expect(estimateLineAmount('0.001', rupees('5'))).toBe(1n);
    expect(estimateLineAmount('0', rupees('999'))).toBe(0n);
  });

  it('adds the rounded line amounts, not the raw products', () => {
    // Three lines of 0.001 x ₹5 = 0.5 paise each: each rounds to 1, total 3 (not 1.5 -> 2).
    const one = estimateLineAmount('0.001', rupees('5'));
    expect(estimateTotal([{ amount: one }, { amount: one }, { amount: one }])).toBe(3n);
  });

  it('leaves unpriced lines out of the total', () => {
    expect(estimateTotal([{ amount: p(1000) }, { amount: null }, { amount: p(250) }])).toBe(1250n);
    expect(estimateTotal([])).toBe(0n);
  });

  it('labels versions V1, V2', () => {
    expect(estimateVersionLabel(1)).toBe('V1');
    expect(estimateVersionLabel(12)).toBe('V12');
  });
});

describe('estimateSubmitProblems', () => {
  const line = (over: Partial<Parameters<typeof estimateSubmitProblems>[0][number]> = {}) => ({
    position: 1,
    itemRef: null,
    description: 'Excavation',
    costCodeId: 'leaf',
    rate: p(31000),
    amount: p(31000),
    ...over,
  });
  const state = (id: string) =>
    id === 'leaf' ? ('usable' as const) : id === 'head' ? ('not_usable' as const) : undefined;

  it('accepts priced lines on usable codes', () => {
    expect(estimateSubmitProblems([line()], state)).toEqual([]);
  });

  it('needs at least one line', () => {
    expect(estimateSubmitProblems([], state)).toEqual(['Add at least one line before submitting.']);
  });

  it('names every line without a code, with a heading code, an unknown code or no rate', () => {
    const problems = estimateSubmitProblems(
      [
        line({ position: 1, costCodeId: null }),
        line({ position: 2, itemRef: '2.1', costCodeId: 'head' }),
        line({ position: 3, costCodeId: 'other' }),
        line({ position: 4, rate: null, amount: null }),
      ],
      state,
    );
    expect(problems).toEqual([
      'Line 1: choose a cost code.',
      'Line 2 (2.1): the cost code is a heading or switched off; use a code under it.',
      'Line 3: the cost code is not in this project.',
      'Line 4: enter the rate.',
    ]);
  });

  it('refuses a zero total', () => {
    expect(estimateSubmitProblems([line({ rate: p(0), amount: p(0) })], state)).toEqual([
      'The estimate total is zero; enter the rates.',
    ]);
  });
});

describe('request schemas', () => {
  const projectId = '7f0c2b0a-1111-4222-8333-944445555666';

  it('needs the version to copy only when copying', () => {
    expect(createEstimateRequestSchema.safeParse({ projectId, source: 'blank' }).success).toBe(
      true,
    );
    expect(createEstimateRequestSchema.safeParse({ projectId, source: 'estimate' }).success).toBe(
      false,
    );
    expect(
      createEstimateRequestSchema.safeParse({
        projectId,
        source: 'boq',
        sourceEstimateId: projectId,
      }).success,
    ).toBe(false);
    expect(
      createEstimateRequestSchema.safeParse({
        projectId,
        source: 'estimate',
        sourceEstimateId: projectId,
      }).success,
    ).toBe(true);
  });

  it('checks quantities and rates as exact text', () => {
    const ok = {
      costCodeId: null,
      description: 'PCC',
      unit: 'cum',
      quantity: '12.5',
      rate: '545000',
    };
    expect(estimateLineInputSchema.safeParse(ok).success).toBe(true);
    expect(estimateLineInputSchema.safeParse({ ...ok, quantity: '1.2345' }).success).toBe(false);
    expect(estimateLineInputSchema.safeParse({ ...ok, quantity: '-1' }).success).toBe(false);
    expect(estimateLineInputSchema.safeParse({ ...ok, rate: '12.50' }).success).toBe(false);
    expect(estimateLineInputSchema.safeParse({ ...ok, rate: '-5' }).success).toBe(false);
    expect(estimateLineInputSchema.safeParse({ ...ok, rate: null }).success).toBe(true);
    expect(estimateLineInputSchema.safeParse({ ...ok, description: '  ' }).success).toBe(false);
    expect(
      estimateLineInputSchema.parse({ ...ok, itemRef: '  ' }).itemRef,
      'blank item no is null',
    ).toBeNull();
  });

  it('needs the read time on every change and a reason to return', () => {
    expect(updateEstimateLineRequestSchema.safeParse({ quantity: '1' }).success).toBe(false);
    expect(
      returnEstimateRequestSchema.safeParse({
        expectedUpdatedAt: '2026-12-07T04:30:00.000Z',
        reason: ' ',
      }).success,
    ).toBe(false);
  });
});

describe('budget tree', () => {
  const codes: BudgetCodeRow[] = [
    { id: 'c02', code: '02', name: 'Earthwork', parentId: null, active: true },
    { id: 'c0201', code: '02.01', name: 'Excavation', parentId: 'c02', active: true },
    { id: 'c0202', code: '02.02', name: 'Backfilling', parentId: 'c02', active: true },
    { id: 'c03', code: '03', name: 'Concrete', parentId: null, active: true },
    { id: 'c0301', code: '03.01', name: 'PCC', parentId: 'c03', active: true },
    { id: 'c0302', code: '03.02', name: 'RCC', parentId: 'c03', active: true },
    { id: 'c0302A', code: '03.02.A', name: 'RCC footings', parentId: 'c0302', active: true },
    { id: 'c09', code: '09', name: 'Unused', parentId: null, active: true },
  ];

  it('adds lines up per code', () => {
    const m = amountsByCostCode([
      { costCodeId: 'c0201', amount: p(100) },
      { costCodeId: 'c0201', amount: p(50) },
      { costCodeId: null, amount: p(999) },
      { costCodeId: 'c0301', amount: null },
    ]);
    expect([...m.entries()]).toEqual([['c0201', 150n]]);
  });

  it('rolls amounts up to the headings, in code order, leaving unused codes out', () => {
    // 02.01 = 1,000; 02.02 = 500; 03.02.A = 2,000 -> 02 = 1,500; 03.02 = 2,000; 03 = 2,000.
    const tree = budgetTree(
      codes,
      new Map([
        ['c0202', p(500)],
        ['c0201', p(1000)],
        ['c0302A', p(2000)],
      ]),
    );
    expect(tree.map((n) => [n.code, n.amount, n.heading, n.level])).toEqual([
      ['02', 1500n, true, 1],
      ['02.01', 1000n, false, 2],
      ['02.02', 500n, false, 2],
      ['03', 2000n, true, 1],
      ['03.02', 2000n, true, 2],
      ['03.02.A', 2000n, false, 3],
    ]);
    expect(tree.every((n) => n.compareAmount === null && n.change === null)).toBe(true);
  });

  it('keeps an amount booked to a code that later got codes below it', () => {
    // 03.02 was booked directly (300) before 03.02.A was added under it (200).
    const tree = budgetTree(
      codes,
      new Map([
        ['c0302', p(300)],
        ['c0302A', p(200)],
      ]),
    );
    const rcc = tree.find((n) => n.code === '03.02')!;
    expect([rcc.own, rcc.amount]).toEqual([300n, 500n]);
    expect(tree.find((n) => n.code === '03')!.amount).toBe(500n);
  });

  it('shows the change from an earlier baseline, including codes only one of them uses', () => {
    // New: 02.01 = 1,200, 03.01 = 400. Old: 02.01 = 1,000, 02.02 = 500.
    const tree = budgetTree(
      codes,
      new Map([
        ['c0201', p(1200)],
        ['c0301', p(400)],
      ]),
      new Map([
        ['c0201', p(1000)],
        ['c0202', p(500)],
      ]),
    );
    expect(tree.map((n) => [n.code, n.amount, n.compareAmount, n.change])).toEqual([
      ['02', 1200n, 1500n, -300n],
      ['02.01', 1200n, 1000n, 200n],
      ['02.02', 0n, 500n, -500n],
      ['03', 400n, 0n, 400n],
      ['03.01', 400n, 0n, 400n],
    ]);
  });
});
