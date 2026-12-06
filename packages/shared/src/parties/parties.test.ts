import { describe, expect, it } from 'vitest';
import { demoGstin } from '../demo/index.js';
import {
  createBankAccountRequestSchema,
  createPartyRequestSchema,
  describeDuplicate,
  describePartyGroups,
  IMPORT_NUMBER_TOO_LONG,
  importCellText,
  mapPartyImportHeader,
  maskAccountNumber,
  nameKey,
  panConstitutionWarning,
  parseConstitution,
  parseGstRegistration,
  parseStateCode,
  parseYesNo,
  partyImportRowsFromSheet,
  partyImportTemplateCsvRows,
  partyMatchKey,
  partyProblems,
  PARTY_IMPORT_COLUMNS,
  phoneKey,
  tidyName,
  withGstinDefaults,
} from '../index.js';

// Fake PANs and the valid fake GSTINs built from them (see demo/parties.ts).
const PAN_CA = 'ZZYCA0000Z';
const PAN_CB = 'ZZYCB0000Z';
const GSTIN_MH = demoGstin('27', PAN_CA);
// The same GSTIN with its check character changed, so the check fails.
const GSTIN_BAD_CHECK = GSTIN_MH.slice(0, 14) + (GSTIN_MH[14] === '0' ? '1' : '0');
const GROUP_ID = '11111111-2222-4333-8444-555555555555';

const party = {
  tallyName: 'Demo Steel Traders',
  legalName: 'Demo Steel Traders Private Limited',
  groupId: GROUP_ID,
  isCreditor: true,
  isDebtor: false,
  constitution: 'company',
  gstRegistration: 'unregistered',
} as const;

describe('names', () => {
  it('tidies names: trims and collapses runs of spaces and tabs', () => {
    expect(tidyName('  Sharma   &  Sons\t Pvt  Ltd ')).toBe('Sharma & Sons Pvt Ltd');
  });

  it('keys names for same-name checks: tidied and lower-cased', () => {
    expect(nameKey('  Demo   STEEL  Traders ')).toBe('demo steel traders');
    expect(nameKey('Demo Steel Traders')).toBe(nameKey('demo steel   traders'));
  });
});

describe('partyMatchKey keeps different businesses apart', () => {
  it('keeps initials and words like India or Enterprises', () => {
    expect(partyMatchKey('A. M. Patel')).not.toBe(partyMatchKey('A. S. Patel'));
    expect(partyMatchKey('S K Constructions')).not.toBe(partyMatchKey('M K Constructions'));
    expect(partyMatchKey('Tata Steel India')).not.toBe(partyMatchKey('Tata Steel'));
    expect(partyMatchKey('M/s. Sharma Traders')).toBe(partyMatchKey('Sharma Traders'));
    expect(partyMatchKey('Messrs Sharma Traders')).toBe(partyMatchKey('Sharma Traders'));
  });
});

describe('partyMatchKey', () => {
  it('gives the same key for "M/s. Sharma & Sons Pvt. Ltd." and "Sharma and Sons Private Limited"', () => {
    const a = partyMatchKey('M/s. Sharma & Sons Pvt. Ltd.');
    const b = partyMatchKey('Sharma and Sons Private Limited');
    expect(a).toBe(b);
    expect(a).toBe('sharma sons');
  });

  it('is empty when only noise words are left', () => {
    expect(partyMatchKey('M/s. The Company Pvt. Ltd.')).toBe('');
    expect(partyMatchKey('&')).toBe('');
  });

  it('ignores word order and repeated words', () => {
    expect(partyMatchKey('Sons Sharma & Co')).toBe('sharma sons');
    expect(partyMatchKey('Steel Steel Steel')).toBe('steel');
  });

  it('keeps different businesses apart', () => {
    expect(partyMatchKey('Sharma Builders')).not.toBe(partyMatchKey('Sharma Sons'));
  });
});

describe('phoneKey', () => {
  it.each([
    ['+91 98000 00001', '9800000001'],
    ['+91-98000-00001', '9800000001'],
    ['98000 00001', '9800000001'],
    ['098000 00001', '9800000001'],
    ['12345678', '12345678'],
  ])('reduces %s to %s', (input, key) => {
    expect(phoneKey(input)).toBe(key);
  });

  it.each([['1234567'], [''], [null], [undefined], ['no phone']])(
    'gives null for %s (fewer than 8 digits)',
    (input) => {
      expect(phoneKey(input)).toBeNull();
    },
  );
});

