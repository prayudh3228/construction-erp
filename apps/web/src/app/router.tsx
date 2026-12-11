import { visibleDepartments } from '@erp/shared';
import { type QueryClient } from '@tanstack/react-query';
import {
  type RouterHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router';
import { Suspense, lazy } from 'react';
import { LoadingState } from '@/components/states';
import { isDemoMode } from '@/lib/env';
import { DepartmentPage } from '@/pages/DepartmentPage';
import { AccountSecurityPage } from '@/pages/AccountSecurityPage';
import { ChangePasswordPage } from '@/pages/ChangePasswordPage';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RolesAdminPage } from '@/pages/RolesAdminPage';
import { UsersAdminPage } from '@/pages/UsersAdminPage';
import { StatusPage } from '@/pages/StatusPage';
import { TwoFactorSetupPage } from '@/pages/TwoFactorSetupPage';
import { TwoFactorVerifyPage } from '@/pages/TwoFactorVerifyPage';
import { RootErrorPage, RootLayout } from './RootLayout';
import { safeRedirectPath } from './redirect';
import { parseSearch, stringifySearch } from './search-params';
import { meQuery, pendingStep, toSession } from './auth';
import { AppShell } from './shell/AppShell';

// Demo-only page: loaded on demand so it is not in the main bundle.
const DesignSystemPage = lazy(() =>
  import('@/pages/DesignSystemPage').then((m) => ({ default: m.DesignSystemPage })),
);

// Admin screens with a lot of code: loaded on demand.
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const AuditLogPage = lazy(() =>
  import('@/pages/AuditLogPage').then((m) => ({ default: m.AuditLogPage })),
);

const ProjectMasterPage = lazy(() =>
  import('@/pages/ProjectMasterPage').then((m) => ({ default: m.ProjectMasterPage })),
);
const ProjectDetailPage = lazy(() =>
  import('@/pages/ProjectDetailPage').then((m) => ({ default: m.ProjectDetailPage })),
);
const CostCodesPage = lazy(() =>
  import('@/pages/CostCodesPage').then((m) => ({ default: m.CostCodesPage })),
);

const PartyMasterPage = lazy(() =>
  import('@/pages/PartyMasterPage').then((m) => ({ default: m.PartyMasterPage })),
);
const PartyDetailPage = lazy(() =>
  import('@/pages/PartyDetailPage').then((m) => ({ default: m.PartyDetailPage })),
);
const IntakesPage = lazy(() =>
  import('@/pages/IntakesPage').then((m) => ({ default: m.IntakesPage })),
);
const IntakeDetailPage = lazy(() =>
  import('@/pages/IntakeDetailPage').then((m) => ({ default: m.IntakeDetailPage })),
);

const BudgetsPage = lazy(() =>
  import('@/pages/BudgetsPage').then((m) => ({ default: m.BudgetsPage })),
);
const SchedulesPage = lazy(() =>
  import('@/pages/SchedulesPage').then((m) => ({ default: m.SchedulesPage })),
);

