# Architecture

## Overview

A TypeScript monorepo (pnpm workspaces + Turborepo) with three apps and two packages.

```
            ┌──────────────┐        ┌───────────────┐
 office ──▶ │  apps/web    │──/api─▶│   apps/api    │──▶ PostgreSQL 16
            │ React + Vite │        │ NestJS+Prisma │
            └──────────────┘        └───────────────┘
 site   ──▶ ┌──────────────┐               ▲
            │ apps/mobile  │── sync queue ─┘   (Phase 28)
            │ Expo, SQLite │
            └──────────────┘
      all three import packages/shared (types, Zod schemas, calculations)
```

## Decisions

| Area            | Choice                                                                                                                                    | Why                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package manager | pnpm 10 workspaces, Turborepo                                                                                                             | Fast, strict dependency isolation, cached task graph                                                                                                                  |
| Language        | TypeScript 6.0 (strict)                                                                                                                   | TS 7 is out, but typescript-eslint supports up to 6.0, and Expo SDK 58 ships with 6.0                                                                                 |
| API             | NestJS 12, CommonJS build                                                                                                                 | Module system and DI suit a large, rule-heavy API. CommonJS keeps Nest decorators and Prisma simple; it loads the ESM shared package through Node 22's `require(esm)` |
| ORM             | Prisma 7 with `@prisma/adapter-pg`                                                                                                        | Typed queries and migrations. The generated client lives in `apps/api/src/generated` (git-ignored)                                                                    |
| Validation      | Zod 4 in `packages/shared`                                                                                                                | One schema for API and clients (e.g. `healthResponseSchema`)                                                                                                          |
| API docs        | `@nestjs/swagger`, served at `/api/docs` outside production                                                                               | OpenAPI spec as the brief requires. `pnpm --filter @erp/api openapi` writes `openapi.json`                                                                            |
| Web             | React 19, Vite 8, Tailwind 4, TanStack Query, TanStack Router (code-based routes), TanStack Table v8, Radix UI (`radix-ui`), cmdk, sonner | shadcn/ui-style components written by hand on our tokens (A21)                                                                                                        |
| Mobile          | Expo SDK 58 (React Native 0.88), Expo Router (`src/app`, tabs from `expo-router/js-tabs`), NetInfo, jest-expo + Testing Library v14       | expo-sqlite and the sync queue arrive in Phase 28                                                                                                                     |
| Tests           | Vitest everywhere (SWC plugin in the API for decorator metadata), Supertest for API integration against real Postgres, Playwright for E2E |                                                                                                                                                                       |
| Local run       | Docker Compose: `db`, `api` (migrate, seed, start), `web` (nginx serving the build and proxying `/api`)                                   | One command                                                                                                                                                           |

## API conventions

- Every route is under `/api`. Health: `GET /api/health` (always 200, reports database state) and `GET /api/health/ready` (503 until the database answers).
- Environment variables are validated with Zod at startup (`apps/api/src/config/env.ts`); the API refuses to boot on bad config.
- `configureApp()` in `app.setup.ts` is shared by `main.ts`, the OpenAPI script and the tests, so they never drift.
- Security headers via helmet; CORS limited to `CORS_ORIGIN` (comma-separated).
- **Money on the wire is integer paise as a string** (`"123456"` = ₹1,234.56), because JSON has no bigint.

## Shared calculation library (`packages/shared`)

- `money/`: the `Paise` type, parsing (`rupees('1234.56')`), arithmetic, `multiply`/`percentage` with explicit rounding, `roundTo` (nearest rupee or ₹10), `allocate` (split without losing a paisa), and `formatINR` with lakh/crore grouping.
- `money/rounding.ts`: `divRound` with HALF_UP (default), HALF_EVEN, DOWN, UP, FLOOR and CEIL. Rounding happens once, at the end of a calculation.
- `dates/`: ISO calendar dates (`YYYY-MM-DD`), display as DD-MM-YYYY, instants converted in India time (Asia/Kolkata), and `financialYearOf()` for April to March years.

## Design system (Phase 1)

- **Tokens** (`packages/shared/src/theme/tokens.ts`) are the one place for colours, type scale, spacing, radii, shadows, motion and layout sizes. Components use semantic names (`bg-surface`, `text-muted-foreground`, `bg-primary`), never raw colours.
- **Web:** `pnpm --filter @erp/web theme` writes `apps/web/src/styles/theme.generated.css` (CSS variables + Tailwind 4 `@theme inline`). A unit test fails if the file and the tokens differ, and another fails if `index.css` contains a hex colour. **Mobile** reads the same tokens directly (Phase 1b).
- **Contrast:** a unit test checks every text/background pair in both themes against WCAG AA (4.5:1 text, 3:1 for focus rings, field borders and icons). Playwright runs axe in a real browser, including contrast.
- **Branding** comes only through `useBranding()`: the public `GET /api/branding` (Company settings), falling back to the placeholders from `@erp/shared`.
- **Components** live in `apps/web/src/components/ui` (Button, Input, NativeSelect, Label, FormField, Card, Badge, Checkbox, Dialog/Sheet, DropdownMenu, Popover, Command, Tooltip, Toaster, Skeleton), plus `states.tsx` (Empty/Error/Loading), `page-header.tsx`, `format.tsx` (`<Money>`, `<IndianDate>`) and `data-table/` (search, filters, sorting, pagination, column chooser, all states). A living reference is at `/design-system` in demo mode.

