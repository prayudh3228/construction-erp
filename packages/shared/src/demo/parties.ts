import { gstinCheckChar } from '../settings/company.js';
import { type Constitution, type GstRegistration } from '../parties/parties.js';

/**
 * FAKE party master demo data (Phase 6). Every name is invented. The PANs all start with "ZZZ"
 * and carry the serial 0000, which the income-tax department does not issue, so none can be a
 * real PAN; GSTINs are built from those PANs with a correct check character only so the screens
 * show the format. Phone numbers start with 00000 (not a real number range). Bank details use the made-up IFSC prefix DEMO and zero-filled numbers.
 */

/** A fake GSTIN for a fake PAN (state code + PAN + 1 + Z + check character). */
export function demoGstin(stateCode: string, pan: string): string {
  const first14 = `${stateCode}${pan}1Z`;
  return `${first14}${gstinCheckChar(first14)}`;
}

/** Subgroups under the two Tally primary groups. */
export const DEMO_PARTY_GROUPS: readonly { name: string; under: string }[] = [
  { name: 'Material Suppliers', under: 'Sundry Creditors' },
  { name: 'Sub-contractors', under: 'Sundry Creditors' },
  { name: 'Consultants', under: 'Sundry Creditors' },
  { name: 'Equipment Hire', under: 'Sundry Creditors' },
  { name: 'Contract Clients', under: 'Sundry Debtors' },
  { name: 'Flat Buyers', under: 'Sundry Debtors' },
];

export interface DemoParty {
  tallyName: string;
  legalName: string;
  group: string;
  isCreditor: boolean;
  isDebtor: boolean;
  constitution: Constitution;
  gstRegistration: GstRegistration;
  pan: string | null;
  stateCode: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  creditPeriodDays: number | null;
  tdsCategory: string | null;
  active?: boolean;
  inactiveReason?: string;
  bank?: { accountNumber: string; ifsc: string; bankName: string; branch: string };
  /** Demo projects whose client this party is (by project code). */
  clientOf?: readonly string[];
}

