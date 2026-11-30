import { describe, expect, it } from 'vitest';
import { LOGO_MAX_BYTES, logoProblem, updateBrandingRequestSchema } from '../branding.js';
import { type Paise } from '../money/money.js';
import {
  type ApprovalPolicy,
  approvalPolicyProblems,
  approvalRefusal,
  approvalRoute,
  approvalState,
  describeLevel,
  versionOn,
} from './approvals.js';
import {
  INDIAN_STATES,
  companyProfileProblems,
  gstinCheckChar,
  isValidGstin,
  updateCompanyProfileRequestSchema,
} from './company.js';
import {
  DOCUMENT_TYPES,
  counterPeriod,
  formatDocumentNumber,
  numberingProblems,
  worstCaseLength,
} from './numbering.js';
import { sessionTimeoutsSchema } from './security.js';

const L = (rupees: number) => (BigInt(rupees) * 100n) as Paise;

describe('company profile', () => {
  // A made-up GSTIN: state 07, the textbook dummy PAN ABCDE1234F, entity 1, Z.
  it('computes the GSTIN check character (worked example)', () => {
    // Values 0,7,A=10,B=11,C=12,D=13,E=14,1,2,3,4,F=15,1,Z=35, times 1,2,1,2,...
    // Products 0,14,10,22,12,26,14,2,2,6,4,30,1,70; 70 is 1*36+34, so it adds 1+34=35.
    // Total 0+14+10+22+12+26+14+2+2+6+4+30+1+35 = 178; 178 mod 36 = 34; 36-34 = 2 -> "2".
    expect(gstinCheckChar('07ABCDE1234F1Z')).toBe('2');
    expect(isValidGstin('07ABCDE1234F1Z2')).toBe(true);
    expect(isValidGstin('07ABCDE1234F1Z3')).toBe(false); // typo in the check character
    expect(isValidGstin('07ABCDE1234F1ZZ')).toBe(false);
    expect(isValidGstin('99ABCDE1234F1Z2')).toBe(false); // no such state
    expect(isValidGstin('07ABCDE1234F0Z2')).toBe(false); // entity number cannot be 0
    expect(isValidGstin('07abcde1234f1z2')).toBe(false); // upper case only (the form upper-cases)
  });

  it('has every state once with a two-digit code', () => {
    const codes = INDIAN_STATES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(c).toMatch(/^\d{2}$/);
    expect(codes).not.toContain('25'); // merged into 26 in 2020
  });

  const valid = {
    legalName: 'Demo Builders Private Limited',
    tradeName: '',
    addressLine1: '1 Demo Road',
    addressLine2: '',
    city: 'Delhi',
    stateCode: '07',
    pinCode: '110001',
    gstin: '07abcde1234f1z2',
    pan: 'abcde1234f',
    tan: '',
    cin: '',
    phone: '',
    email: 'Accounts@Example.com',
    website: '',
  };

  it('normalises the form: upper-case codes, empty optional fields become null', () => {
    const out = updateCompanyProfileRequestSchema.parse(valid);
    expect(out.gstin).toBe('07ABCDE1234F1Z2');
    expect(out.pan).toBe('ABCDE1234F');
    expect(out.tan).toBeNull();
    expect(out.tradeName).toBeNull();
    expect(out.email).toBe('accounts@example.com');
  });

  it('checks the GSTIN against the state and the PAN', () => {
    expect(
      companyProfileProblems({ stateCode: '27', gstin: '07ABCDE1234F1Z2', pan: null }),
    ).toEqual([
      expect.objectContaining({ path: 'gstin', message: expect.stringContaining('Delhi') }),
    ]);
    expect(
      companyProfileProblems({ stateCode: '07', gstin: '07ABCDE1234F1Z2', pan: 'ABCDE9999F' }),
    ).toEqual([expect.objectContaining({ path: 'pan' })]);
    expect(
      companyProfileProblems({ stateCode: '07', gstin: '07ABCDE1234F1Z3', pan: null }),
    ).toEqual([expect.objectContaining({ message: expect.stringContaining('typo') })]);
    expect(updateCompanyProfileRequestSchema.safeParse({ ...valid, stateCode: '27' }).success).toBe(
      false,
    );
  });

  it('refuses malformed numbers', () => {
    for (const [field, value] of [
      ['pan', 'ABCD1234F'],
      ['tan', 'ABC12345E'],
      ['cin', 'X45200MH2020PTC123456'],
      ['pinCode', '012345'],
      ['email', 'not-an-email'],
    ] as const) {
      const r = updateCompanyProfileRequestSchema.safeParse({
        ...valid,
        gstin: '',
        [field]: value,
      });
      expect(r.success, field).toBe(false);
    }
    expect(
      updateCompanyProfileRequestSchema.safeParse({
        ...valid,
        gstin: '',
        tan: 'abcd12345e',
        cin: 'u45200mh2020ptc123456',
      }).success,
    ).toBe(true);
  });
});

