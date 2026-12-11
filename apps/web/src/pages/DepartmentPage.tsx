import {
  ALL_PROJECTS,
  COMPANY_WIDE,
  type Department,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  type ProjectStatus,
  type ProjectSummary,
  departmentAppliesTo,
  formatDate,
  visibleDepartments,
} from '@erp/shared';
import { Link, useParams } from '@tanstack/react-router';
import { type ColumnDef } from '@tanstack/react-table';
import { Briefcase, Lock, SearchX } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { usePageTitle } from '@/app/page-title';
import { useSession } from '@/app/auth';
import { DEPARTMENT_ICONS } from '@/app/shell/department-icons';
import { projectsForDepartment } from '@/app/shell/ProjectSwitcher';
import { useCurrentDepartment, useProjectScope } from '@/app/shell/use-project-scope';
import { DataTable } from '@/components/data-table/data-table';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useProjects } from '@/data/projects';
import { NotFoundPage } from './NotFoundPage';

const STATUS_TONE: Record<ProjectStatus, BadgeTone> = {
  planned: 'neutral',
  active: 'success',
  on_hold: 'warning',
  completed: 'info',
};

/**
 * Template every department page follows: an "All projects" summary, one project's view, or the
 * Company-wide section, depending on the project switcher. Later phases fill in the real content.
 */
export function DepartmentPage() {
  const department = useCurrentDepartment();
  const session = useSession();
  const params = useParams({ strict: false }) as { departmentId?: string };
  usePageTitle(
    department?.label ?? (params.departmentId === undefined ? 'Start' : 'Page not found'),
  );
  if (!session) return null;
  if (!department && params.departmentId !== undefined) return <NotFoundPage />;
  if (!department) {
    // Only reached on "/" when the user has no departments at all.
    return (
      <EmptyState
        icon={<Lock aria-hidden />}
        title="No departments are open to you yet"
        description="Ask the admin to give you access."
      />
    );
  }

  const allowed = visibleDepartments(session.access).some((d) => d.id === department.id);
  if (!allowed) {
    return (
      <EmptyState
        icon={<Lock aria-hidden />}
        title={`You do not have access to ${department.label}`}
        description="Ask the admin if you need it."
      />
    );
  }

  return <DepartmentView key={department.id} department={department} />;
}

