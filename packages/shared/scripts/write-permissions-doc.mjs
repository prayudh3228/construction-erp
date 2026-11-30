// Writes docs/PERMISSIONS.md from the built shared library, then formats it with Prettier.
// Run with: pnpm --filter @erp/shared permissions:doc
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderPermissionsMarkdown } from '../dist/access/permissions-doc.js';

const target = fileURLToPath(new URL('../../../docs/PERMISSIONS.md', import.meta.url));
writeFileSync(target, renderPermissionsMarkdown());
execFileSync('pnpm', ['exec', 'prettier', '--write', target], { stdio: 'inherit' });