describe('numbering series', () => {
  it('formats numbers with financial year, project and padding', () => {
    expect(formatDocumentNumber('PO/{FY}/{SEQ:4}', { date: '2026-11-30', sequence: 7 })).toBe(
      'PO/2026-27/0007',
    );
    // 31 March still belongs to the year that started the previous April.
    expect(formatDocumentNumber('PO/{FY}/{SEQ:4}', { date: '2027-03-31', sequence: 12 })).toBe(
      'PO/2026-27/0012',
    );
    expect(formatDocumentNumber('PO/{FY}/{SEQ:4}', { date: '2027-04-01', sequence: 1 })).toBe(
      'PO/2027-28/0001',
    );
    expect(formatDocumentNumber('INV/{FYS}/{SEQ:5}', { date: '2099-06-01', sequence: 3 })).toBe(
      'INV/99-00/00003',
    );
    expect(
      formatDocumentNumber('IND/{PROJECT}/{FY}/{SEQ:4}', {
        date: '2026-05-01',
        sequence: 10_001,
        projectCode: 'RIV-01',
      }),
    ).toBe('IND/RIV-01/2026-27/10001'); // grows past the padding, never truncated
    expect(formatDocumentNumber('N{SEQ}', { date: '2026-05-01', sequence: 42 })).toBe('N42');
    expect(() =>
      formatDocumentNumber('{PROJECT}-{SEQ}', { date: '2026-05-01', sequence: 1 }),
    ).toThrow('needs a project');
  });

  it('counts per financial year or for ever', () => {
    expect(counterPeriod('yearly', '2026-04-01')).toBe('2026-27');
    expect(counterPeriod('yearly', '2026-03-31')).toBe('2025-26');
    expect(counterPeriod('never', '2026-03-31')).toBe('all');
  });

  it('refuses patterns that would repeat numbers', () => {
    expect(numberingProblems({ pattern: 'PO/{SEQ:4}', reset: 'yearly', scope: 'company' })).toEqual(
      [expect.stringContaining('{FY}')],
    );
    expect(
      numberingProblems({ pattern: 'PO/{FY}/{SEQ:4}', reset: 'yearly', scope: 'project' }),
    ).toEqual([expect.stringContaining('{PROJECT}')]);
    expect(numberingProblems({ pattern: 'PO/{FY}', reset: 'yearly', scope: 'company' })).toEqual([
      expect.stringContaining('exactly one'),
    ]);
    expect(
      numberingProblems({ pattern: '{SEQ}/{SEQ}/{FY}', reset: 'yearly', scope: 'company' }),
    ).toEqual([expect.stringContaining('exactly one')]);
    expect(numberingProblems({ pattern: 'PO/{SEQ:4}', reset: 'never', scope: 'company' })).toEqual(
      [],
    );
  });

  it('refuses unknown parts, stray braces and odd characters', () => {
    const p = (pattern: string) => numberingProblems({ pattern, reset: 'never', scope: 'company' });
    expect(p('PO/{YEAR}/{SEQ}')[0]).toContain('{YEAR}');
    expect(p('PO/{SEQ:0}')[0]).toContain('1 to 9');
    expect(p('PO/{SEQ:10}')[0]).toContain('1 to 9');
    expect(p('PO/{FY:2}/{SEQ}')[0]).toContain('Only {SEQ}');
    expect(p('PO/{SEQ}}')[0]).toContain('Braces');
    expect(p('PO {SEQ}')[0]).toContain('letters, digits');
    expect(p('PO#{SEQ}')[0]).toContain('letters, digits');
  });

  it('keeps GST invoice numbers to 16 characters of letters, digits, - and /', () => {
    // "INV/" (4) + FYS (5) + "/" (1) + SEQ at least 5 = 15.
    expect(worstCaseLength('INV/{FYS}/{SEQ:5}')).toBe(15);
    expect(
      numberingProblems({ pattern: 'INV/{FYS}/{SEQ:5}', reset: 'yearly', scope: 'company' }, true),
    ).toEqual([]);
    // "INV/" + FY (7) + "/" + 5 = 17: too long.
    expect(
      numberingProblems({ pattern: 'INV/{FY}/{SEQ:5}', reset: 'yearly', scope: 'company' }, true),
    ).toEqual([expect.stringContaining('can reach 17')]);
    expect(
      numberingProblems({ pattern: 'IN_{FYS}_{SEQ}', reset: 'yearly', scope: 'company' }, true),
    ).toEqual([expect.stringContaining('"-" and "/"')]);
    // The same underscore is fine outside GST documents.
    expect(
      numberingProblems({ pattern: 'IN_{FYS}_{SEQ}', reset: 'yearly', scope: 'company' }),
    ).toEqual([]);
  });

  it('ships default patterns that pass their own rules', () => {
    const keys = DOCUMENT_TYPES.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const d of DOCUMENT_TYPES) {
      expect(
        numberingProblems(
          { pattern: d.defaultPattern, reset: d.defaultReset, scope: d.defaultScope },
          d.gstDocument,
        ),
        d.key,
      ).toEqual([]);
    }
  });
});