function DepartmentView({ department }: { department: Department }) {
  const Icon = DEPARTMENT_ICONS[department.id];
  const session = useSession();

  if (!department.projectScoped) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={department.label}
          description={department.description}
          eyebrow={<HeaderIcon icon={<Icon aria-hidden />} text="Company settings" />}
        />
        {session?.can('users', 'view') && (
          <Card aria-labelledby="users-heading">
            <CardHeader>
              <CardTitle id="users-heading">Users</CardTitle>
              <CardDescription>
                Create accounts, deactivate leavers, reset passwords and two-factor, and assign
                projects.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <Link to="/admin/users">Manage users</Link>
              </Button>
            </CardContent>
          </Card>
        )}
        {session?.can('roles', 'view') && (
          <Card aria-labelledby="roles-heading">
            <CardHeader>
              <CardTitle id="roles-heading">Roles and permissions</CardTitle>
              <CardDescription>
                See what each role may do, change it, or add a new role.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <Link to="/admin/roles">Manage roles</Link>
              </Button>
            </CardContent>
          </Card>
        )}
        {session?.can('settings', 'view') && (
          <Card aria-labelledby="settings-heading">
            <CardHeader>
              <CardTitle id="settings-heading">Company settings</CardTitle>
              <CardDescription>
                Company details, branding, document numbering, approval limits and sign-in rules.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <Link to="/admin/settings">Company settings</Link>
              </Button>
            </CardContent>
          </Card>
        )}
        {session?.can('audit_log', 'view') && (
          <Card aria-labelledby="audit-heading">
            <CardHeader>
              <CardTitle id="audit-heading">Audit log</CardTitle>
              <CardDescription>
                See who viewed, created, changed, approved or exported what, and when.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <Link to="/admin/audit">Audit log</Link>
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  return <ProjectScopedView department={department} />;
}

function HeaderIcon({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 [&_svg]:size-4">
      {icon}
      {text}
    </span>
  );
}

function ProjectScopedView({ department }: { department: Department }) {
  const Icon = DEPARTMENT_ICONS[department.id];
  const { scope, setScope } = useProjectScope();
  const projects = useProjects();

  const eyebrowText =
    scope.kind === 'all' ? 'All projects' : scope.kind === 'company' ? 'Company-wide' : 'Project';

  const header = (
    <PageHeader
      title={department.label}
      description={department.description}
      eyebrow={<HeaderIcon icon={<Icon aria-hidden />} text={eyebrowText} />}
    />
  );

  if (scope.kind === 'company') {
    return (
      <div className="space-y-6">
        {header}
        <DepartmentLinks departmentId={department.id} />
        <CompanyWideSection department={department} />
      </div>
    );
  }

  if (projects.isPending) {
    return (
      <div className="space-y-6">
        {header}
        <LoadingState label="Loading projects…" rows={4} />
      </div>
    );
  }

  if (projects.isError) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState
          title="Could not load projects"
          description="Check your connection and try again."
          onRetry={() => void projects.refetch()}
          retrying={projects.isFetching}
        />
      </div>
    );
  }

  if (scope.kind === 'project') {
    const project = projects.data.find((p) => p.id === scope.projectId);
    if (!project) {
      return (
        <div className="space-y-6">
          {header}
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="Project not found"
            description={`There is no project "${scope.projectId}", or it is not assigned to you.`}
            action={
              <Button variant="outline" onClick={() => setScope(ALL_PROJECTS)}>
                Show all projects
              </Button>
            }
          />
        </div>
      );
    }
    if (!departmentAppliesTo(department, project.type)) {
      return (
        <div className="space-y-6">
          {header}
          <EmptyState
            title={`${department.label} covers ${department.appliesTo} projects only`}
            description={`${project.code} · ${project.name} is a ${PROJECT_TYPE_LABELS[project.type].toLowerCase()} project.`}
            action={
              <Button variant="outline" onClick={() => setScope(ALL_PROJECTS)}>
                Show all {department.appliesTo} projects
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className="space-y-6">
        {header}
        <ProjectCard project={project} />
        <EmptyState
          title={`No ${department.label.toLowerCase()} records yet`}
          description="This department's screens arrive in later phases. Records will appear here for this project."
        />
      </div>
    );
  }

  const list = projectsForDepartment(projects.data, department);
  return (
    <div className="space-y-6">
      {header}
      <SummaryCards projects={list} />
      <DepartmentLinks departmentId={department.id} />
      <Card aria-labelledby="all-projects-heading">
        <CardHeader>
          <CardTitle id="all-projects-heading">All projects</CardTitle>
          <CardDescription>
            {department.appliesTo === 'development'
              ? 'Development projects only. Choose one to see its records.'
              : 'Choose a project to see its records.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProjectsTable
            projects={list}
            onOpen={(p) => setScope({ kind: 'project', projectId: p.id })}
          />
        </CardContent>
      </Card>
      <CompanyWideSection department={department} compact />
    </div>
  );
}

function SummaryCards({ projects }: { projects: readonly ProjectSummary[] }) {
  const count = (pred: (p: ProjectSummary) => boolean) => projects.filter(pred).length;
  const items = [
    { label: 'Projects', value: projects.length },
    { label: 'Active', value: count((p) => p.status === 'active') },
    { label: 'Contract', value: count((p) => p.type === 'contract') },
    { label: 'Development', value: count((p) => p.type === 'development') },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="rounded-xl border border-border bg-surface p-4 shadow-xs">
          <dt className="text-sm text-muted-foreground">{i.label}</dt>
          <dd className="tabular mt-1 text-2xl font-semibold">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProjectsTable({
  projects,
  onOpen,
}: {
  projects: readonly ProjectSummary[];
  onOpen: (p: ProjectSummary) => void;
}) {
  const columns = useMemo<ColumnDef<ProjectSummary, unknown>[]>(
    () => [
      { accessorKey: 'code', header: 'Code', enableHiding: false },
      { accessorKey: 'name', header: 'Name' },
      {
        accessorKey: 'type',
        header: 'Type',
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All types',
          searchText: (p) => PROJECT_TYPE_LABELS[p.type],
          filterOptions: Object.entries(PROJECT_TYPE_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => (
          <Badge tone={row.original.type === 'development' ? 'info' : 'neutral'}>
            {PROJECT_TYPE_LABELS[row.original.type]}
          </Badge>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (p) => PROJECT_STATUS_LABELS[p.status],
          filterOptions: Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => (
          <Badge tone={STATUS_TONE[row.original.status]}>
            {PROJECT_STATUS_LABELS[row.original.status]}
          </Badge>
        ),
      },
      { accessorKey: 'city', header: 'City' },
      {
        id: 'estimatedCompletion',
        header: 'Est. completion',
        accessorFn: (p) => p.estimatedCompletion ?? '',
        meta: {
          searchText: (p) => (p.estimatedCompletion ? formatDate(p.estimatedCompletion) : ''),
        },
        cell: ({ row }) => (
          <span className="tabular">
            {row.original.estimatedCompletion ? formatDate(row.original.estimatedCompletion) : '—'}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <DataTable
      label="Projects"
      columns={columns}
      data={projects}
      getRowId={(p) => p.id}
      searchPlaceholder="Search projects…"
      onRowClick={onOpen}
      rowActionLabel={(p) => `Open ${p.code} ${p.name}`}
      empty={{
        title: 'No projects yet',
        description:
          'Planning creates projects in the Project master. Projects you are assigned to will appear here.',
      }}
    />
  );
}

interface DepartmentLink {
  show: boolean | undefined;
  id: string;
  title: string;
  text: string;
  to:
    | '/projects'
    | '/cost-codes'
    | '/parties'
    | '/intakes'
    | '/budgets'
    | '/schedules'
    | '/indents'
    | '/rfqs'
    | '/purchase-orders'
    | '/goods-receipts'
    | '/stock-movements'
    | '/hire-agreements'
    | '/bills-payments'
    | '/journals'
    | '/invoice-scans'
    | '/tds'
    | '/gst'
    | '/site-funds'
    | '/tally'
    | '/employees'
    | '/payroll'
    | '/labour-contractors'
    | '/employee-exits'
    | '/site'
    | '/sales-crm'
    | '/quality-register'
    | '/safety-register'
    | '/legal-register'
    | '/project-closure'
    | '/reports';
  button: string;
}

/** Cards that open a department's master screens, for the people who may see them. */
function DepartmentLinks({ departmentId }: { departmentId: string }) {
  const session = useSession();
  const partyMaster: DepartmentLink = {
    show: session?.can('parties', 'view'),
    id: 'party-master-heading',
    title: 'Party master',
    text: 'Vendors, contractors, consultants and clients: details, groups and duplicates.',
    to: '/parties',
    button: 'Open party master',
  };
  const byDepartment: Record<string, DepartmentLink[]> = {
    planning: [
      {
        show: session?.can('projects', 'view'),
        id: 'dashboard-heading',
        title: 'Dashboards and reports',
        text: 'See assigned-project schedule, compliance and approval counts.',
        to: '/reports',
        button: 'Open dashboard',
      },
      {
        show: session?.can('projects', 'view'),
        id: 'project-closure-heading',
        title: 'Project closure',
        text: 'Prepare a closeout checklist for review before marking a project complete.',
        to: '/project-closure',
        button: 'Open project closure',
      },
      {
        show: session?.can('projects', 'view'),
        id: 'project-master-heading',
        title: 'Project master',
        text: 'Create and maintain projects, their blocks, status and cost codes.',
        to: '/projects',
        button: 'Open project master',
      },
      {
        show: session?.can('cost_codes', 'view'),
        id: 'cost-codes-heading',
        title: 'Cost codes',
        text: 'The company standard cost code list every project starts from.',
        to: '/cost-codes',
        button: 'Open cost codes',
      },
      {
        show: session?.can('documents', 'view'),
        id: 'project-intake-heading',
        title: 'Project intake',
        text: 'Enquiries and tenders waiting for a decision, with their papers. An approved one becomes a project.',
        to: '/intakes',
        button: 'Open project intake',
      },
      {
        show: session?.can('estimates', 'view'),
        id: 'budgets-heading',
        title: 'Budgets: all projects',
        text: "Each project's current budget baseline and any estimate waiting for approval.",
        to: '/budgets',
        button: 'Open budgets',
      },
      {
        show: session?.can('schedule', 'view'),
        id: 'schedules-heading',
        title: 'Schedules: all projects',
        text: "Each project's planned and forecast completion, progress and schedule alerts.",
        to: '/schedules',
        button: 'Open schedules',
      },
    ],
    sales: [
      {
        show: session?.can('sales', 'view'),
        id: 'sales-heading',
        title: 'Sales CRM',
        text: 'Track enquiries, development units, bookings and recorded collections.',
        to: '/sales-crm',
        button: 'Open Sales',
      },
    ],
    quality: [
      {
        show: session?.can('quality', 'view'),
        id: 'quality-register-heading',
        title: 'Quality register',
        text: 'Track inspections, tests, defects and corrective actions by project.',
        to: '/quality-register',
        button: 'Open quality register',
      },
    ],
    safety: [
      {
        show: session?.can('safety', 'view'),
        id: 'safety-register-heading',
        title: 'Safety register',
        text: 'Track incidents, toolbox talks, permits and follow-up actions.',
        to: '/safety-register',
        button: 'Open safety register',
      },
    ],
    legal: [
      {
        show: session?.can('legal', 'view'),
        id: 'legal-register-heading',
        title: 'Legal and compliance',
        text: 'Track licences, approvals, insurance and expiry dates.',
        to: '/legal-register',
        button: 'Open legal register',
      },
    ],
    finance: [
      partyMaster,
      {
        show: session?.can('tax', 'view'),
        id: 'gst-credit-heading',
        title: 'GST input tax credit',
        text: 'Review supplier bill tax against your purchase statement and prepare monthly working papers.',
        to: '/gst',
        button: 'Open GST register',
      },
      {
        show: session?.can('tax', 'view'),
        id: 'tds-register-heading',
        title: 'TDS register',
        text: 'Track supplier TDS withholding and record tax challan deposits by tax year.',
        to: '/tds',
        button: 'Open TDS register',
      },
      {
        show: session?.can('site_funds', 'view'),
        id: 'site-funds-heading',
        title: 'Site funds',
        text: 'Request, approve, issue and reconcile project site advances.',
        to: '/site-funds',
        button: 'Open site funds',
      },
      {
        show: session?.can('tally', 'view'),
        id: 'tally-heading',
        title: 'Tally integration',
        text: 'Import opening balances, map the general ledger and export journals for Tally.',
        to: '/tally',
        button: 'Open Tally integration',
      },
      {
        show: session?.can('journals', 'view'),
        id: 'journals-heading',
        title: 'Journals',
        text: 'Prepare double-entry journals, route them for approval and review the trial balance.',
        to: '/journals',
        button: 'Open journals',
      },
      {
        show: session?.can('bills_payments', 'view'),
        id: 'invoice-scans-heading',
        title: 'Invoice scan',
        text: 'Capture supplier invoices, review browser OCR suggestions and create bill drafts.',
        to: '/invoice-scans',
        button: 'Open invoice scan',
      },
      {
        show: session?.can('bills_payments', 'view'),
        id: 'bills-payments-heading',
        title: 'Bills and payments',
        text: 'Register supplier invoices, approve bills and prepare payment vouchers.',
        to: '/bills-payments',
        button: 'Open bills and payments',
      },
    ],
    hr: [
      {
        show: session?.can('employees', 'view') || session?.can('attendance', 'view'),
        id: 'hr-heading',
        title: 'Employees, attendance and leave',
        text: 'Maintain the employee directory, daily attendance and leave requests.',
        to: '/employees',
        button: 'Open HR',
      },
      {
        show: session?.can('payroll', 'view'),
        id: 'payroll-heading',
        title: 'Payroll',
        text: 'Maintain dated pay, calculate monthly runs, route approval and record payment.',
        to: '/payroll',
        button: 'Open payroll',
      },
      {
        show: session?.can('labour_contractors', 'view'),
        id: 'labour-contractors-heading',
        title: 'Labour contractors',
        text: 'Record contractor muster summaries, approvals, deductions and manual payments.',
        to: '/labour-contractors',
        button: 'Open labour contractors',
      },
      {
        show: session?.can('employees', 'view'),
        id: 'employee-exits-heading',
        title: 'Employee exits',
        text: 'Track clearances, final settlement and employee deactivation.',
        to: '/employee-exits',
        button: 'Open employee exits',
      },
    ],
    execution: [
      {
        show: session?.can('site_reports', 'view'),
        id: 'site-reports-heading',
        title: 'Site reports',
        text: 'Record daily workforce, work completed, measurements, delays and safety notes.',
        to: '/site',
        button: 'Open site reports',
      },
    ],
    purchase: [
      {
        show: session?.can('indents', 'view'),
        id: 'indents-heading',
        title: 'Indents',
        text: 'Material requests from site and stores, checked against the project budget and approved.',
        to: '/indents',
        button: 'Open indents',
      },
      {
        show: session?.can('rfqs', 'view'),
        id: 'rfqs-heading',
        title: 'RFQs and quotes',
        text: 'Ask vendors to quote for approved indent lines, compare landed cost and award.',
        to: '/rfqs',
        button: 'Open RFQs',
      },
      {
        show: session?.can('purchase_orders', 'view'),
        id: 'purchase-orders-heading',
        title: 'Purchase orders',
        text: 'Orders to vendors: budget check, approval, sending and delivery follow-up.',
        to: '/purchase-orders',
        button: 'Open purchase orders',
      },
      partyMaster,
    ],
    stores: [
      {
        show: session?.can('stock', 'view'),
        id: 'goods-receipts-heading',
        title: 'Goods receipts and stock',
        text: 'Record vendor deliveries against issued orders and see accepted stock by location.',
        to: '/goods-receipts',
        button: 'Open goods receipts',
      },
      {
        show: session?.can('stock', 'view'),
        id: 'stock-movements-heading',
        title: 'Issues and transfers',
        text: 'Issue material to site teams and transfer it between project locations.',
        to: '/stock-movements',
        button: 'Open issues and transfers',
      },
      {
        show: session?.can('hire', 'view'),
        id: 'hire-agreements-heading',
        title: 'Hired items',
        text: 'Approve equipment hire, track active use, record returns and close agreements.',
        to: '/hire-agreements',
        button: 'Open hire agreements',
      },
    ],
  };
  const links = (byDepartment[departmentId] ?? []).filter((l) => l.show);
  if (links.length === 0) return null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {links.map((l) => (
        <Card key={l.id} aria-labelledby={l.id}>
          <CardHeader>
            <CardTitle id={l.id}>{l.title}</CardTitle>
            <CardDescription>{l.text}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link to={l.to}>{l.button}</Link>
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function ProjectCard({ project }: { project: ProjectSummary }) {
  const session = useSession();
  return (
    <Card aria-labelledby="project-heading">
      <CardContent className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <p className="tabular text-sm text-muted-foreground">{project.code}</p>
          <h2 id="project-heading" className="text-lg font-semibold">
            {project.name}
          </h2>
          <p className="text-sm text-muted-foreground">{project.city}</p>
          {session?.can('projects', 'view') && (
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              className="inline-block text-sm text-primary underline-offset-4 hover:underline"
            >
              Project details
            </Link>
          )}
        </div>
        <div className="flex gap-2">
          <Badge tone={project.type === 'development' ? 'info' : 'neutral'}>
            {PROJECT_TYPE_LABELS[project.type]}
          </Badge>
          <Badge tone={STATUS_TONE[project.status]}>{PROJECT_STATUS_LABELS[project.status]}</Badge>
        </div>
      </CardContent>
    </Card>
  );
}

function CompanyWideSection({
  department,
  compact = false,
}: {
  department: Department;
  compact?: boolean;
}) {
  const { setScope } = useProjectScope();
  return (
    <Card aria-labelledby="company-wide-heading">
      <CardHeader>
        <CardTitle id="company-wide-heading">Company-wide</CardTitle>
        <CardDescription>
          {department.label} items that do not belong to a single project (head office, shared
          costs).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <EmptyState
          icon={<Briefcase aria-hidden />}
          title="No company-wide items yet"
          description="They will appear here as the department's screens are built."
          action={
            compact ? (
              <Button variant="outline" onClick={() => setScope(COMPANY_WIDE)}>
                Open company-wide view
              </Button>
            ) : undefined
          }
        />
      </CardContent>
    </Card>
  );
}