export const DEMO_PARTIES: readonly DemoParty[] = [
  {
    tallyName: 'Demo Cement Traders',
    legalName: 'Demo Cement Traders Private Limited',
    group: 'Material Suppliers',
    isCreditor: true,
    isDebtor: false,
    constitution: 'company',
    gstRegistration: 'regular',
    pan: 'ZZZCA0000Z',
    stateCode: '27',
    city: 'Pune',
    phone: '+91 00000 00001',
    email: 'accounts@cement.example.com',
    creditPeriodDays: 30,
    tdsCategory: 'goods',
    bank: {
      accountNumber: '000000000101',
      ifsc: 'DEMO0000001',
      bankName: 'Demo Bank',
      branch: 'Pune Camp',
    },
  },
  {
    tallyName: 'Demo Steel Mart',
    legalName: 'Demo Steel Mart Limited',
    group: 'Material Suppliers',
    isCreditor: true,
    isDebtor: false,
    constitution: 'company',
    gstRegistration: 'regular',
    pan: 'ZZZCB0000Z',
    stateCode: '24',
    city: 'Ahmedabad',
    phone: '+91 00000 00002',
    email: 'sales@steel.example.com',
    creditPeriodDays: 45,
    tdsCategory: 'goods',
  },
  {
    tallyName: 'Example Sand and Aggregates',
    legalName: 'Example Sand and Aggregates',
    group: 'Material Suppliers',
    isCreditor: true,
    isDebtor: false,
    constitution: 'firm',
    gstRegistration: 'unregistered',
    pan: null,
    stateCode: '27',
    city: 'Nashik',
    phone: '+91 00000 00003',
    email: null,
    creditPeriodDays: 15,
    tdsCategory: null,
  },
  {
    tallyName: 'Sample Labour Contractors',
    legalName: 'A. Sample trading as Sample Labour Contractors',
    group: 'Sub-contractors',
    isCreditor: true,
    isDebtor: false,
    constitution: 'individual',
    gstRegistration: 'regular',
    pan: 'ZZZPC0000Z',
    stateCode: '27',
    city: 'Pune',
    phone: '+91 00000 00004',
    email: null,
    creditPeriodDays: 7,
    tdsCategory: 'contractor',
    bank: {
      accountNumber: '000000000202',
      ifsc: 'DEMO0000002',
      bankName: 'Demo Co-operative Bank',
      branch: 'Hadapsar',
    },
  },
  {
    tallyName: 'Demo Structural Consultants LLP',
    legalName: 'Demo Structural Consultants LLP',
    group: 'Consultants',
    isCreditor: true,
    isDebtor: false,
    constitution: 'llp',
    gstRegistration: 'regular',
    pan: 'ZZZFD0000Z',
    stateCode: '27',
    city: 'Mumbai',
    phone: null,
    email: 'billing@consultants.example.com',
    creditPeriodDays: 30,
    tdsCategory: 'professional',
  },
  {
    tallyName: 'Example Crane Hire',
    legalName: 'Example Crane Hire',
    group: 'Equipment Hire',
    isCreditor: true,
    isDebtor: false,
    constitution: 'firm',
    gstRegistration: 'composition',
    pan: 'ZZZFE0000Z',
    stateCode: '27',
    city: 'Aurangabad',
    phone: '+91 00000 00006',
    email: null,
    creditPeriodDays: 30,
    tdsCategory: 'rent_machinery',
  },
  {
    tallyName: 'Demo Hardware Store',
    legalName: 'Demo Hardware Store',
    group: 'Material Suppliers',
    isCreditor: true,
    isDebtor: true,
    constitution: 'individual',
    gstRegistration: 'regular',
    pan: 'ZZZPG0000Z',
    stateCode: '27',
    city: 'Kolhapur',
    phone: '+91 00000 00007',
    email: null,
    creditPeriodDays: 0,
    tdsCategory: 'goods',
  },
  {
    tallyName: 'Riverside Estates Pvt Ltd (demo client)',
    legalName: 'Riverside Estates Private Limited',
    group: 'Contract Clients',
    isCreditor: false,
    isDebtor: true,
    constitution: 'company',
    gstRegistration: 'regular',
    pan: 'ZZZCH0000Z',
    stateCode: '27',
    city: 'Pune',
    phone: null,
    email: 'projects@riverside.example.com',
    creditPeriodDays: 30,
    tdsCategory: null,
    clientOf: ['PRJ-001'],
  },
  {
    tallyName: 'Public Works Department (demo client)',
    legalName: 'Public Works Department, Demo Division',
    group: 'Contract Clients',
    isCreditor: false,
    isDebtor: true,
    constitution: 'government',
    gstRegistration: 'unregistered',
    pan: null,
    stateCode: '27',
    city: 'Aurangabad',
    phone: null,
    email: null,
    creditPeriodDays: 60,
    tdsCategory: null,
    clientOf: ['PRJ-003'],
  },
  {
    tallyName: 'Metro Roads Authority (demo client)',
    legalName: 'Metro Roads Authority',
    group: 'Contract Clients',
    isCreditor: false,
    isDebtor: true,
    constitution: 'government',
    gstRegistration: 'unregistered',
    pan: null,
    stateCode: '27',
    city: 'Nagpur',
    phone: null,
    email: null,
    creditPeriodDays: 90,
    tdsCategory: null,
    clientOf: ['PRJ-005'],
  },
  {
    tallyName: 'B. Example (demo flat buyer)',
    legalName: 'B. Example',
    group: 'Flat Buyers',
    isCreditor: false,
    isDebtor: true,
    constitution: 'individual',
    gstRegistration: 'unregistered',
    pan: null,
    stateCode: '27',
    city: 'Nashik',
    phone: '+91 00000 00011',
    email: null,
    creditPeriodDays: null,
    tdsCategory: null,
  },
  {
    tallyName: 'Old Demo Transport Co',
    legalName: 'Old Demo Transport Company',
    group: 'Sub-contractors',
    isCreditor: true,
    isDebtor: false,
    constitution: 'firm',
    gstRegistration: 'unregistered',
    pan: null,
    stateCode: '27',
    city: 'Pune',
    phone: null,
    email: null,
    creditPeriodDays: 15,
    tdsCategory: 'contractor',
    active: false,
    inactiveReason: 'Demo: no longer used.',
  },
];
