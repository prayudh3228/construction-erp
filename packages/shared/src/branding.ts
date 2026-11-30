import { z } from 'zod';

/**
 * Branding config. The defaults are neutral PLACEHOLDERS: the real company name and logo will be
 * supplied later (OPEN_QUESTIONS Q2). Since Phase 4 they are stored in settings (Admin > Company
 * settings > Branding) and served by GET /api/branding. Do not invent a brand.
 * Colours stay in the single theme file (packages/shared/src/theme/tokens.ts, A71).
 */
export const brandingSchema = z.object({
  companyName: z.string().trim().min(1).max(120),
  productName: z.string().trim().min(1).max(60),
  /** URL or path to the logo (SVG, PNG, JPEG or WebP). Shown in a square box. */
  logoUrl: z.string().min(1),
});
export type Branding = z.infer<typeof brandingSchema>;

export const defaultBranding: Branding = {
  companyName: 'Your Company Name',
  productName: 'Construction ERP',
  logoUrl: '/placeholder-logo.svg',
};

/** Logo file types accepted, and the largest file. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
export type LogoType = (typeof LOGO_TYPES)[number];
export const LOGO_MAX_BYTES = 256 * 1024;

/**
 * PUT /api/admin/settings/branding. `logo`: a data URL (`data:image/png;base64,...`) to replace
 * the logo, null to go back to the placeholder, left out to keep the current one.
 */
export const updateBrandingRequestSchema = z.object({
  companyName: z.string().trim().min(1, 'Enter the company name.').max(120),
  productName: z.string().trim().min(1, 'Enter the product name.').max(60),
  logo: z
    .string()
    // base64 grows by a third; the decoded size is checked by the API.
    .max(Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 100, 'The logo file is larger than 256 KB.')
    .regex(
      /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/,
      'Choose a PNG, JPEG, WebP or SVG file.',
    )
    .nullable()
    .optional(),
});
export type UpdateBrandingRequest = z.infer<typeof updateBrandingRequestSchema>;

/** The admin view adds who changed it last. */
export interface BrandingSettings extends Branding {
  /** True while the placeholder logo is shown. */
  placeholderLogo: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

/**
 * Whether file bytes really are the declared image type (the data URL's label is not trusted).
 * SVG is text and can carry script: it is refused when it has scripts, event handlers, external
 * references or embedded HTML, and the API also serves logos with a script-blocking policy.
 */
export function logoProblem(type: LogoType, bytes: Uint8Array): string | null {
  if (bytes.length === 0) return 'The logo file is empty.';
  if (bytes.length > LOGO_MAX_BYTES) return 'The logo file is larger than 256 KB.';
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  switch (type) {
    case 'image/png':
      return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? null : notType('PNG');
    case 'image/jpeg':
      return starts([0xff, 0xd8, 0xff]) ? null : notType('JPEG');
    case 'image/webp':
      return starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)
        ? null
        : notType('WebP');
    case 'image/svg+xml': {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      if (!/<svg[\s>]/i.test(text)) return notType('SVG');
      if (
        /<script|<foreignobject|<animate|<set[\s>]|&#|[a-z]+:href\s*=\s*(?!["']?#)|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|<!entity|xlink:href\s*=\s*(?!["']?#)|\shref\s*=\s*(?!["']?#)|@import|url\(\s*["']?\s*(?:[a-z]+:|\/\/)/i.test(
          text,
        )
      ) {
        return 'This SVG contains scripts or links to other files. Export a plain SVG, or use PNG.';
      }
      return null;
    }
  }
}

function notType(name: string): string {
  return `This file is not a valid ${name} image.`;
}