## Web shell (Phase 1)

- Routes (`apps/web/src/app/router.tsx`): `/login`, `/status` (public), and behind the sign-in guard `/` (redirects to the first visible department), `/$departmentId`, `/design-system` (demo only). The login `redirect` parameter only accepts same-site paths (`safeRedirectPath`).
- The **department registry** (`packages/shared/src/navigation/departments.ts`) drives the sidebar and will drive department permissions. `visibleDepartments(access)` decides what the UI shows; the API enforces access from Phase 3.
- The **project switcher** value is in the URL (`?project=`), parsed by `parseProjectScope`, so it survives reloads, can be shared, and carries across departments. Ctrl/⌘+K opens it.
- Projects come through the `ProjectsSource` interface (`apps/web/src/data/projects.ts`): demo fixtures now, the API in Phase 5.
- Every department page follows one template: All-projects summary + table, one project's view, or the Company-wide section, each with loading, empty and error states.

## Mobile shell (Phase 1b)

- **Routes** (`apps/mobile/src/app`): `login`, and the signed-in `(tabs)` group with Today, Capture, Sync and More. The tabs layout redirects signed-out users to `login`; the login screen redirects signed-in users to Today.
- **Every screen** uses `<Screen>`: title, the **sync status pill** (tap to open Sync) and the **offline banner** whenever NetInfo reports no connection (Wi-Fi without internet counts as offline).
- **Sync status** text comes from one function, `describeSync(status, connectivity)` (`src/state/sync.ts`). The status itself is a placeholder until the Phase 28 offline queue drives it.
- **Theme** (`src/theme.ts`) reads the shared tokens directly: the same colours as the web, 48dp minimum touch targets (56dp for a screen's main action), larger body text.
- **Projects** come through a `ProjectsSource` interface like the web (`src/data/projects.ts`), with demo data from `@erp/shared/demo`.
- **Tests:** `renderRouter` from `expo-router/testing-library` renders the real screens in Jest; NetInfo is replaced by a controllable mock (`src/test/netinfo-mock.ts`).

## Phone sign-in (Phase 2d)

- **Client:** `apps/mobile/src/lib/api.ts` (`apiFetch`: `x-erp-client: mobile`, Bearer token, timeout, shared-schema parsing, `ApiError` vs `NetworkError`) and `src/data/auth.ts` (`AuthClient`; tests swap in `createFakeAuth()` with `setAuthClient`).
- **Session state** (`src/state/session.ts`): the token lives in memory and in secure storage (`src/lib/secure-storage.ts`, expo-secure-store, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`) next to the last `/auth/me` profile. `restoreSession()` runs once at launch: alive → signed in; 401 → wiped with a notice; unreachable → opened from the profile as `unverified`, rechecked by the tabs layout when NetInfo says online (A55).
- **Steps:** `pendingStep()` orders two-factor code, then temporary-password change, then two-factor setup (web only, A54). The tabs layout and login redirect to the due step; `StepGuard` keeps each step screen to its own step. Every step answer carries a new token, which replaces the old one; a 401 during a step signs the phone out with a notice.
- **Sign-out** clears the stores and secure storage first, then tells the server (best effort).

## Authentication (Phase 2a)

- **Global guard:** every API route needs a valid session unless marked `@Public()` (health, sign-in). The guard runs `AuthService.authenticate` on every request: unknown or revoked token, idle or absolute timeout, or a deactivated user all answer 401, so access ends at once. Users with `must_change_password` can only call `me`, `logout` and `change-password` (403 `PASSWORD_CHANGE_REQUIRED` elsewhere).
- **Endpoints** (`/api/auth`): `POST login`, `POST demo-login` (demo only), `POST logout`, `GET me` (user + when the session ends), `GET sessions` (your devices), `POST change-password` (signs out your other devices).
- **Transport:** web gets an httpOnly, SameSite=Lax cookie scoped to `/api`; phones get the token in the login answer and send `Authorization: Bearer`. Every write needs the `x-erp-client` header (CSRF defence, `client-header.middleware.ts`).
- **Errors** share one body, `{ statusCode, code, message, details? }` (`apiError()`), with codes in `AUTH_ERROR_CODES`.
- **Lockout without races:** each sign-in attempt is reserved in one atomic `UPDATE ... RETURNING` before the password is checked, so a burst of parallel guesses gets at most `AUTH_MAX_FAILED_LOGINS` checks. Wrong current passwords on change-password count too, and reaching the limit ends every session.
- **Throttling:** `AttemptLimiter` refuses (429) a network address after too many failures; `HashGate` caps concurrent scrypt work (503 when flooded).
- **Password change** ends every session, including the one that made the change, and opens a new one (new cookie/token). Sessions created before `password_changed_at` are refused.
- **Time** comes from an injectable `CLOCK`, so tests fast-forward through timeouts and lockouts.
- **Web:** the session is `GET /api/auth/me` cached by TanStack Query (`src/app/auth.ts`); router guards read it. Any 401 from any request returns to sign-in (`query-client.ts`). `SessionTimeoutWarning` warns two minutes before the end and confirms with the server before signing out (a wrong PC clock never signs anyone out).

## Two-factor sign-in (Phase 2b)

- After the right password, `AuthService.stageAfterPassword` decides the session stage: `MFA_VERIFY` (two-factor on), `MFA_SETUP` (role requires it, not set up) or `FULL`. Half-signed-in sessions last 10 minutes and the guard lets them reach only routes marked `@AllowDuringMfa()` (`me`, `logout`, `mfa/setup`, `mfa/enable`, `mfa/verify`); everything else answers 403 `MFA_REQUIRED`.
- `MfaService` (`apps/api/src/auth/mfa.service.ts`): setup (secret stored encrypted on the requesting session, `sessions.totp_pending_secret`; the same session gets the same secret, any other session a new one), enable (code, then 10 recovery codes, every session ends, a new full one opens), verify (app code or recovery code, then a new full session), new recovery codes and switching off (both need the password and an app code; required roles cannot switch off). Enabling from an ordinary signed-in session also needs the password.
- Lockout with two-factor: a right password with a code still due does not reset the counter; when tries run out without a running lock, the lock starts then (never a stuck account). Required roles without two-factor are treated as `MFA_SETUP` on every request (except `sessions.via_demo`).
- `SecretBox` derives separate encryption and HMAC keys from AUTH_ENCRYPTION_KEY (HKDF) and accepts only full 16-byte GCM tags. `/api/auth/*` answers carry `Cache-Control: no-store`.
- Codes: `totp.ts` (RFC 6238, tested against the RFC vectors); `secret-box.ts` (AES-256-GCM for secrets, HMAC for recovery codes). A matched code's step is claimed atomically (`totp_last_step`), so a code passes once even when sent twice at the same moment. Every code check reserves an attempt on the password lockout counter.
- Web: `pendingStep(me)` sends a browser to `/two-factor`, `/change-password` or `/two-factor/setup` (in that order) before the app opens. The setup page draws the QR code locally (`qrcode`, SVG); recovery codes must be confirmed as saved. `/account/security` shows status, makes new recovery codes and switches two-factor off where allowed.

## User administration (Phase 2c)

- `/api/admin/users` (`apps/api/src/users`): list, create, edit, deactivate, reactivate, reset password, reset two-factor, unlock. Since Phase 3 each route needs a `users` permission (`@RequirePermission`); the global `AuthGuard` runs first, so half-signed-in, must-change-password and deactivated users never reach it.
- Guard rails: no actions on yourself that could lock you out; the last active Admin is protected inside the changing transaction (`SELECT ... FOR UPDATE` on active Admin rows); access-granting actions call `AuthService.confirmPassword` (shared lockout counter; a right password gives back only its own try). Deactivation and resets end the person's sessions in the same transaction as the change.
- Every API answer carries `Cache-Control: no-store` (temporary passwords, secrets, business data).
- Web: `/admin/users` (`UsersAdminPage`), reached from the Admin department page; `UsersClient` in `src/data/users.ts` (tests use `FakeUsers`).

## Roles and permissions (Phase 3)

- **Model** (`packages/shared/src/access`): a module registry (`modules.ts`: 32 modules, each with a department, the actions it offers, and `master` / `sensitive` flags), the six actions, `Grants` (module -> actions) with helpers (`hasGrant`, `departmentsForGrants`, `roleRuleProblems` guard rails), and the built-in roles with their default matrix (`default-roles.ts`). `docs/PERMISSIONS.md` is generated from it (`pnpm --filter @erp/shared permissions:doc`); a test fails when it is out of date.
- **Storage:** `roles` + `role_permissions` (one role per user, `users.role_key` is a foreign key). The migration inserts the built-in roles; an Admin edits roles on the Roles screen afterwards.
- **Enforcement:** `AuthGuard` loads the session, user, role and permissions in one query on every request (no cache, so changes apply on the next request) and puts the role on `req.auth.role`. The global `PermissionGuard` (`apps/api/src/auth/permissions.ts`) then requires the route's `@RequirePermission(module, action)`. Routes about the user themselves carry `@NoPermissionRequired()`; a route with neither is refused (fail closed) and a test lists every route to prove none exists. No permission answers 403 `FORBIDDEN`.
- **Projects:** `ProjectAccessService` (`apps/api/src/access`) gives `projectWhere(auth)` / `recordWhere(auth)` Prisma filters for later phases and `assertVisible(auth, id)` for single records. A project outside someone's assignment answers 404 `PROJECT_NOT_FOUND`, exactly like a project that does not exist. Company-wide records (no project) are visible to anyone with view on the module.
- **API:** `GET /api/access/projects` (my projects, for the switcher and the phone's site picker), `/api/admin/roles` (list, get, create, edit, delete), `GET/PUT /api/admin/users/:id/projects`, `GET /api/admin/users/role-options`. `GET /api/auth/me` (and every sign-in answer) carries `user.roleName` and `user.access` (permissions, allProjects, departments).
- **Clients:** web and phone build the sidebar / More list from `user.access.departments`, and the web `Session.can(module, action)` hides buttons. Only presentation: the API decides.
- **Tests:** `apps/api/test/permissions-matrix.int.test.ts` (every built-in role x every module x every action through probe routes guarded exactly like real ones; every real route called by every role; a hand-written table of what each real route needs; the database matches the default matrix) and `access.int.test.ts` (project assignment, roles admin, changes applying at once).

## Audit log and settings (Phase 4)

- **Audit log** (`apps/api/src/audit`): `AuditService.record(entry, tx?)` writes one `audit_events` row. Pass the transaction client so the record commits or rolls back with the change. The actor defaults to the signed-in user of the current request: `requestContextMiddleware` (`apps/api/src/common/request-context.ts`, AsyncLocalStorage) holds the network address and device, and `AuthGuard` adds the session. Values whose keys look secret (password, token, hash, secret, recovery code) are replaced before writing. Event keys and labels live in `packages/shared/src/audit/audit.ts`; add new ones there. `diffFields(before, after, fields)` builds the "changes" list.
- **Audit API:** `GET /api/admin/audit` (filters, newest first, `before` cursor = `seq`), `GET /api/admin/audit/:id`, `GET /api/admin/audit/export` (CSV with BOM for Excel, formula cells defused by `toCsv` in `packages/shared/src/csv.ts`, at most 50,000 rows, the export itself recorded). Permission `audit_log` view/export (Admin and Director by default).
- **Company settings** (`apps/api/src/settings`, permission `settings`): `GET/PUT /api/admin/settings/company`, `/branding`, `/security`; public `GET /api/branding` and `/api/branding/logo` for the sign-in page. Session timeouts are read through `SessionPolicy` (`apps/api/src/auth/session-policy.ts`): saved values over environment defaults, cached for 30 seconds.
- **Numbering:** `NumberingService.next(tx, documentType, { date, projectId })` inside the document's transaction returns the next number (gap-free, per financial year and/or project, never repeated). Patterns and rules in `packages/shared/src/settings/numbering.ts`; `GET /api/admin/numbering`, `PATCH /api/admin/numbering/:key`.
- **Approval limits:** the engine is pure (`packages/shared/src/settings/approvals.ts`: `approvalRoute`, `approvalState`, `approvalRefusal`, `versionOn`). Later phases call `ApprovalRulesService.assertMayApprove(actor, subject, amount, documentDate, { makerUserId, approvals })` before recording an approval (403 `APPROVAL_REFUSED`), and `state(...)` to show what is pending. Admin API: `GET/POST /api/admin/approval-rules`, `PATCH/DELETE /api/admin/approval-rules/:id`, `POST /api/admin/approval-rules/check`.
- **Web:** `/admin/settings` (tabs: company profile, branding, numbering, approval limits, sign-in) and `/admin/audit`, linked from the Admin department page.

## Party master (Phase 6)

- **Shared** (`packages/shared/src/parties`): request and answer schemas, the rules between fields (`partyProblems`, `withGstinDefaults`, `panConstitutionWarning`), similar-name keys (`partyMatchKey`, `phoneKey`), group tree (`describePartyGroups`), and the import layout (`PARTY_IMPORT_COLUMNS`, `partyImportRowsFromSheet`, cell parsers). Duplicate reasons: hard (same Tally name, same GSTIN on a live party) and soft (PAN, similar name, phone, email, bank number).
- **API** (`apps/api/src/parties`): `/api/parties` (list, get, create, edit with `expectedUpdatedAt`, switch off/on, delete, `POST :id/merge`, `POST check`, `POST import` with `dryRun`, CSV `export`), `/api/parties/:id/bank-accounts` (module `vendor_bank_details`: list masked, add, edit, `POST :accountId/reveal` audited), `/api/party-groups`, `GET /api/tds-categories`, and `GET /api/projects/client-options` (projects edit). Duplicate lookups live in `party-records.ts` (`findDuplicates`). Bank numbers go through `SecretBox(key, 'bank')`. The import route accepts up to 2 MB (`app.setup.ts`); other routes 400 kb.
- **Later phases:** reference `parties` with RESTRICT, add their tables to the repoint step in `PartiesService.merge`, and pick parties only where `active` and not merged (`PartiesService.options`).

## Intake, documents and BOQ (Phase 7)

- **Shared** (`packages/shared/src/documents`): `intake.ts` (statuses open/approved/declined/converted, decisions and their moves, schemas), `documents.ts` (default folders, allowed file types with magic bytes, `fileProblem`, folder tree helpers, settings), `boq.ts` (import columns and aliases, `boqRowsFromSheet`, `checkBoqRows`, `boqLineAmount` = quantity × rate in paise, half up). Demo data in `@erp/shared/demo`.
- **API** (`apps/api/src/documents`): `/api/intakes` (CRUD, `POST :id/decision` needs documents approve, `POST :id/convert` needs projects create and calls `ProjectsService.createWithin` in the same transaction, CSV export), `/api/document-folders`, `/api/documents` (list, upload, `POST :id/versions`, rename/move, soft delete and restore, download), `/api/boqs` (import with `dryRun`, get with `?rates=true`, line edits, revise, approve, delete draft, CSV export) and `/api/admin/settings/documents`. Rates need `tender_pricing` grants; showing or exporting them is audited.
- **Uploads:** the browser sends the file itself as `application/octet-stream` with the name and target in query parameters. No body parser reads it: `readUpload` (`documents/upload-body.ts`) reads it in the controller, after sign-in and permission checks and after the target is found visible, up to the size limit. Files go through the `DocumentStorage` interface (`LocalDiskStorage` under `DOCUMENT_STORAGE_DIR`, a named volume in Compose; `MemoryStorage` in tests) with server-made keys; the bytes are stored before the database row and removed again if the save fails. Downloads are served as attachments with an allow-listed content type and a sandbox CSP.
- **Locks:** BOQ changes lock the project row, then the BOQ row. Moving a file share-locks the project (folders are deleted under its lock). Changes to an intake paper share-lock the intake before the file, the same order as conversion.
- **Later phases:** new projects get default folders through `createDefaultFolders(tx, projectId)` (also called by `createWithin`). Estimates and budgets (Phase 8) read the approved BOQ (`status = APPROVED`, at most one per project).

## Estimates and budget (Phase 8)

- **Shared** (`packages/shared/src/estimates`): `estimates.ts` (statuses, `estimateLineAmount` = quantity × rate half up, `estimateTotal`, `estimateSubmitProblems`, request and answer schemas), `budget.ts` (`amountsByCostCode`, `budgetTree` rolls amounts up the cost-code tree and compares two baselines).
- **API** (`apps/api/src/estimates`): `/api/estimates` (list, create blank/from the approved BOQ/copy, get with lines, totals by cost code, submit problems and approval state with `mayApprove`/`mayReturn`, title and note, add/change/remove lines, submit, withdraw, approve, return, delete draft, CSV export) and `/api/budgets` (baseline by cost code with `?compareTo=`, `summary` for all visible projects, CSV export). All under the `estimates` module; approval goes through `ApprovalRulesService` (subject `estimate`) and must find the policy version stored at submission.
- **Locks:** estimate changes lock the project row, then the estimate row, both `FOR NO KEY UPDATE` (so cost-code inserts, which key-share the project, do not deadlock with them); line and submit checks take the shared cost-code advisory lock after. `updatedAt` always moves forward on each change, so a stale `expectedUpdatedAt` is caught even within one millisecond.
- **Later phases:** `BudgetService.baselineByCostCode(projectId, tx?)` gives the current baseline per cost code (indent budget check in Phase 10, consumption vs budget in Phase 14).

## Indents (Phase 10)

- **Shared** (`packages/shared/src/purchase`): `indentLineAmount`, `indentAmountsByCode`, `indentBudgetCheck` (budget less other live indents less this one, per cost code), `indentRouteAmount` (over budget under the "top approver" rule: an amount above every limit, so the route ends at the last level), `indentSubmitProblems`, purchase settings, request and answer schemas.
- **API** (`apps/api/src/purchase`): `/api/indents` (list across visible projects with `projectId`/`status`, CSV export one row per line, create with lines, edit draft and lines, submit, withdraw, approve, return, reject, cancel, delete) `/api/admin/settings/purchase` and `GET /api/materials` (the material list, read-only, indents view; the line dialog suggests names from it and fills the unit). Draft routes need indents create and the service checks the person raised it or holds edit; cancel needs view and the service checks edit or approve for approved indents. The budget comes from `BudgetService.baselineByCostCode`; every change locks the project row, then the indent row (`FOR NO KEY UPDATE`), so two budget checks of one project never run side by side.
- **Later phases:** `IndentsService` is exported (`PurchaseModule`); RFQs (11) pick approved indent lines, and purchase orders (12) should take over the committed amount in the budget check.

## RFQs and quotes (Phase 11)

- **Shared** (`packages/shared/src/purchase/rfqs.ts`): `quoteCosts` (gross, discount, net, charges split by net with `allocate`, GST, landed, invoice; all paise), `compareQuotes` (rank per line among valid quotes, ties share lowest; whole-RFQ rank for complete quotes), `awardProblems`, `lowestChoices`, `rfqSendProblems`, `rfqGstCounts`, schemas and view types.
- **API** (`apps/api/src/purchase/rfqs.*`): `/api/rfqs` (list, export, available lines, vendor options, create, edit, lines, vendors, send, quotations, award, revoke-award, cancel, delete, comparison export). Every change locks the project row then the RFQ row (`FOR NO KEY UPDATE`) and checks `expectedUpdatedAt`. The comparison is worked out on read (today, or the award day with the stored GST rule once awarded). Database triggers repeat the state rules.
- **Web:** `/rfqs` (list, New RFQ from approved indent lines), `/rfqs/$rfqId` (lines, vendors and quotes, comparative statement, award), Admin > Settings > Purchase (GST rule, minimum quotes), RFQs card on the Purchase page.
- **Later phases:** `RfqsService` is exported (`PurchaseModule`). Purchase orders (12) read `rfq_awards` and must refuse revoking an award a PO uses.

## Purchase orders (Phase 12)

- **Shared** (`packages/shared/src/purchase/purchase-orders.ts`): `poLineMoney` and `poTotals` (discount, CGST/SGST or IGST per line, half up, paise), `poSupplyType`, `gstRatesOn` (dated GST lists), `poDeliveryState` (on time, due soon, overdue), `poSubmitProblems`, quantity helpers (`openQuantity`, `quantityExceeds`), schemas and view types, `poLabel`.
- **API** (`apps/api/src/purchase/purchase-orders.*`, `gst-rates.service.ts`, `commitments.ts`): `/api/purchase-orders` (list with overdue filter, export, orderable indents, create, edit, lines, from-indent, orderable-awards and from-awards, submit, withdraw, approve, return, reject, issue, acknowledge, reschedule, revise, close, cancel, delete) and `/api/admin/settings/gst-rates`. Changes lock the project row then the PO row (`FOR NO KEY UPDATE`) and check `expectedUpdatedAt`; line money and totals are worked out again with every change (`recompute`). `commitments.ts` holds the one commitment rule (A145) used by the indent and PO budget checks.
- **Web:** `/purchase-orders` (list, filters, New purchase order), `/purchase-orders/$poId` (lines, add from indent or RFQ award, budget check, approval, send/accept/reschedule, revisions, history), `/purchase-orders/$poId/print` (standalone printable page), Admin > Settings > Purchase (PO rule, due-soon days, standard terms, GST rate lists), Purchase orders card, "Ordered" column on indents.
- **Later phases:** `PurchaseOrdersService` is exported. Stores (13) receives against PO lines and should move a PO's commitment from ordered to received; until then closed POs commit their full amount. Party merges set `erp.party_merge` to move POs.

## Hired items (Phase 15)

- **Shared** (`packages/shared/src/hire/hire.ts`): hire agreement and log schemas, lifecycle types, integer-paise estimated amount helper, and API views.
- **API** (`apps/api/src/hire`): `/api/hire-agreements` supports project-scoped list/detail, vendor options, draft, submit, multi-step approval, return, delivery, usage logs, equipment return and close. `HireSettingsService` exposes editable terms at `/api/admin/settings/hire`; permissions and project visibility are enforced on the server. Hire approval uses `ApprovalRulesService` and numbering uses `NumberingService`.
- **Web:** `/hire-agreements` and the Stores Department card; Admin > Settings > Purchase contains hire default terms, while the approval limits and numbering series use existing Admin settings.
- Hire tracking does not post an accounting bill. Accounts phase 16 will record the invoice, GST and payment against the supplier.

## Vendor bills and payments (Phase 16)

- **Shared** (`packages/shared/src/accounts/bills-payments.ts`): request validation and view types for vendor bills and payment allocations, using integer paise strings and decimal quantities.
- **API** (`apps/api/src/accounts`): `/api/vendor-bills` and `/api/payments` list, create, edit drafts, submit, approve or return, and record a payment as paid. `/api/vendor-bills/match-options` exposes only projects visible to the caller plus posted receipt quantities not yet billed. API checks are backed by transactions and database guards; receipt lines are row-locked at bill submission and bills are row-locked when payment vouchers reserve or pay balances.
- Vendor GST is checked against the Admin-managed dated rate list for non-PO bills. PO-backed bills use the issued PO's rate, discount, GST rate and supply type. Each amount uses the shared paise helpers.
- **Web:** `/bills-payments` on Finance shows bill registration, approvals, partial/multi-bill payment allocations and the payment release record. Approval limits and number series use existing Admin settings.
- This phase records bills and payment allocations; it does not send money, post journals, or reconcile bank statements. Phase 19 adds demo TDS withholding and deposit records; statutory TDS/GST form generation remains outside this workflow.
- Phase 19 provides `/api/admin/settings/tds` for dated, Admin-editable rules, records withholding when a payment is marked paid, and exposes `/api/tds/register` and `/api/tds/deposits` to Finance users with tax access.
- Phase 20 provides `/api/gst/credit-register` and Finance review updates. Approved vendor bills receive immutable GST split and GSTIN snapshots. Eligible credit requires the reviewer-entered supplier-statement tax in paise to match the bill total. `/gst` is a working paper only; no portal filing or statutory determination is made.

## Journals (Phase 17)

- **Shared** (`packages/shared/src/journals`): balanced line validation (paise strings plus `bigint`), account types, statuses, list and Admin chart schemas, and API view types.
- **API** (`apps/api/src/journals`): `/api/journals` create, edit draft, submit, approve or return; `/api/journals/trial-balance`; `/api/admin/settings/journals/accounts`. It uses dated approval rules and journal numbering, writes audit events in the transaction and checks project assignment for every project-coded line and report.
- **Database:** `journal_accounts`, manual voucher headers/lines and approval snapshots. Triggers enforce one-sided line amounts, lock lines after submission and preserve approval history. Approved journals are immutable.
- **Web:** Finance > Journals for voucher entry, approvals, day book and trial balance; Admin > Company settings > Accounts for the demo chart. Chart accounts remain editable by Admin.
- **Scope:** the reports aggregate approved manual journals. Accounts phases later connect source documents and Tally balances; verify the demo chart and approval limits with the company's CA before go-live.

## Invoice scans (Phase 18)

- **Shared** (`packages/shared/src/invoice-scan`): OCR language options, capture/review schemas, and scan/settings view types.
- **Web:** Finance > Invoice scan uploads the original image/PDF to a project document folder, renders scanned PDF pages locally with PDF.js, and recognizes text locally with Tesseract.js. It suggests invoice number, date and total, then presents the original file and extracted text beside editable review fields. A reviewed capture can create a non-PO vendor bill draft through the Phase 16 service. Admin > Company settings > Invoice scan controls the language used by the next browser OCR run.
- **API/database:** `/api/invoice-scans` and `/api/admin/settings/invoice-scan` enforce Bills and Settings permissions and project assignment. The original file is stored by the existing project document service; scan rows link to the exact document version and keep OCR/review history data. Bill creation uses the standard dated GST list, vendor checks and duplicate invoice guard.
- **Privacy/limits:** the browser may download pinned OCR code and language data from jsDelivr; invoice bytes are not sent to that CDN. OCR suggestions require human review. The scanned PDF rendering limit is 20 pages. This phase creates a non-PO bill draft only; PO matching, advanced line extraction and statutory validation remain in Accounts.

## GST and site funds (Phases 20–21)

- GST input-credit working papers snapshot approved bill GST amounts and GSTIN. Finance records the supplier statement match and amount; marking eligible requires an exact tax total match. This is a demo validation, not a statutory eligibility determination or portal filing.
- Site fund vouchers use the existing dated approval policy and numbering series. Issuance is manually recorded; settlement stores immutable expense detail and returned cash, with an API check that both reconcile to the advance. No bank transfer or automatic accounting posting is initiated.

## Tally integration (Phase 22)

- Admin-managed ledger mappings connect the Phase 17 chart to target Tally ledger names. Balanced paise snapshots are imported with unique source references and preserved immutably.
- Approved manual journals export as a demo Tally XML envelope and CSV. `tally_exported_journals.journal_id` is unique; export creation locks source journals and rechecks this unique set in the write transaction to prevent concurrent or later duplicate batches.
- Reconciliation starts from the prior imported snapshot and applies approved manual journal movements through the selected snapshot date, then compares ERP and imported Tally balances by ledger. This stage does not post source bills, payments or site fund settlements.

## Employees, attendance and leave (Phase 23)

- HR maintains the employee directory and editable demo leave types. Attendance is unique by employee/date; leave requests are audited and reject overlapping submitted/approved date ranges. Check leave attendance against an approved leave record.
- Access is enforced by the separate `employees`, `attendance` and `settings` permissions. Attendance employee options use the attendance permission rather than exposing the full employee directory endpoint.
- Leave days are inclusive calendar days. No payroll balance/accrual, holiday calendar or statutory leave computation is performed in this phase.

## Payroll (Phase 24)

- Payroll uses immutable effective dated policy and employee gross-pay versions. Monthly draft calculation prorates gross by calendar days; recorded absent days reduce a full day and half-day attendance reduces half a day. Other attendance/leave types are not currently used as deduction inputs. Deductions and employer contributions use basis-point rates and flat monthly paise settings, with integer truncation.
- API permission checks protect both sensitive payroll data and actions. A separate approver must approve a submitted run. Payment recording is a manual lifecycle action. Admin can add dated policy versions under Company settings; run slips preserve the selected policy snapshot.
- The seeded zero-rate policy is a demo placeholder. No payroll journal, statutory remittance, bank file, payslip PDF, tax regime calculation, thresholds, caps, or compliance filing is implemented.

## Labour contractors (Phase 25)

- Project-assigned users can record monthly trade-wise worker-days and per-day rates against an active creditor party. The API sums gross in bigint paise, accepts an explicit deduction total no greater than gross, and stores an immutable statement snapshot with maker/checker/payment lifecycle. A different user must approve submitted statements.
- Contractor summaries do not yet create supplier bills, TDS/GST, statutory contributions, accounting entries or payment transfers. They are not a substitute for named-worker muster and statutory registers.

## Employee exits (Phase 26)

- HR records a demo clearance checklist and integer-paise final settlement for an active employee. All checklist items are required before submission; a distinct approver is required. Completion deactivates the employee and any linked non-Admin sign-in user, revoking active sessions in the same transaction.
- Settlement is not calculated or paid by the system. Notice pay, leave encashment, gratuity, loans, tax and statutory dues must be determined outside this workflow and reviewed with Finance/CA.

## Site reports (Phase 27)

- A site report is unique per project and report date. API list and mutation paths enforce project assignment; submit and approval use row locks, optimistic timestamps and distinct maker/checker. The database prevents edits after submission.
- Measurements, delay and safety entries are descriptive snapshots. They do not change schedule baselines, certify a bill quantity, attach uploaded evidence or satisfy statutory safety registers.

## Mobile sync and attendance (Phase 28)

- Expo SQLite stores selected site, today's attendance cache and attendance actions before network send. Queue entries carry the authenticated user's ID, project, client UUID, action and original timestamp; ordered retries use a server idempotency row protected by a transaction advisory lock. Conflict/error responses leave the entry pending and visible in Sync status.
- The API resolves the user's linked active employee, checks project assignment, and creates/updates that employee's attendance row. A distinct check-in/check-out pair is allowed per employee, project and day. Offline data is not sent under a different signed-in account.

## Mobile site tools (Phase 29)

- Mobile captures are copied into app document storage and referenced by a local SQLite queue row before upload. The same ordered sync action sends attendance mutations and site photos; photo uploads use the authenticated raw document upload endpoint and the project's Admin-managed folder tree.
- Today site actions use existing APIs to save goods receipt, material issue and site fund drafts. Project scope and create permissions are checked server-side. Mobile drafts cannot post or approve these records.

## Sales (Phase 30)

- Sales API records are development-project scoped. Leads, units, bookings and collections use the `sales` permission; Admin sales option lists use `settings`. Booking and invoice numbers use the existing `NumberingService`; GST rates are selected from the dated Admin list.
- A confirmed booking reserves one unit. The one invoice per booking snapshots the buyer state and rate, then records integer-paise CGST/SGST or IGST totals. Collections lock the booking while checking the remaining balance; collections and invoices are database-protected from edits/deletes.

## Schedule and completion tracking (Phase 9)

- **Shared** (`packages/shared/src/schedule`): the rules, used by the API and by the web screens to check a form before sending: `taskState`, `taskDelayDays`, `scheduleCompletion` (forecast completion, delay, progress weighted by planned length), `taskAlerts` and `projectScheduleAlerts` (worked out for a given day), `applyProgress` (every progress rule in one place), `forecastAfterPlannedChange`, `rebaselinedDates`, settings, request and answer schemas. `daysBetween`/`addDays` joined the date helpers.
- **API** (`apps/api/src/schedule`): `/api/schedule` (project view with completion, baselines, tasks and alerts; `summary` for all visible projects; `alerts`; CSV export; `POST baseline-proposals` needs `schedule_baseline` create, `baseline-proposals/:id/approve` and `/reject` need schedule approve and refuse the proposer, `/withdraw` is for the proposer), `/api/schedule/tasks` (add, change, progress, move up/down, history, delete) and `/api/admin/settings/schedule`. All under the `schedule` module. Alerts are not stored: every read works them out for today in India (`Clock`), so tests move the `FakeClock`.
- **Locks:** task changes lock the project row, then the task row (`FOR NO KEY UPDATE`); approving a baseline proposal locks the project, then the proposal, then all its tasks in id order, and sets `erp.schedule_baseline = 'on'` for that transaction only, which is the one way the trigger lets planned dates of baselined tasks move.
- **Later phases:** `ScheduleService` is exported (Phase 27 site progress and Phase 33 dashboards can read the completion picture and alerts).
- **Closeout and final reports:** project closure is a separate maker/checker record; `ProjectsService.changeStatus` and a database trigger require its approval before completion. The default checklist is Admin-editable. `/api/reports/overview` aggregates live workflow counts only for projects visible to the caller.
- **Compliance:** `/api/compliance` uses project assignment filters and a quality/safety/legal grant check on each selected area. Supporting documents live in the existing project Documents module.

## Seeds

`apps/api/prisma/seed/seeds.ts` lists named seeds. The runner applies each one once, inside a transaction holding a Postgres advisory lock, and records it in `seed_runs`, so seeding is safe to repeat and safe when several API containers start together. Change demo data by adding a new seed, not by editing an applied one. The seed command refuses to run when `NODE_ENV=production` unless `ALLOW_DEMO_SEED=true`. Demo users (`0001-demo-users`) take their password from `DEMO_USER_PASSWORD`; `0002-demo-two-factor` turns on two-factor for demo.admin with `DEMO_TOTP_SECRET`. `0004-demo-projects` adds the six fake demo projects and assigns them to the demo users (`DEMO_PROJECT_ASSIGNMENTS`). `0005-demo-company-profile` adds an invented company profile without tax numbers. `0006-demo-project-master` adds project dates, blocks and a demo cost-code list; `0007-demo-parties` adds demo party groups, a dozen fake parties (two with demo bank accounts) and links the demo contract projects to their client parties. `0008-demo-documents` adds default folders for the demo projects, four demo intakes and an approved R0 BOQ for PRJ-001. `0009-demo-estimates` adds estimate V1 for PRJ-001 (approved: the budget baseline) and V2 waiting for the Director. `0011-demo-baseline-roles` adds demo.seniorplanner and demo.pm with their projects on databases seeded before them. `0010-demo-schedule` adds a baselined schedule for PRJ-001 (late tasks with reasons, handover forecast 10 days after the planned completion) and a short schedule without a baseline for PRJ-002 (data in `@erp/shared/demo` `DEMO_SCHEDULES`, also used by the web fake). `0012-demo-indents` adds PRJ-001 indents in every state (approved, waiting for Planning, over budget and waiting for the Director, returned, rejected, a draft), numbered and budget-checked like the API does (`DEMO_INDENTS`). `0013-demo-materials` adds a fake material list of 48 common site materials (`DEMO_MATERIALS`). `0014-demo-rfqs` adds an approved PRJ-001 indent (`DEMO_RFQ_INDENT`) and two RFQs on it (`DEMO_RFQS`): one awarded with one line not to the lowest (with its reason), one out for quotes with two of four quotes in. `0016-demo-purchase-orders` adds four PRJ-001 POs (`DEMO_PURCHASE_ORDERS`): one sent and overdue with the vendor's acceptance, one approved and not sent, one waiting for the Director and a draft, ordering against a demo indent (`DEMO_SLAB_INDENT`).

## Goods receipts and stock ledger (Phase 13)

The Stores module extends the Phase 12 purchase order flow. A receipt references an issued PO and one project stock location. Posting a receipt and adding its accepted quantities to the immutable stock ledger happen in one database transaction. Rejected quantities stay on the receipt and do not increase available stock. A draft issue reduces stock after a locked balance check. A transfer checks source balance under stable locks on both locations and posts equal and opposite movements in one transaction. Movements retain integer-paise weighted-average unit costs. The first ledger records bulk quantities; batch and serial tracking remain to be confirmed.