describe('PAN and constitution', () => {
  it('warns when a company has a PAN with P as the fourth letter', () => {
    const warning = panConstitutionWarning('ZZYPA0000Z', 'company');
    expect(warning).toContain('"C"');
    expect(warning).toContain('this one has "P"');
  });

  it('does not warn when a company has a PAN with C', () => {
    expect(panConstitutionWarning(PAN_CA, 'company')).toBeNull();
  });

  it('warns when an individual has a company PAN', () => {
    expect(panConstitutionWarning(PAN_CA, 'individual')).toContain('this one has "C"');
  });

  it('never warns for "other"', () => {
    expect(panConstitutionWarning(PAN_CA, 'other')).toBeNull();
    expect(panConstitutionWarning('ZZYPA0000Z', 'other')).toBeNull();
  });

  it.each([['zzyca0000z'], ['ZZYCA000Z'], ['ZZYCA00000'], [null], [undefined]])(
    'gives null for an invalid or missing PAN (%s)',
    (pan) => {
      expect(panConstitutionWarning(pan, 'company')).toBeNull();
    },
  );
});

describe('party rules (partyProblems)', () => {
  it('needs a creditor or debtor role', () => {
    expect(partyProblems({ isCreditor: false, isDebtor: false })).toEqual([
      { path: 'isCreditor', message: 'Tick creditor, debtor or both.' },
    ]);
  });

  it.each(['regular', 'composition'] as const)(
    'asks for a GSTIN from a %s registration',
    (gstRegistration) => {
      expect(partyProblems({ gstRegistration })).toEqual([
        { path: 'gstin', message: 'Enter the GSTIN of a registered party.' },
      ]);
    },
  );

  it('refuses a GSTIN on an unregistered party', () => {
    expect(partyProblems({ gstRegistration: 'unregistered', gstin: GSTIN_MH })).toEqual([
      {
        path: 'gstin',
        message:
          'An unregistered or overseas party has no GSTIN. Change the registration or clear it.',
      },
    ]);
  });

  it('fails a GSTIN with a wrong check character', () => {
    expect(partyProblems({ gstRegistration: 'regular', gstin: GSTIN_BAD_CHECK })).toEqual([
      { path: 'gstin', message: 'This GSTIN fails its check: look for a typo.' },
    ]);
  });

  it('flags a GSTIN whose state differs from the state chosen', () => {
    expect(partyProblems({ gstRegistration: 'regular', gstin: GSTIN_MH, stateCode: '07' })).toEqual(
      [
        {
          path: 'stateCode',
          message: 'The GSTIN is registered in Maharashtra, not the state chosen.',
        },
      ],
    );
  });

  it('flags a PAN that differs from characters 3 to 12 of the GSTIN', () => {
    expect(
      partyProblems({ gstRegistration: 'regular', gstin: GSTIN_MH, pan: PAN_CB, stateCode: '27' }),
    ).toEqual([{ path: 'pan', message: 'The PAN must match characters 3 to 12 of the GSTIN.' }]);
  });

  it('gives no problems for a valid combination', () => {
    expect(
      partyProblems({
        isCreditor: true,
        isDebtor: false,
        gstRegistration: 'regular',
        gstin: GSTIN_MH,
        pan: PAN_CA,
        stateCode: '27',
      }),
    ).toEqual([]);
  });
});

describe('withGstinDefaults', () => {
  it('fills the PAN and state from a valid GSTIN when they are empty', () => {
    expect(withGstinDefaults({ gstin: GSTIN_MH })).toEqual({
      gstin: GSTIN_MH,
      pan: PAN_CA,
      stateCode: '27',
    });
  });

  it('keeps a PAN or state already typed in', () => {
    expect(withGstinDefaults({ gstin: GSTIN_MH, pan: PAN_CB, stateCode: '07' })).toEqual({
      gstin: GSTIN_MH,
      pan: PAN_CB,
      stateCode: '07',
    });
  });

  it('leaves an invalid GSTIN alone', () => {
    const p = { gstin: GSTIN_BAD_CHECK };
    expect(withGstinDefaults(p)).toBe(p);
    expect(withGstinDefaults(p)).toEqual({ gstin: GSTIN_BAD_CHECK });
  });
});