const IndentsPage = lazy(() =>
  import('@/pages/IndentsPage').then((m) => ({ default: m.IndentsPage })),
);
const IndentDetailPage = lazy(() =>
  import('@/pages/IndentDetailPage').then((m) => ({ default: m.IndentDetailPage })),
);
const RfqsPage = lazy(() => import('@/pages/RfqsPage').then((m) => ({ default: m.RfqsPage })));
const RfqDetailPage = lazy(() =>
  import('@/pages/RfqDetailPage').then((m) => ({ default: m.RfqDetailPage })),
);
const PurchaseOrdersPage = lazy(() =>
  import('@/pages/PurchaseOrdersPage').then((m) => ({ default: m.PurchaseOrdersPage })),
);
const PurchaseOrderDetailPage = lazy(() =>
  import('@/pages/PurchaseOrderDetailPage').then((m) => ({ default: m.PurchaseOrderDetailPage })),
);
const GoodsReceiptsPage = lazy(() =>
  import('@/pages/GoodsReceiptsPage').then((m) => ({ default: m.GoodsReceiptsPage })),
);
const StockMovementsPage = lazy(() =>
  import('@/pages/StockMovementsPage').then((m) => ({ default: m.StockMovementsPage })),
);
const HireAgreementsPage = lazy(() =>
  import('@/pages/HireAgreementsPage').then((m) => ({ default: m.HireAgreementsPage })),
);
const AccountsPage = lazy(() =>
  import('@/pages/AccountsPage').then((m) => ({ default: m.AccountsPage })),
);
const JournalsPage = lazy(() =>
  import('@/pages/JournalsPage').then((m) => ({ default: m.JournalsPage })),
);
const InvoiceScansPage = lazy(() =>
  import('@/pages/InvoiceScansPage').then((m) => ({ default: m.InvoiceScansPage })),
);
const TdsPage = lazy(() => import('@/pages/TdsPage').then((m) => ({ default: m.TdsPage })));
const GstPage = lazy(() => import('@/pages/GstPage').then((m) => ({ default: m.GstPage })));
const SiteFundsPage = lazy(() =>
  import('@/pages/SiteFundsPage').then((m) => ({ default: m.SiteFundsPage })),
);
const TallyPage = lazy(() => import('@/pages/TallyPage').then((m) => ({ default: m.TallyPage })));
const HrPage = lazy(() => import('@/pages/HrPage').then((m) => ({ default: m.HrPage })));
const PayrollPage = lazy(() =>
  import('@/pages/PayrollPage').then((m) => ({ default: m.PayrollPage })),
);
const LabourContractorsPage = lazy(() =>
  import('@/pages/LabourContractorsPage').then((m) => ({ default: m.LabourContractorsPage })),
);
const EmployeeExitsPage = lazy(() =>
  import('@/pages/EmployeeExitsPage').then((m) => ({ default: m.EmployeeExitsPage })),
);
const SitePage = lazy(() => import('@/pages/SitePage').then((m) => ({ default: m.SitePage })));
const SalesPage = lazy(() => import('@/pages/SalesPage').then((m) => ({ default: m.SalesPage })));
const CompliancePage = lazy(() =>
  import('@/pages/CompliancePage').then((m) => ({ default: m.CompliancePage })),
);
const ProjectClosurePage = lazy(() =>
  import('@/pages/ProjectClosurePage').then((m) => ({ default: m.ProjectClosurePage })),
);
const ReportsPage = lazy(() =>
  import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const PurchaseOrderPrintPage = lazy(() =>
  import('@/pages/PurchaseOrderPrintPage').then((m) => ({ default: m.PurchaseOrderPrintPage })),
);

export interface RouterContext {
  queryClient: QueryClient;
}

/** The project switcher's value travels in `?project=`; see parseProjectScope in @erp/shared. */
export interface AppSearch {
  project?: string;
}

function validateAppSearch(search: Record<string, unknown>): AppSearch {
  const p = search.project;
  // Query values arrive as raw strings (see search-params.ts).
  return typeof p === 'string' && p !== '' ? { project: p } : {};
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  // Shown when the session cannot be checked at all (API down, network lost).
  errorComponent: RootErrorPage,
});

export interface LoginSearch {
  redirect?: string;
  /** "expired" when the session ended by itself, "signed-out" after signing out. */
  reason?: 'expired' | 'signed-out';
}

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'login',
  validateSearch: (s: Record<string, unknown>): LoginSearch => ({
    ...(typeof s.redirect === 'string' ? { redirect: s.redirect } : {}),
    ...(s.reason === 'expired' || s.reason === 'signed-out' ? { reason: s.reason } : {}),
  }),
  beforeLoad: async ({ search, context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) return;
    const step = pendingStep(me);
    if (step) throw redirect({ to: step, search: { redirect: search.redirect } });
    throw redirect({ href: safeRedirectPath(search.redirect) });
  },
  component: LoginPage,
});

/** Where to go once the remaining sign-in steps are done. */
export interface StepSearch {
  redirect?: string;
}
const validateStepSearch = (s: Record<string, unknown>): StepSearch =>
  typeof s.redirect === 'string' ? { redirect: s.redirect } : {};

/** Second sign-in step: a code from the authenticator app, or a recovery code. */
const twoFactorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'two-factor',
  validateSearch: validateStepSearch,
  beforeLoad: async ({ context, search }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: '/login', search: { redirect: search.redirect } });
    if (me.session.stage !== 'mfa_verify') {
      throw redirect({ href: safeRedirectPath(search.redirect) });
    }
  },
  component: TwoFactorVerifyPage,
});

/**
 * Set up an authenticator app: required before anything else for Admin, Director and Finance;
 * optional for everyone else (opened from Account security).
 */
const twoFactorSetupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'two-factor/setup',
  validateSearch: validateStepSearch,
  beforeLoad: async ({ context, search }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: '/login', search: { redirect: search.redirect } });
    if (me.session.stage === 'mfa_verify') throw redirect({ to: '/two-factor', search });
    if (me.user.mustChangePassword) throw redirect({ to: '/change-password' });
    if (me.session.stage === 'full' && me.user.mfa.enabled) {
      throw redirect({ href: safeRedirectPath(search.redirect) });
    }
  },
  component: TwoFactorSetupPage,
});