describe('approval-limit rules engine', () => {
  // Finance up to ₹2,00,000; Director any amount.
  const levels = [
    { roleKey: 'finance', upTo: L(200_000) },
    { roleKey: 'director', upTo: null },
  ];
  const single: ApprovalPolicy = { mode: 'single', levels, selfApproval: false };
  const chain: ApprovalPolicy = { mode: 'chain', levels, selfApproval: false };

  it('single mode: the first level that covers the amount, or anyone above it', () => {
    expect(approvalRoute(single, L(0))).toEqual([{ roleKeys: ['finance', 'director'] }]);
    expect(approvalRoute(single, L(200_000))).toEqual([{ roleKeys: ['finance', 'director'] }]); // limit is inclusive
    expect(approvalRoute(single, (L(200_000) + 1n) as Paise)).toEqual([{ roleKeys: ['director'] }]); // one paisa over
  });

  it('chain mode: every level up to the one that covers the amount, in order', () => {
    expect(approvalRoute(chain, L(50_000))).toEqual([{ roleKeys: ['finance'] }]);
    expect(approvalRoute(chain, L(5_00_000))).toEqual([
      { roleKeys: ['finance'] },
      { roleKeys: ['director'] },
    ]);
  });

  it('refuses negative amounts', () => {
    expect(() => approvalRoute(single, -1n as Paise)).toThrow('negative');
  });

  it('walks a chain approval step by step', () => {
    const amount = L(3_50_000);
    const ctx = { makerUserId: 'maker', approvals: [] as { userId: string; roleKey: string }[] };
    expect(approvalState(chain, amount, ctx)).toMatchObject({
      status: 'pending',
      stepIndex: 0,
      roleKeys: ['finance'],
    });
    // The Director cannot jump the queue in chain mode.
    expect(approvalRefusal(chain, amount, ctx, { userId: 'd1', roleKey: 'director' })).toBe(
      'notYourLevel',
    );
    expect(approvalRefusal(chain, amount, ctx, { userId: 'f1', roleKey: 'finance' })).toBeNull();
    ctx.approvals.push({ userId: 'f1', roleKey: 'finance' });
    expect(approvalState(chain, amount, ctx)).toMatchObject({
      stepIndex: 1,
      roleKeys: ['director'],
    });
    expect(approvalRefusal(chain, amount, ctx, { userId: 'd1', roleKey: 'director' })).toBeNull();
    ctx.approvals.push({ userId: 'd1', roleKey: 'director' });
    expect(approvalState(chain, amount, ctx).status).toBe('approved');
    expect(approvalRefusal(chain, amount, ctx, { userId: 'd2', roleKey: 'director' })).toBe(
      'alreadyApproved',
    );
  });

  it('stops the maker approving their own document, unless allowed', () => {
    const ctx = { makerUserId: 'f1', approvals: [] };
    expect(approvalRefusal(single, L(10), ctx, { userId: 'f1', roleKey: 'finance' })).toBe(
      'ownDocument',
    );
    expect(
      approvalRefusal({ ...single, selfApproval: true }, L(10), ctx, {
        userId: 'f1',
        roleKey: 'finance',
      }),
    ).toBeNull();
  });

  it('stops one person approving twice in a chain', () => {
    // A three-level chain where the same person holds a role that could fill two steps is not
    // possible (one role per level), but a person whose role changed mid-way must not count twice.
    const three: ApprovalPolicy = {
      mode: 'chain',
      selfApproval: false,
      levels: [
        { roleKey: 'planning', upTo: L(1_00_000) },
        { roleKey: 'finance', upTo: L(10_00_000) },
        { roleKey: 'director', upTo: null },
      ],
    };
    const ctx = { makerUserId: 'm', approvals: [{ userId: 'p1', roleKey: 'planning' }] };
    expect(approvalRefusal(three, L(20_00_000), ctx, { userId: 'p1', roleKey: 'finance' })).toBe(
      'approvedBefore',
    );
  });

  it('validates policies', () => {
    expect(approvalPolicyProblems(single)).toEqual([]);
    expect(approvalPolicyProblems({ ...single, levels: [] })).toEqual([
      'Add at least one approval level.',
    ]);
    expect(
      approvalPolicyProblems({ ...single, levels: [{ roleKey: 'finance', upTo: L(100) }] }),
    ).toEqual([expect.stringContaining('last level must have no limit')]);
    expect(
      approvalPolicyProblems({
        ...single,
        levels: [
          { roleKey: 'finance', upTo: null },
          { roleKey: 'director', upTo: null },
        ],
      }),
    ).toEqual([expect.stringContaining('never be used')]);
    expect(
      approvalPolicyProblems({
        ...single,
        levels: [
          { roleKey: 'a', upTo: L(500) },
          { roleKey: 'b', upTo: L(500) },
          { roleKey: 'c', upTo: null },
        ],
      }),
    ).toEqual([expect.stringContaining('higher than the one before')]);
    expect(
      approvalPolicyProblems({
        ...single,
        levels: [
          { roleKey: 'a', upTo: 0n as Paise },
          { roleKey: 'a', upTo: null },
        ],
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('only once'),
        expect.stringContaining('more than zero'),
      ]),
    );
  });

  it('picks the dated version that applies on a date', () => {
    const versions = [
      { id: 'a', effectiveFrom: '2026-04-01' },
      { id: 'c', effectiveFrom: '2027-04-01' },
      { id: 'b', effectiveFrom: '2026-10-01' },
    ];
    expect(versionOn(versions, '2026-03-31')).toBeUndefined();
    expect(versionOn(versions, '2026-04-01')?.id).toBe('a');
    expect(versionOn(versions, '2026-09-30')?.id).toBe('a');
    expect(versionOn(versions, '2026-10-01')?.id).toBe('b');
    expect(versionOn(versions, '2030-01-01')?.id).toBe('c');
  });

  it('describes levels in Indian format', () => {
    expect(describeLevel({ roleName: 'Finance', upTo: L(200_000) })).toBe(
      'Finance up to ₹2,00,000',
    );
    expect(describeLevel({ roleName: 'Finance', upTo: 20_000_050n as Paise })).toBe(
      'Finance up to ₹2,00,000.50',
    );
    expect(describeLevel({ roleName: 'Director', upTo: null })).toBe('Director, any amount');
  });
});

