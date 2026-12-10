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

/**
 * FAKE Phase 11 demo: one more approved indent on PRJ-001 (block A1 finishing materials), whose
 * lines go out on two RFQs: one awarded (one line not to the lowest, with the reason) and one
 * still out for quotes with two quotes in. Rates and charges are rupees as text; discounts and
 * GST are percentages as text.
 */
export const DEMO_RFQ_INDENT: DemoIndent = {
  projectCode: 'PRJ-001',
  block: 'A1',
  raisedBy: 'demo.site',
  priority: 'normal',
  requiredBy: '2026-12-22',
  purpose: 'Masonry and plaster, block A1 levels 3 to 5',
  state: 'approved',
  submittedOn: '2026-12-04',
  decidedBy: 'demo.planning',
  decidedOn: '2026-12-05',
  lines: [
    {
      description: 'AAC blocks 600 x 200 x 150',
      unit: 'cum',
      quantity: '30',
      rate: '4200',
      costCode: '04.01',
    },
    {
      description: 'Block jointing mortar, 40 kg',
      unit: 'bags',
      quantity: '120',
      rate: '420',
      costCode: '04.01',
    },
    {
      description: 'Gypsum plaster, 25 kg',
      unit: 'bags',
      quantity: '200',
      rate: '380',
      costCode: '04.02',
    },
    {
      description: 'Cement OPC 53 grade, 50 kg',
      unit: 'bags',
      quantity: '300',
      rate: '390',
      costCode: '04.02',
    },
  ],
};

export interface DemoQuoteLine {
  /** Position of the line in DEMO_RFQ_INDENT. */
  indentLine: number;
  rate: string;
  discount: string;
  gst: string;
}

export interface DemoQuote {
  vendor: string;
  vendorRef: string;
  quoteDate: string;
  validUntil: string;
  freight: string;
  otherCharges: string;
  deliveryDays: number;
  paymentTerms: string;
  lines: DemoQuoteLine[];
}

export interface DemoRfq {
  title: string;
  terms: string;
  createdBy: string;
  sentOn: string;
  dueDate: string;
  /** Positions of DEMO_RFQ_INDENT lines. */
  indentLines: number[];
  vendors: string[];
  quotes: DemoQuote[];
  /** When awarded: the day, by whom, and per indent line the vendor (and the reason if needed). */
  award?: {
    on: string;
    by: string;
    note?: string;
    lines: { indentLine: number; vendor: string; reason?: string }[];
  };
}

export const DEMO_RFQS: DemoRfq[] = [
  {
    title: 'AAC blocks and jointing mortar, block A1',
    terms: 'Delivery to PRJ-001 site stores. Prices to include unloading. Quote GST separately.',
    createdBy: 'demo.purchase',
    sentOn: '2026-12-05',
    dueDate: '2026-12-09',
    indentLines: [1, 2],
    vendors: ['Demo Cement Traders', 'Demo Hardware Store', 'Example Sand and Aggregates'],
    quotes: [
      {
        vendor: 'Demo Cement Traders',
        vendorRef: 'DCT/Q/2026/311',
        quoteDate: '2026-12-07',
        validUntil: '2027-01-15',
        freight: '4500',
        otherCharges: '0',
        deliveryDays: 4,
        paymentTerms: '30 days from delivery',
        lines: [
          { indentLine: 1, rate: '4150', discount: '0', gst: '18' },
          { indentLine: 2, rate: '410', discount: '2', gst: '18' },
        ],
      },
      {
        vendor: 'Demo Hardware Store',
        vendorRef: 'DHS-1187',
        quoteDate: '2026-12-08',
        validUntil: '2027-01-08',
        freight: '0',
        otherCharges: '1200',
        deliveryDays: 2,
        paymentTerms: '15 days from delivery',
        lines: [
          { indentLine: 1, rate: '4180', discount: '0', gst: '18' },
          { indentLine: 2, rate: '425', discount: '0', gst: '18' },
        ],
      },
      {
        vendor: 'Example Sand and Aggregates',
        vendorRef: 'ESA/26/77',
        quoteDate: '2026-12-08',
        validUntil: '2026-12-31',
        freight: '6000',
        otherCharges: '0',
        deliveryDays: 10,
        paymentTerms: 'Advance 50%, balance on delivery',
        lines: [{ indentLine: 1, rate: '3990', discount: '0', gst: '18' }],
      },
    ],
    award: {
      on: '2026-12-09',
      by: 'demo.purchase',
      lines: [
        {
          indentLine: 1,
          vendor: 'Demo Hardware Store',
          reason:
            'Lowest vendor delivers in 10 days and asks 50% advance; site needs blocks by 12-12.',
        },
        { indentLine: 2, vendor: 'Demo Cement Traders' },
      ],
    },
  },
  {
    title: 'Gypsum plaster and cement, block A1',
    terms: 'Delivery in two lots to PRJ-001 site stores. Quote GST separately.',
    createdBy: 'demo.purchase',
    sentOn: '2026-12-08',
    dueDate: '2026-12-12',
    indentLines: [3, 4],
    vendors: ['Demo Cement Traders', 'Demo Hardware Store', 'Demo Steel Mart'],
    quotes: [
      {
        vendor: 'Demo Cement Traders',
        vendorRef: 'DCT/Q/2026/318',
        quoteDate: '2026-12-09',
        validUntil: '2027-01-31',
        freight: '2500',
        otherCharges: '0',
        deliveryDays: 3,
        paymentTerms: '30 days from delivery',
        lines: [
          { indentLine: 3, rate: '372', discount: '0', gst: '18' },
          { indentLine: 4, rate: '385', discount: '1.5', gst: '18' },
        ],
      },
      {
        vendor: 'Demo Hardware Store',
        vendorRef: 'DHS-1192',
        quoteDate: '2026-12-09',
        validUntil: '2027-01-31',
        freight: '0',
        otherCharges: '0',
        deliveryDays: 2,
        paymentTerms: '15 days from delivery',
        lines: [
          { indentLine: 3, rate: '365', discount: '0', gst: '18' },
          { indentLine: 4, rate: '392', discount: '0', gst: '18' },
        ],
      },
    ],
  },
];