/** Standalone (no shell): a user who must change their password can open nothing else. */
const changePasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'change-password',
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: '/login', search: { redirect: location.href } });
    // Entering a two-factor code comes before changing the password.
    if (me.session.stage === 'mfa_verify') throw redirect({ to: '/two-factor' });
  },
  component: ChangePasswordPage,
});

const statusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'status',
  component: StatusPage,
});

/** Everything behind sign-in. The server decides: the session comes from GET /api/auth/me. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  validateSearch: validateAppSearch,
  beforeLoad: async ({ location, context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: '/login', search: { redirect: location.href } });
    const step = pendingStep(me);
    if (step) throw redirect({ to: step, search: { redirect: location.href } });
  },
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: ({ search, context }) => {
    const me = context.queryClient.getQueryData(meQuery.queryKey);
    const first = me ? visibleDepartments(toSession(me).access)[0] : undefined;
    if (first) {
      throw redirect({ to: '/$departmentId', params: { departmentId: first.id }, search });
    }
  },
  component: DepartmentPage,
});

const designSystemRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'design-system',
  // Rendered (not thrown) so the not-found page stays inside the signed-in shell.
  component: () =>
    isDemoMode() ? (
      <Suspense fallback={<LoadingState label="Loading design system…" />}>
        <DesignSystemPage />
      </Suspense>
    ) : (
      <NotFoundPage />
    ),
});

const accountSecurityRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'account/security',
  component: AccountSecurityPage,
});

const usersAdminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'admin/users',
  component: UsersAdminPage,
});

const rolesAdminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'admin/roles',
  component: RolesAdminPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'admin/settings',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading company settings…" />}>
      <SettingsPage />
    </Suspense>
  ),
});

const auditLogRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'admin/audit',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading audit log…" />}>
      <AuditLogPage />
    </Suspense>
  ),
});

const projectMasterRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'projects',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading project master…" />}>
      <ProjectMasterPage />
    </Suspense>
  ),
});

const projectDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'projects/$projectId',
  // `?tab=` picks the open tab (for example `budget`); the page ignores names it does not know.
  validateSearch: (s: Record<string, unknown>): { tab?: string } =>
    typeof s.tab === 'string' && s.tab !== '' ? { tab: s.tab } : {},
  component: () => (
    <Suspense fallback={<LoadingState label="Loading project…" />}>
      <ProjectDetailPage />
    </Suspense>
  ),
});

const costCodesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'cost-codes',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading cost codes…" />}>
      <CostCodesPage />
    </Suspense>
  ),
});

const partyMasterRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'parties',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading party master…" />}>
      <PartyMasterPage />
    </Suspense>
  ),
});

const partyDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'parties/$partyId',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading party…" />}>
      <PartyDetailPage />
    </Suspense>
  ),
});

const intakesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'intakes',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading project intake…" />}>
      <IntakesPage />
    </Suspense>
  ),
});

const intakeDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'intakes/$intakeId',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading intake…" />}>
      <IntakeDetailPage />
    </Suspense>
  ),
});

const budgetsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'budgets',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading budgets…" />}>
      <BudgetsPage />
    </Suspense>
  ),
});

const schedulesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'schedules',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading schedules…" />}>
      <SchedulesPage />
    </Suspense>
  ),
});

const indentsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'indents',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading indents…" />}>
      <IndentsPage />
    </Suspense>
  ),
});

const indentDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'indents/$indentId',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading indent…" />}>
      <IndentDetailPage />
    </Suspense>
  ),
});

const rfqsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'rfqs',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading RFQs…" />}>
      <RfqsPage />
    </Suspense>
  ),
});

const purchaseOrdersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'purchase-orders',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading purchase orders…" />}>
      <PurchaseOrdersPage />
    </Suspense>
  ),
});

const rfqDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'rfqs/$rfqId',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading RFQ…" />}>
      <RfqDetailPage />
    </Suspense>
  ),
});

const purchaseOrderDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'purchase-orders/$poId',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading purchase order…" />}>
      <PurchaseOrderDetailPage />
    </Suspense>
  ),
});

const goodsReceiptsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'goods-receipts',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading stock…" />}>
      <GoodsReceiptsPage />
    </Suspense>
  ),
});

const stockMovementsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'stock-movements',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading stock movements…" />}>
      <StockMovementsPage />
    </Suspense>
  ),
});

const hireAgreementsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'hire-agreements',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading hire agreements…" />}>
      <HireAgreementsPage />
    </Suspense>
  ),
});

const accountsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'bills-payments',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading bills and payments…" />}>
      <AccountsPage />
    </Suspense>
  ),
});

const journalsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'journals',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading journals…" />}>
      <JournalsPage />
    </Suspense>
  ),
});

const invoiceScansRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'invoice-scans',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading invoice scans…" />}>
      <InvoiceScansPage />
    </Suspense>
  ),
});

const tdsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'tds',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading TDS register…" />}>
      <TdsPage />
    </Suspense>
  ),
});
const gstRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'gst',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading GST working papers…" />}>
      <GstPage />
    </Suspense>
  ),
});
const siteFundsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'site-funds',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading site funds…" />}>
      <SiteFundsPage />
    </Suspense>
  ),
});
const tallyRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'tally',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading Tally integration…" />}>
      <TallyPage />
    </Suspense>
  ),
});
const hrRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'employees',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading HR records…" />}>
      <HrPage />
    </Suspense>
  ),
});
const payrollRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'payroll',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading payroll…" />}>
      <PayrollPage />
    </Suspense>
  ),
});
const labourContractorsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'labour-contractors',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading labour contractors…" />}>
      <LabourContractorsPage />
    </Suspense>
  ),
});
const employeeExitsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'employee-exits',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading employee exits…" />}>
      <EmployeeExitsPage />
    </Suspense>
  ),
});
const siteRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'site',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading site reports…" />}>
      <SitePage />
    </Suspense>
  ),
});
const salesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'sales-crm',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading sales…" />}>
      <SalesPage />
    </Suspense>
  ),
});
const qualityRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'quality-register',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading quality register…" />}>
      <CompliancePage area="quality" />
    </Suspense>
  ),
});
const safetyRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'safety-register',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading safety register…" />}>
      <CompliancePage area="safety" />
    </Suspense>
  ),
});
const legalRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'legal-register',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading legal register…" />}>
      <CompliancePage area="legal" />
    </Suspense>
  ),
});
const projectClosureRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'project-closure',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading project closure…" />}>
      <ProjectClosurePage />
    </Suspense>
  ),
});
const reportsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: 'reports',
  component: () => (
    <Suspense fallback={<LoadingState label="Loading reports…" />}>
      <ReportsPage />
    </Suspense>
  ),
});

/** Standalone (no shell, so nothing but the order is on the printed page); same sign-in guard. */
const purchaseOrderPrintRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'purchase-orders/$poId/print',
  beforeLoad: async ({ location, context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: '/login', search: { redirect: location.href } });
    const step = pendingStep(me);
    if (step) throw redirect({ to: step, search: { redirect: location.href } });
  },
  component: () => (
    <Suspense fallback={<LoadingState label="Loading purchase order…" />}>
      <PurchaseOrderPrintPage />
    </Suspense>
  ),
});