describe('create party request', () => {
  it('trims and collapses the names', () => {
    const v = createPartyRequestSchema.parse({
      ...party,
      tallyName: '  Demo   Steel  Traders ',
      legalName: '\tDemo Steel\n Traders  Private Limited ',
    });
    expect(v).toMatchObject({
      tallyName: 'Demo Steel Traders',
      legalName: 'Demo Steel Traders Private Limited',
    });
  });

  it('upper-cases the GSTIN and PAN', () => {
    const v = createPartyRequestSchema.parse({
      ...party,
      gstRegistration: 'regular',
      gstin: GSTIN_MH.toLowerCase(),
      pan: PAN_CA.toLowerCase(),
      stateCode: '27',
    });
    expect(v.gstin).toBe(GSTIN_MH);
    expect(v.pan).toBe(PAN_CA);
  });

  it('lower-cases the email', () => {
    const v = createPartyRequestSchema.parse({ ...party, email: 'Accounts@Example.COM' });
    expect(v.email).toBe('accounts@example.com');
  });

  it.each([['Demo <Steel>'], ['Demo "Steel"'], ['Demo\\Steel'], ['Demo>Steel']])(
    'refuses %s in the Tally ledger name',
    (tallyName) => {
      const r = createPartyRequestSchema.safeParse({ ...party, tallyName });
      expect(r.success).toBe(false);
      expect(r.error!.issues[0]!.path).toEqual(['tallyName']);
    },
  );

  it('accepts credit periods from 0 to 365 days, whole days only', () => {
    for (const creditPeriodDays of [0, 30, 365, null]) {
      expect(createPartyRequestSchema.safeParse({ ...party, creditPeriodDays }).success).toBe(true);
    }
    for (const creditPeriodDays of [-1, 366, 30.5, '30']) {
      expect(
        createPartyRequestSchema.safeParse({ ...party, creditPeriodDays }).success,
        String(creditPeriodDays),
      ).toBe(false);
    }
  });
});

describe('party groups', () => {
  it('works out path, depth and nature from the primary group, sorted by path', () => {
    const out = describePartyGroups([
      { id: 'd', name: 'Sundry Debtors', parentId: null, nature: 'debtor' },
      { id: 's', name: 'Steel', parentId: 'm', nature: null },
      { id: 'c', name: 'Sundry Creditors', parentId: null, nature: 'creditor' },
      { id: 'm', name: 'Materials', parentId: 'c', nature: null },
    ]);
    expect(out.map((g) => [g.path, g.depth, g.nature])).toEqual([
      ['Sundry Creditors', 1, 'creditor'],
      ['Sundry Creditors / Materials', 2, 'creditor'],
      ['Sundry Creditors / Materials / Steel', 3, 'creditor'],
      ['Sundry Debtors', 1, 'debtor'],
    ]);
    expect(out[2]!.id).toBe('s');
  });

  it('leaves out orphan groups and loops', () => {
    const out = describePartyGroups([
      { id: 'c', name: 'Sundry Creditors', parentId: null, nature: 'creditor' },
      { id: 'x', name: 'Lost', parentId: 'missing', nature: null },
      { id: 'p', name: 'Loop A', parentId: 'q', nature: null },
      { id: 'q', name: 'Loop B', parentId: 'p', nature: null },
    ]);
    expect(out.map((g) => g.id)).toEqual(['c']);
  });
});

describe('describeDuplicate', () => {
  it('names the reasons and the match', () => {
    expect(
      describeDuplicate({
        id: '1',
        tallyName: 'Demo Steel Mart',
        legalName: 'Demo Steel Mart Limited',
        active: true,
        mergedIntoName: null,
        reasons: ['tally_name', 'gstin'],
        blocking: true,
      }),
    ).toBe('Same Tally ledger name, Same GSTIN as Demo Steel Mart');
  });

  it('says when the match is switched off', () => {
    expect(
      describeDuplicate({
        id: '1',
        tallyName: 'Demo Steel Mart',
        legalName: 'Demo Steel Mart Limited',
        active: false,
        mergedIntoName: null,
        reasons: ['name'],
        blocking: false,
      }),
    ).toBe('Very similar name as Demo Steel Mart (switched off)');
  });

  it('says where a merged match went', () => {
    expect(
      describeDuplicate({
        id: '1',
        tallyName: 'Old Steel Mart',
        legalName: 'Old Steel Mart Limited',
        active: true,
        mergedIntoName: 'Demo Steel Traders',
        reasons: ['phone'],
        blocking: false,
      }),
    ).toBe('Same phone number as Old Steel Mart (merged into Demo Steel Traders)');
  });
});

