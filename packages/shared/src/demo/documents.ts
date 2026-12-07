import { type IntakeSource, type IntakeStatus } from '../documents/intake.js';

/**
 * FAKE demo intakes and a demo BOQ (Phase 7). Every name is invented; none refers to a real
 * project, client or person.
 */
export interface DemoIntake {
  title: string;
  type: 'contract' | 'development';
  source: IntakeSource;
  status: Exclude<IntakeStatus, 'converted'>;
  receivedOn: string;
  dueOn: string | null;
  city: string;
  stateCode: string;
  clientName: string | null;
  /** Tally name of a demo client party. */
  clientParty: string | null;
  /** Rupees as the client or tender states them. */
  estimatedValueRupees: number | null;
  scope: string;
  decisionNote: string | null;
}

export const DEMO_INTAKES: readonly DemoIntake[] = [
  {
    title: 'Demo Logistics Warehouse',
    type: 'contract',
    source: 'tender',
    status: 'open',
    receivedOn: '2026-11-20',
    dueOn: '2026-12-18',
    city: 'Pune',
    stateCode: '27',
    clientName: null,
    clientParty: 'Riverside Estates Pvt Ltd (demo client)',
    estimatedValueRupees: 185_000_000,
    scope: 'Pre-engineered warehouse, 12,000 sqm, with RCC floor and internal roads (demo).',
    decisionNote: null,
  },
  {
    title: 'Example Public School, New Wing',
    type: 'contract',
    source: 'tender',
    status: 'approved',
    receivedOn: '2026-11-05',
    dueOn: '2026-12-10',
    city: 'Aurangabad',
    stateCode: '27',
    clientName: null,
    clientParty: 'Public Works Department (demo client)',
    estimatedValueRupees: 62_500_000,
    scope: 'G+2 classroom wing with labs and toilets (demo).',
    decisionNote: null,
  },
  {
    title: 'Sample Mall Renovation',
    type: 'contract',
    source: 'client_enquiry',
    status: 'declined',
    receivedOn: '2026-10-12',
    dueOn: null,
    city: 'Nagpur',
    stateCode: '27',
    clientName: 'Sample Retail Developers (demo)',
    clientParty: null,
    estimatedValueRupees: 24_000_000,
    scope: 'Interior renovation of two floors while the mall stays open (demo).',
    decisionNote: 'Night work only and a short deadline; not for us this year.',
  },
  {
    title: 'Hill Road Plotted Development',
    type: 'development',
    source: 'own_land',
    status: 'open',
    receivedOn: '2026-12-01',
    dueOn: null,
    city: 'Nashik',
    stateCode: '27',
    clientName: null,
    clientParty: null,
    estimatedValueRupees: null,
    scope: 'Layout of about 80 plots on the company’s own land (demo).',
    decisionNote: null,
  },
];

/** FAKE BOQ lines for the demo project PRJ-001 (rates in rupees). */
export const DEMO_BOQ_PROJECT = 'PRJ-001';
export const DEMO_BOQ_LINES: readonly {
  itemRef: string;
  description: string;
  unit?: string;
  quantity?: string;
  rate?: string;
  costCode?: string;
}[] = [
  { itemRef: '1', description: 'Earthwork' },
  {
    itemRef: '1.1',
    description: 'Excavation in all soils up to 3 m depth',
    unit: 'cum',
    quantity: '4200',
    rate: '310',
    costCode: '02.01',
  },
  {
    itemRef: '1.2',
    description: 'Backfilling with selected earth, compacted',
    unit: 'cum',
    quantity: '1850.5',
    rate: '165',
    costCode: '02.02',
  },
  { itemRef: '2', description: 'Concrete works' },
  {
    itemRef: '2.1',
    description: 'PCC 1:4:8 below foundations',
    unit: 'cum',
    quantity: '320',
    rate: '5450',
    costCode: '03.01',
  },
  {
    itemRef: '2.2',
    description: 'RCC M25 in footings, columns and slabs',
    unit: 'cum',
    quantity: '2760',
    rate: '7850',
    costCode: '03.02',
  },
  {
    itemRef: '2.3',
    description: 'Reinforcement steel Fe 500D, cut, bent and placed',
    unit: 'kg',
    quantity: '331200',
    rate: '78.5',
    costCode: '03.03',
  },
  {
    itemRef: '2.4',
    description: 'Shuttering to slabs and beams',
    unit: 'sqm',
    quantity: '14800',
    rate: '520',
    costCode: '03.04',
  },
  { itemRef: '3', description: 'Masonry and plaster' },
  {
    itemRef: '3.1',
    description: 'AAC block masonry 200 mm',
    unit: 'cum',
    quantity: '1240',
    rate: '6150',
    costCode: '04.01',
  },
  {
    itemRef: '3.2',
    description: 'Internal plaster 12 mm',
    unit: 'sqm',
    quantity: '22500',
    rate: '285',
    costCode: '04.02',
  },
  { itemRef: '4', description: 'Facade' },
  {
    itemRef: '4.1',
    description: 'Unitised glass facade system',
    unit: 'sqm',
    quantity: '3600',
    rate: '14500',
    costCode: '05.04',
  },
];