export const departmentRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '$departmentId',
  // An unknown department renders the not-found page inside the shell (see DepartmentPage).
  component: DepartmentPage,
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  twoFactorRoute,
  twoFactorSetupRoute,
  changePasswordRoute,
  statusRoute,
  appRoute.addChildren([
    indexRoute,
    designSystemRoute,
    accountSecurityRoute,
    usersAdminRoute,
    rolesAdminRoute,
    settingsRoute,
    auditLogRoute,
    projectMasterRoute,
    projectDetailRoute,
    costCodesRoute,
    partyMasterRoute,
    partyDetailRoute,
    intakesRoute,
    intakeDetailRoute,
    budgetsRoute,
    schedulesRoute,
    indentsRoute,
    indentDetailRoute,
    rfqsRoute,
    rfqDetailRoute,
    purchaseOrdersRoute,
    purchaseOrderDetailRoute,
    goodsReceiptsRoute,
    stockMovementsRoute,
    hireAgreementsRoute,
    accountsRoute,
    journalsRoute,
    invoiceScansRoute,
    tdsRoute,
    gstRoute,
    siteFundsRoute,
    tallyRoute,
    hrRoute,
    payrollRoute,
    labourContractorsRoute,
    employeeExitsRoute,
    siteRoute,
    salesRoute,
    qualityRoute,
    safetyRoute,
    legalRoute,
    projectClosureRoute,
    reportsRoute,
    departmentRoute,
  ]),
  purchaseOrderPrintRoute,
]);

export function createAppRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    parseSearch,
    stringifySearch,
    scrollRestoration: true,
    ...(history ? { history } : {}),
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