describe('import header and cells', () => {
  it('maps headers ignoring case and spacing, and accepts common aliases', () => {
    expect(
      mapPartyImportHeader([
        '  tally   LEDGER name ',
        'GSTIN/UIN',
        'Credit days',
        'PAN',
        'Mystery',
        null,
        'Phone',
      ]),
    ).toEqual(['tallyName', 'gstin', 'creditPeriodDays', 'pan', null, null, 'phone']);
  });

  it('uses a repeated column once: later copies are ignored', () => {
    expect(mapPartyImportHeader(['Tally ledger name', 'Ledger name', 'Tally ledger name'])).toEqual(
      ['tallyName', null, null],
    );
  });

  it('turns cells into text: integers without exponent, decimals, dates, booleans, empty', () => {
    expect(importCellText(123456789012)).toBe('123456789012');
    // Beyond Excel's precision the digits are already wrong: flagged, never saved.
    expect(importCellText(1e21)).toBe(IMPORT_NUMBER_TOO_LONG);
    expect(importCellText(1234567890123456)).toBe(IMPORT_NUMBER_TOO_LONG);
    expect(importCellText(999999999999999)).toBe('999999999999999');
    expect(importCellText(1234567890123456768)).toBe(IMPORT_NUMBER_TOO_LONG);
    expect(importCellText(12.5)).toBe('12.5');
    expect(importCellText(new Date(Date.UTC(2026, 11, 1)))).toBe('2026-12-01');
    expect(importCellText(true)).toBe('Yes');
    expect(importCellText(false)).toBe('No');
    expect(importCellText(null)).toBe('');
    expect(importCellText(undefined)).toBe('');
    expect(importCellText('  Demo  ')).toBe('Demo');
  });

  it('drops empty rows and keeps spreadsheet line numbers (header is line 1)', () => {
    const sheet = [
      ['Tally ledger name', 'Legal name', 'Group', 'Creditor', 'Phone', 'Unused'],
      ['Demo A', 'Demo A Pvt', 'Sundry Creditors', 'Yes', 9800000001, ''], // line 2
      ['', '  ', null, '', '', ''], // line 3: empty, dropped
      ['', '', '', '', '', 'only in an unused column'], // line 4: nothing mapped, dropped
      ['Demo B', '', '', '', 12345678, ''], // line 5
    ];
    const out = partyImportRowsFromSheet(sheet);
    expect(out.header).toEqual(['tallyName', 'legalName', 'group', 'creditor', 'phone', null]);
    expect(out.rows.map((r) => r.line)).toEqual([2, 5]);
    expect(out.rows[0]!.values).toEqual({
      tallyName: 'Demo A',
      legalName: 'Demo A Pvt',
      group: 'Sundry Creditors',
      creditor: 'Yes',
      phone: '9800000001',
    });
    expect(out.rows[1]!.values).toEqual({ tallyName: 'Demo B', phone: '12345678' });
  });

  it('gives no rows for an empty sheet', () => {
    expect(partyImportRowsFromSheet([])).toEqual({ header: [], rows: [] });
  });
});

