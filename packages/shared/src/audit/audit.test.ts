import { describe, expect, it } from 'vitest';
import { toCsv, csvCell } from '../csv.js';
import { AUDIT_ACTIONS, AUDIT_EVENTS, auditEventLabel, auditQuerySchema } from './audit.js';

describe('audit events', () => {
  it('maps every event to a known action and a label', () => {
    for (const [key, info] of Object.entries(AUDIT_EVENTS)) {
      expect(AUDIT_ACTIONS, key).toContain(info.action);
      expect(info.label.length, key).toBeGreaterThan(3);
      expect(key, key).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
    expect(auditEventLabel('user.deactivated')).toBe('Deactivated a user (leaver)');
    expect(auditEventLabel('later.phase_event')).toBe('later.phase_event');
  });

  it('validates the filters', () => {
    expect(auditQuerySchema.parse({}).limit).toBe(50);
    expect(auditQuerySchema.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success).toBe(
      false,
    );
    expect(auditQuerySchema.safeParse({ from: '30-11-2026' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ actorId: 'nope' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ area: 'payroll', action: 'view' }).success).toBe(true);
    expect(auditQuerySchema.safeParse({ area: 'nowhere' }).success).toBe(false);
  });
});

describe('CSV export', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(12)).toBe('12');
  });

  it('defuses spreadsheet formulas (CSV injection)', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+91 98765')).toBe("'+91 98765");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });

  it('writes a header and CRLF rows', () => {
    expect(toCsv(['a', 'b'], [[1, 'x,y']])).toBe('a,b\r\n1,"x,y"\r\n');
  });
});
