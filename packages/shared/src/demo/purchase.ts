/**
 * FAKE Phase 10 demo indents for PRJ-001 (which has a budget baseline) and PRJ-002 (which has
 * none, so its indents are over budget). Rates are estimated rupees as text. Numbers are given
 * in order of submission; `state` says how far each one got.
 */
export interface DemoIndentLine {
  description: string;
  unit: string;
  quantity: string;
  /** Rupees, estimated; empty while not yet known. */
  rate: string;
  costCode: string;
  remarks?: string;
}

export interface DemoIndent {
  projectCode: string;
  block: string | null;
  raisedBy: string;
  priority: 'normal' | 'urgent';
  requiredBy: string;
  purpose: string;
  /** draft: never submitted; returned: back with a reason; submitted; approved; rejected. */
  state: 'draft' | 'returned' | 'submitted' | 'approved' | 'rejected';
  submittedOn?: string;
  /** Who approved, returned or rejected it (username), on which day, and why. */
  decidedBy?: string;
  decidedOn?: string;
  reason?: string;
  overBudgetReason?: string;
  lines: DemoIndentLine[];
}

export const DEMO_INDENTS: DemoIndent[] = [
  {
    projectCode: 'PRJ-001',
    block: 'A2',
    raisedBy: 'demo.site',
    priority: 'normal',
    requiredBy: '2026-12-10',
    purpose: 'Slab casting, block A2 level 9',
    state: 'approved',
    submittedOn: '2026-12-02',
    decidedBy: 'demo.planning',
    decidedOn: '2026-12-03',
    lines: [
      {
        description: 'Ready-mix concrete M25',
        unit: 'cum',
        quantity: '70',
        rate: '5600',
        costCode: '03.02',
      },
      {
        description: 'Cover blocks 25 mm',
        unit: 'nos',
        quantity: '2000',
        rate: '4.50',
        costCode: '03.02',
      },
      {
        description: 'Plywood for shuttering, 12 mm',
        unit: 'nos',
        quantity: '60',
        rate: '1450',
        costCode: '03.04',
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    block: 'A2',
    raisedBy: 'demo.site',
    priority: 'urgent',
    requiredBy: '2026-12-14',
    purpose: 'Reinforcement for columns, block A2 level 10',
    state: 'submitted',
    submittedOn: '2026-12-07',
    lines: [
      {
        description: 'TMT bars Fe550D, 16 mm',
        unit: 'MT',
        quantity: '5',
        rate: '62500',
        costCode: '03.03',
      },
      {
        description: 'TMT bars Fe550D, 10 mm',
        unit: 'MT',
        quantity: '2',
        rate: '63800',
        costCode: '03.03',
      },
      {
        description: 'Binding wire',
        unit: 'kg',
        quantity: '180',
        rate: '78',
        costCode: '03.03',
        remarks: '18 gauge',
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    block: 'POD',
    raisedBy: 'demo.purchase',
    priority: 'normal',
    requiredBy: '2026-12-28',
    purpose: 'Podium waterproofing (not in the estimate)',
    state: 'submitted',
    submittedOn: '2026-12-07',
    overBudgetReason: 'Client asked for podium waterproofing; budget revision to follow.',
    lines: [
      {
        description: 'Crystalline waterproofing compound',
        unit: 'kg',
        quantity: '450',
        rate: '240',
        costCode: '05.01',
      },
      {
        description: 'Polymer-modified mortar',
        unit: 'bag',
        quantity: '120',
        rate: '690',
        costCode: '05.01',
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    block: 'A1',
    raisedBy: 'demo.site',
    priority: 'normal',
    requiredBy: '2027-01-08',
    purpose: 'Block masonry, block A1 levels 5 to 6',
    state: 'returned',
    submittedOn: '2026-12-05',
    decidedBy: 'demo.planning',
    decidedOn: '2026-12-06',
    reason: 'Split by level, and use 150 mm blocks for the external walls.',
    lines: [
      {
        description: 'AAC blocks 600 x 200 x 200',
        unit: 'cum',
        quantity: '96',
        rate: '3900',
        costCode: '04.01',
      },
      {
        description: 'Block jointing mortar',
        unit: 'bag',
        quantity: '240',
        rate: '410',
        costCode: '04.01',
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    block: null,
    raisedBy: 'demo.site',
    priority: 'normal',
    requiredBy: '2027-01-15',
    purpose: 'Excavation tools for the external drain',
    state: 'draft',
    lines: [
      {
        description: 'Excavator hire, 0.9 cum bucket',
        unit: 'hour',
        quantity: '40',
        rate: '1650',
        costCode: '02.01',
      },
      {
        description: 'Diesel for excavator',
        unit: 'litre',
        quantity: '400',
        rate: '',
        costCode: '02.01',
        remarks: 'Rate to be confirmed',
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    block: null,
    raisedBy: 'demo.site',
    priority: 'normal',
    requiredBy: '2026-12-12',
    purpose: 'Site office furniture',
    state: 'rejected',
    submittedOn: '2026-12-04',
    decidedBy: 'demo.planning',
    decidedOn: '2026-12-05',
    reason: 'Furniture moves from the PRJ-003 site office; no purchase needed.',
    lines: [
      { description: 'Office chairs', unit: 'nos', quantity: '8', rate: '4200', costCode: '01.01' },
    ],
  },
];
