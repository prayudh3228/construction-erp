import { type Seed } from './seeds';

/**
 * A FAKE company profile so the settings screen has something to show. Invented name and
 * address; the tax registration numbers are left empty on purpose (no real-looking GSTIN or PAN
 * in demo data). Branding stays on the neutral placeholders until the company supplies its own.
 */
export function demoCompanySeed(): Seed {
  return {
    name: '0005-demo-company-profile',
    description: 'Demo company profile (fake name and address, no tax numbers).',
    async run(tx) {
      await tx.companyProfile.upsert({
        where: { id: 1 },
        update: {},
        create: {
          id: 1,
          legalName: 'Demo Construction Company Private Limited',
          tradeName: 'Demo Construction',
          addressLine1: 'Plot 0, Example Industrial Estate',
          addressLine2: 'Demo Road',
          city: 'Pune',
          stateCode: '27',
          pinCode: '411001',
          email: 'office@example.com',
          website: 'https://example.com',
          updatedByName: 'Demo data',
        },
      });
    },
  };
}
