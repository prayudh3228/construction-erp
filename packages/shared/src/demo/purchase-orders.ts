/**
 * FAKE Phase 12 demo purchase orders on PRJ-001, ordering against its approved demo indent (slab
 * casting, block A2) where they say so. Rates are rupees as text; GST in basis points. `state`
 * says how far each order got; numbers follow the order of submission.
 */
export interface DemoPoLine {
  description: string;
  unit: string;
  quantity: string;
  rate: string;
  discountBp: number;
  gstRateBp: number;
  costCode: string;
  /** Position of the line on the approved demo indent it orders against, if any. */
  indentLine?: number;
}

export interface DemoPurchaseOrder {
  projectCode: string;
  vendor: string;
  /** Orders against the approved PRJ-001 indent of 02-12-2026 (by purpose). */
  indentPurpose?: string;
  state: 'draft' | 'submitted' | 'approved' | 'issued';
  submittedOn?: string;
  approvedOn?: string;
  issuedOn?: string;
  acknowledgedOn?: string;
  expectedDelivery: string;
  paymentTerms: string;
  notes?: string;
  lines: DemoPoLine[];
}

export const DEMO_SLAB_INDENT = 'Slab casting, block A2 level 9';

export const DEMO_PURCHASE_ORDERS: DemoPurchaseOrder[] = [
  {
    projectCode: 'PRJ-001',
    vendor: 'Demo Cement Traders',
    indentPurpose: DEMO_SLAB_INDENT,
    state: 'issued',
    submittedOn: '2026-12-03',
    approvedOn: '2026-12-04',
    issuedOn: '2026-12-04',
    acknowledgedOn: '2026-12-05',
    // Past its date: shows as overdue.
    expectedDelivery: '2026-12-09',
    paymentTerms: 'Within 30 days of the bill',
    notes: 'Pour planned for the morning; pump to be arranged by the vendor.',
    lines: [
      {
        description: 'Ready-mix concrete M25',
        unit: 'cum',
        quantity: '70',
        rate: '5450',
        discountBp: 0,
        gstRateBp: 1800,
        costCode: '03.02',
        indentLine: 1,
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    vendor: 'Demo Hardware Store',
    indentPurpose: DEMO_SLAB_INDENT,
    state: 'approved',
    submittedOn: '2026-12-05',
    approvedOn: '2026-12-06',
    expectedDelivery: '2026-12-12',
    paymentTerms: 'Against delivery',
    lines: [
      {
        description: 'Cover blocks 25 mm',
        unit: 'nos',
        quantity: '2000',
        rate: '4.20',
        discountBp: 0,
        gstRateBp: 1800,
        costCode: '03.02',
        indentLine: 2,
      },
      {
        description: 'Plywood for shuttering, 12 mm',
        unit: 'nos',
        quantity: '40',
        rate: '1480',
        discountBp: 250,
        gstRateBp: 1800,
        costCode: '03.04',
        indentLine: 3,
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    vendor: 'Demo Steel Mart',
    state: 'submitted',
    submittedOn: '2026-12-08',
    expectedDelivery: '2026-12-18',
    paymentTerms: 'Within 45 days of the bill',
    lines: [
      {
        description: 'TMT bars Fe 500D, 12 mm',
        unit: 'MT',
        quantity: '6.5',
        rate: '61200',
        discountBp: 100,
        gstRateBp: 1800,
        costCode: '03.03',
      },
      {
        description: 'Binding wire',
        unit: 'kg',
        quantity: '150',
        rate: '78',
        discountBp: 0,
        gstRateBp: 1800,
        costCode: '03.03',
      },
    ],
  },
  {
    projectCode: 'PRJ-001',
    vendor: 'Example Sand and Aggregates',
    state: 'draft',
    expectedDelivery: '2026-12-22',
    paymentTerms: 'Within 15 days of the bill',
    lines: [
      {
        description: 'Crushed sand (M-sand)',
        unit: 'cum',
        quantity: '40',
        rate: '1650',
        discountBp: 0,
        gstRateBp: 500,
        costCode: '03.02',
      },
    ],
  },
];