describe('session timeouts', () => {
  it('accepts empty (server default) and values inside the limits only', () => {
    const empty = {
      webIdleMinutes: null,
      webAbsoluteHours: null,
      mobileIdleHours: null,
      mobileAbsoluteDays: null,
    };
    expect(sessionTimeoutsSchema.safeParse(empty).success).toBe(true);
    expect(sessionTimeoutsSchema.safeParse({ ...empty, webIdleMinutes: 4 }).success).toBe(false);
    expect(sessionTimeoutsSchema.safeParse({ ...empty, webIdleMinutes: 5 }).success).toBe(true);
    expect(sessionTimeoutsSchema.safeParse({ ...empty, mobileAbsoluteDays: 91 }).success).toBe(
      false,
    );
    expect(sessionTimeoutsSchema.safeParse({ ...empty, webAbsoluteHours: 1.5 }).success).toBe(
      false,
    );
  });
});

describe('branding logo', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const svg = (body: string) =>
    new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);

  it('checks the file really is the declared type', () => {
    expect(logoProblem('image/png', png)).toBeNull();
    expect(logoProblem('image/jpeg', png)).toContain('not a valid JPEG');
    expect(logoProblem('image/png', new Uint8Array())).toContain('empty');
    expect(logoProblem('image/png', new Uint8Array(LOGO_MAX_BYTES + 1))).toContain('256 KB');
    expect(logoProblem('image/svg+xml', png)).toContain('not a valid SVG');
  });

  it('accepts plain SVG and refuses SVG with scripts or outside links', () => {
    expect(
      logoProblem('image/svg+xml', svg('<rect fill="url(#g)" width="4" height="4"/>')),
    ).toBeNull();
    expect(logoProblem('image/svg+xml', svg('<use href="#a"/>'))).toBeNull();
    for (const bad of [
      '<script>alert(1)</script>',
      '<rect onload="alert(1)"/>',
      '<a href="javascript:alert(1)">x</a>',
      '<image href="https://example.com/x.png"/>',
      '<image xlink:href="data:image/png;base64,AAAA"/>',
      '<foreignObject><div/></foreignObject>',
      '<style>@import "https://example.com/x.css";</style>',
      '<rect style="fill:url(https://example.com/x)"/>',
      '<a x:href="https://example.com">x</a>',
      '<a href="&#106;avascript:alert(1)">x</a>',
      '<animate attributeName="href" to="javascript:alert(1)"/>',
      '<set attributeName="href" to="x"/>',
    ]) {
      expect(logoProblem('image/svg+xml', svg(bad)), bad).toContain('scripts or links');
    }
  });

  it('accepts only image data URLs in the request', () => {
    const base = { companyName: 'Demo Co', productName: 'ERP' };
    expect(
      updateBrandingRequestSchema.safeParse({ ...base, logo: 'data:image/png;base64,iVBORw0K' })
        .success,
    ).toBe(true);
    expect(updateBrandingRequestSchema.safeParse({ ...base, logo: null }).success).toBe(true);
    expect(updateBrandingRequestSchema.safeParse(base).success).toBe(true);
    expect(
      updateBrandingRequestSchema.safeParse({ ...base, logo: 'data:text/html;base64,PGI+' })
        .success,
    ).toBe(false);
    expect(
      updateBrandingRequestSchema.safeParse({ ...base, logo: 'https://example.com/logo.png' })
        .success,
    ).toBe(false);
  });
});

describe('default approval limits', () => {
  it('cover every subject, pass the rules, and only use roles that may approve the module', async () => {
    const { APPROVAL_SUBJECTS, DEFAULT_APPROVAL_POLICIES } = await import('./approvals.js');
    const { getSystemRole, isSystemRoleKey } = await import('../access/default-roles.js');
    const { hasGrant } = await import('../access/grants.js');
    expect(Object.keys(DEFAULT_APPROVAL_POLICIES).sort()).toEqual(
      APPROVAL_SUBJECTS.map((s) => s.key).sort(),
    );
    for (const subject of APPROVAL_SUBJECTS) {
      const policy = DEFAULT_APPROVAL_POLICIES[subject.key]!;
      expect(approvalPolicyProblems(policy), subject.key).toEqual([]);
      for (const level of policy.levels) {
        expect(isSystemRoleKey(level.roleKey)).toBe(true);
        const role = getSystemRole(level.roleKey as 'director');
        expect(
          hasGrant(role.grants, subject.module, 'approve'),
          `${subject.key} ${level.roleKey}`,
        ).toBe(true);
      }
    }
  });
});
