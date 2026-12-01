import { type ProjectSummary } from '../navigation/project-scope.js';

/**
 * FAKE demo data. Every name here is invented; none refers to a real project, client or person.
 */
export const DEMO_PROJECTS: readonly ProjectSummary[] = [
  {
    id: 'PRJ-001',
    code: 'PRJ-001',
    name: 'Riverside Business Park, Block A',
    type: 'contract',
    status: 'active',
    city: 'Pune',
    estimatedStart: '2025-06-01',
    estimatedCompletion: '2027-03-31',
  },
  {
    id: 'PRJ-002',
    code: 'PRJ-002',
    name: 'Greenfield Homes, Phase 1',
    type: 'development',
    status: 'active',
    city: 'Nashik',
    estimatedStart: '2025-10-01',
    estimatedCompletion: '2028-03-31',
  },
  {
    id: 'PRJ-003',
    code: 'PRJ-003',
    name: 'District Hospital Annexe',
    type: 'contract',
    status: 'active',
    city: 'Aurangabad',
    estimatedStart: '2026-01-15',
    estimatedCompletion: '2027-06-30',
  },
  {
    id: 'PRJ-004',
    code: 'PRJ-004',
    name: 'Lakeview Residency Towers',
    type: 'development',
    status: 'planned',
    city: 'Pune',
    estimatedStart: '2027-04-01',
    estimatedCompletion: '2030-03-31',
  },
  {
    id: 'PRJ-005',
    code: 'PRJ-005',
    name: 'Ring Road Flyover Pier Works',
    type: 'contract',
    status: 'on_hold',
    city: 'Nagpur',
    estimatedStart: '2025-04-01',
    estimatedCompletion: '2027-12-31',
  },
  {
    id: 'PRJ-006',
    code: 'PRJ-006',
    name: 'Sunrise Row Houses',
    type: 'development',
    status: 'completed',
    city: 'Kolhapur',
    estimatedStart: '2023-07-01',
    estimatedCompletion: '2025-09-30',
  },
];

/** FAKE extra project-master details for the demo projects (Phase 5 seed). */
export interface DemoProjectDetail {
  stateCode: string;
  clientName: string | null;
  siteAddress: string;
  actualStart: string | null;
  actualCompletion: string | null;
  statusNote: string | null;
  blocks: readonly { code: string; name: string; kind: 'tower' | 'wing' | 'phase' | 'other' }[];
}

export const DEMO_PROJECT_DETAILS: Readonly<Record<string, DemoProjectDetail>> = {
  'PRJ-001': {
    stateCode: '27',
    clientName: 'Riverside Estates Pvt Ltd (demo client)',
    siteAddress: 'Plot 12, Demo Industrial Area, Pune',
    actualStart: '2025-06-09',
    actualCompletion: null,
    statusNote: null,
    blocks: [
      { code: 'A1', name: 'Office block A1', kind: 'tower' },
      { code: 'A2', name: 'Office block A2', kind: 'tower' },
      { code: 'POD', name: 'Podium and parking', kind: 'other' },
    ],
  },
  'PRJ-002': {
    stateCode: '27',
    clientName: null,
    siteAddress: 'Survey No. 45, Demo Road, Nashik',
    actualStart: '2025-10-06',
    actualCompletion: null,
    statusNote: null,
    blocks: [
      { code: 'W-A', name: 'Wing A', kind: 'wing' },
      { code: 'W-B', name: 'Wing B', kind: 'wing' },
    ],
  },
  'PRJ-003': {
    stateCode: '27',
    clientName: 'Public Works Department (demo client)',
    siteAddress: 'District Hospital campus, Aurangabad',
    actualStart: '2026-01-20',
    actualCompletion: null,
    statusNote: null,
    blocks: [],
  },
  'PRJ-004': {
    stateCode: '27',
    clientName: null,
    siteAddress: 'Lake Road, Pune',
    actualStart: null,
    actualCompletion: null,
    statusNote: null,
    blocks: [
      { code: 'P1', name: 'Phase 1 (towers 1 and 2)', kind: 'phase' },
      { code: 'P2', name: 'Phase 2 (towers 3 and 4)', kind: 'phase' },
    ],
  },
  'PRJ-005': {
    stateCode: '27',
    clientName: 'Metro Roads Authority (demo client)',
    siteAddress: 'Ring Road chainage 4+200 to 6+800, Nagpur',
    actualStart: '2025-04-10',
    actualCompletion: null,
    statusNote: 'Demo: work stopped awaiting revised drawings from the client.',
    blocks: [],
  },
  'PRJ-006': {
    stateCode: '27',
    clientName: null,
    siteAddress: 'Sunrise Lane, Kolhapur',
    actualStart: '2023-07-03',
    actualCompletion: '2025-11-28',
    statusNote: null,
    blocks: [],
  },
};

/**
 * FAKE demo standard cost codes: generic construction headings, not the company's list (Q8).
 * Headings come before the codes under them.
 */
export const DEMO_STANDARD_COST_CODES: readonly { code: string; name: string; unit?: string }[] = [
  { code: '01', name: 'Preliminaries and site establishment' },
  { code: '01.01', name: 'Site office and stores', unit: 'LS' },
  { code: '01.02', name: 'Temporary power and water', unit: 'LS' },
  { code: '01.03', name: 'Security and housekeeping', unit: 'month' },
  { code: '02', name: 'Earthwork' },
  { code: '02.01', name: 'Excavation', unit: 'cum' },
  { code: '02.02', name: 'Backfilling', unit: 'cum' },
  { code: '03', name: 'Concrete works' },
  { code: '03.01', name: 'PCC', unit: 'cum' },
  { code: '03.02', name: 'RCC', unit: 'cum' },
  { code: '03.03', name: 'Reinforcement steel', unit: 'kg' },
  { code: '03.04', name: 'Shuttering', unit: 'sqm' },
  { code: '04', name: 'Masonry and plaster' },
  { code: '04.01', name: 'Block masonry', unit: 'cum' },
  { code: '04.02', name: 'Internal plaster', unit: 'sqm' },
  { code: '04.03', name: 'External plaster', unit: 'sqm' },
  { code: '05', name: 'Finishes' },
  { code: '05.01', name: 'Flooring and tiling', unit: 'sqm' },
  { code: '05.02', name: 'Painting', unit: 'sqm' },
  { code: '05.03', name: 'Doors and windows', unit: 'nos' },
  { code: '06', name: 'MEP services' },
  { code: '06.01', name: 'Electrical', unit: 'LS' },
  { code: '06.02', name: 'Plumbing and drainage', unit: 'LS' },
  { code: '06.03', name: 'Fire fighting', unit: 'LS' },
  { code: '07', name: 'External development' },
  { code: '08', name: 'Site overheads' },
  { code: '08.01', name: 'Site staff salaries', unit: 'month' },
  { code: '08.02', name: 'Equipment hire', unit: 'LS' },
];

/** FAKE demo project-only cost codes, under standard headings. */
export const DEMO_PROJECT_COST_CODES: Readonly<
  Record<string, readonly { code: string; name: string; unit?: string }[]>
> = {
  'PRJ-001': [{ code: '05.04', name: 'Glass facade (this project only)', unit: 'sqm' }],
  'PRJ-005': [
    { code: '03.05', name: 'Pier caps and pedestals', unit: 'cum' },
    { code: '03.06', name: 'Precast segments', unit: 'nos' },
  ],
};
