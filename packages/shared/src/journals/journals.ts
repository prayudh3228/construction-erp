import { z } from 'zod';
import { isValidIsoDate, type IsoDate } from '../dates/dates.js';

const uuid = z.uuid();
const paise = z.string().regex(/^\d{1,15}$/);
const isoDate = z.string().refine(isValidIsoDate) as z.ZodType<IsoDate>;

export const JOURNAL_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'cancelled',
] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];
export const JOURNAL_ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;
export type JournalAccountType = (typeof JOURNAL_ACCOUNT_TYPES)[number];

export const journalLineSchema = z
  .object({
    accountId: uuid,
    memo: z.string().trim().max(300).optional(),
    projectId: uuid.optional(),
    costCodeId: uuid.optional(),
    debitPaise: paise,
    creditPaise: paise,
  })
  .refine((line) => BigInt(line.debitPaise) > 0n !== BigInt(line.creditPaise) > 0n, {
    message: 'Enter a debit or credit amount, but not both.',
  });

export const journalDraftSchema = z.object({
  date: isoDate,
  reference: z.string().trim().max(100).optional(),
  narration: z.string().trim().min(1).max(1000),
  lines: z.array(journalLineSchema).min(2).max(100),
});
export type JournalDraft = z.infer<typeof journalDraftSchema>;

export const createJournalSchema = journalDraftSchema.refine(
  (v) => {
    const debit = v.lines.reduce((n, line) => n + BigInt(line.debitPaise), 0n);
    const credit = v.lines.reduce((n, line) => n + BigInt(line.creditPaise), 0n);
    return debit > 0n && debit === credit;
  },
  { path: ['lines'], message: 'Journal debits and credits must be equal and greater than zero.' },
);
export type CreateJournal = z.infer<typeof createJournalSchema>;

export const updateJournalSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: createJournalSchema,
});
export const journalActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().min(1).max(500),
});
export const journalExpectedUpdatedAtSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
});
export const journalListSchema = z
  .object({
    projectId: uuid.optional(),
    status: z.enum(JOURNAL_STATUSES).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: 'End date must follow start date.',
  });

export const updateJournalAccountsSchema = z
  .object({
    accounts: z
      .array(
        z.object({
          id: uuid.optional(),
          code: z.string().trim().min(1).max(30),
          name: z.string().trim().min(1).max(120),
          type: z.enum(JOURNAL_ACCOUNT_TYPES),
          active: z.boolean(),
        }),
      )
      .min(1)
      .max(500),
  })
  .refine(
    (v) =>
      new Set(v.accounts.map((a) => a.code.toLocaleLowerCase('en-IN'))).size === v.accounts.length,
    {
      path: ['accounts'],
      message: 'Account codes must be unique.',
    },
  );
export type UpdateJournalAccounts = z.infer<typeof updateJournalAccountsSchema>;

export interface JournalAccountView {
  id: string;
  code: string;
  name: string;
  type: JournalAccountType;
  active: boolean;
}
export interface JournalView {
  id: string;
  number: string | null;
  date: IsoDate;
  reference: string | null;
  narration: string;
  totalPaise: string;
  status: JournalStatus;
  updatedAt: string;
  lines: (JournalDraft['lines'][number] & {
    id: string;
    accountCode: string;
    accountName: string;
    projectCode: string | null;
    costCode: string | null;
  })[];
}
export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: JournalAccountType;
  debitPaise: string;
  creditPaise: string;
}