describe('cell readers', () => {
  it.each([
    ['Yes', true],
    [' y ', true],
    ['TRUE', true],
    ['1', true],
    ['No', false],
    ['N', false],
    ['false', false],
    ['0', false],
    ['', null],
    [undefined, null],
    ['maybe', 'invalid'],
  ] as const)('reads %j as %j', (text, expected) => {
    expect(parseYesNo(text)).toBe(expected);
  });

  it.each([
    ['Company', 'company'],
    ['Private Limited', 'company'],
    ['Individual or proprietor', 'individual'],
    ['Proprietor', 'individual'],
    ['Sole proprietor', 'individual'],
    ['Partnership', 'firm'],
    ['Hindu undivided family', 'huf'],
    ['Society', 'trust'],
    ['llp', 'llp'],
    ['Other', 'other'],
    ['Spaceship', null],
  ] as const)('reads constitution %s as %s', (text, expected) => {
    expect(parseConstitution(text)).toBe(expected);
  });

  it.each([
    ['Registered (regular)', 'regular'],
    ['composition', 'composition'],
    ['Registered', 'regular'],
    ['Consumer', 'unregistered'],
    ['Unregistered/Consumer', 'unregistered'],
    ['Overseas', 'overseas'],
    ['Local', null],
  ] as const)('reads GST registration %s as %s', (text, expected) => {
    expect(parseGstRegistration(text)).toBe(expected);
  });

  it('reads a state by GST code or by name', () => {
    expect(parseStateCode('27')).toBe('27');
    expect(parseStateCode('7')).toBe('07');
    expect(parseStateCode(' 7 ')).toBe('07');
    expect(parseStateCode('maharashtra')).toBe('27');
    expect(parseStateCode('DELHI')).toBe('07');
    expect(parseStateCode('99')).toBeNull();
    expect(parseStateCode('0')).toBeNull();
    expect(parseStateCode('Atlantis')).toBeNull();
  });
});

describe('import template', () => {
  it('has the column headers, in order', () => {
    const [header] = partyImportTemplateCsvRows();
    expect(header).toEqual(PARTY_IMPORT_COLUMNS.map((c) => c.header));
  });

  it('its example row maps every column and reads as a party', () => {
    const { header, rows } = partyImportRowsFromSheet(partyImportTemplateCsvRows());
    expect(header).toEqual(PARTY_IMPORT_COLUMNS.map((c) => c.key));
    expect(header.every((k) => k !== null)).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.line).toBe(2);
    expect(rows[0]!.values).toEqual({
      tallyName: 'Demo Steel Traders',
      legalName: 'Demo Steel Traders Private Limited',
      group: 'Sundry Creditors',
      creditor: 'Yes',
      debtor: 'No',
      constitution: 'Company',
      gstRegistration: 'Unregistered or consumer',
      address: '12 Example Road',
      city: 'Pune',
      state: 'Maharashtra',
      pinCode: '411001',
      contactPerson: 'A. Example',
      phone: '9800000000',
      email: 'accounts@example.com',
      creditPeriodDays: '30',
      notes: 'Example only: delete this row',
    });
  });
});

describe('bank accounts', () => {
  const account = {
    accountName: 'Demo Holder',
    accountNumber: '000000000101',
    ifsc: 'DEMO0000001',
    bankName: 'Demo Bank',
  };

  it('removes spaces and dashes from the account number', () => {
    const v = createBankAccountRequestSchema.parse({ ...account, accountNumber: '1234 5678-9012' });
    expect(v.accountNumber).toBe('123456789012');
  });

  it('needs 6 to 20 digits', () => {
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, accountNumber: '12345' }).success,
    ).toBe(false);
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, accountNumber: '123456' }).success,
    ).toBe(true);
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, accountNumber: '1'.repeat(20) })
        .success,
    ).toBe(true);
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, accountNumber: '1'.repeat(21) })
        .success,
    ).toBe(false);
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, accountNumber: '12AB56' }).success,
    ).toBe(false);
  });

  it('upper-cases the IFSC and checks its pattern', () => {
    expect(createBankAccountRequestSchema.parse({ ...account, ifsc: ' demo0000001 ' }).ifsc).toBe(
      'DEMO0000001',
    );
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, ifsc: 'SBIN0001234' }).success,
    ).toBe(true);
    // The fifth character must be 0.
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, ifsc: 'DEMO1000001' }).success,
    ).toBe(false);
    expect(
      createBankAccountRequestSchema.safeParse({ ...account, ifsc: 'DEMO000001' }).success,
    ).toBe(false);
  });

  it('shows only the last digits of an account number', () => {
    expect(maskAccountNumber('3456', 12)).toBe('XXXXXXXX3456');
    expect(maskAccountNumber('0123', 6)).toBe('XX0123');
  });
});
