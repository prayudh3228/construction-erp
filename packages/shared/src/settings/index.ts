export * from './company.js';
export * from './numbering.js';
export * from './approvals.js';
export * from './security.js';

export const SETTINGS_ERROR_CODES = {
  invalidLogo: 'SETTINGS_INVALID_LOGO',
  profileMissing: 'SETTINGS_PROFILE_MISSING',
} as const;
