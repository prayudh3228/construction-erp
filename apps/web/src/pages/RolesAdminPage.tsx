import {
  ACTIONS,
  ACTION_LABELS,
  ACCESS_ERROR_CODES,
  DEPARTMENTS,
  type Action,
  type CreateRoleRequest,
  type Grants,
  MFA_LOCKED_ROLES,
  MODULES,
  type ModuleInfo,
  type Role,
  addedGrants,
  countGrants,
  getModule,
  hasGrant,
  isSystemRoleKey,
  normalizeGrants,
  roleKeySchema,
  roleRuleProblems,
  sensitiveGrants,
  type UpdateRoleRequest,
} from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldAlert, TriangleAlert } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ApiRequestError, isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toaster';
import { rolesClient, rolesQueryKey } from '@/data/roles';
import { roleOptionsQueryKey } from '@/data/users';

const GENERIC_ERROR = 'Something went wrong. Please try again.';
const errorText = (e: unknown) => (e instanceof Error ? e.message : GENERIC_ERROR);

/** The editor's working copy. `isNew` roles exist only here until saved. */
interface Draft {
  key: string;
  name: string;
  description: string;
  allProjects: boolean;
  requiresMfa: boolean;
  grants: Grants;
}

const toDraft = (r: Role): Draft => ({
  key: r.key,
  name: r.name,
  description: r.description,
  allProjects: r.allProjects,
  requiresMfa: r.requiresMfa,
  grants: normalizeGrants(r.grants),
});

const sameGrants = (a: Grants, b: Grants) => JSON.stringify(a) === JSON.stringify(b);

/** Departments that have modules, in the registry's order, with their modules. */
const GROUPS = DEPARTMENTS.map((d) => ({
  id: d.id,
  label: d.label,
  modules: MODULES.filter((m) => m.department === d.id),
})).filter((g) => g.modules.length > 0);

type Selection = { kind: 'role'; key: string } | { kind: 'new'; draft: Draft } | null;

/** Screen to manage roles and what each may do (roles:view). The API enforces every rule. */
export function RolesAdminPage() {
  usePageTitle('Roles and permissions');
  const session = useSession();
  const canView = session?.can('roles', 'view') ?? false;
  const canCreate = session?.can('roles', 'create') ?? false;
  const roles = useQuery({
    queryKey: rolesQueryKey,
    queryFn: () => rolesClient().list(),
    enabled: canView,
  });
  const [selection, setSelection] = useState<Selection>(null);
  const [adding, setAdding] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selection) editorRef.current?.scrollIntoView?.({ block: 'start' });
  }, [selection]);

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Roles and permissions" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Roles and permissions"
          description="Ask an Admin if you need a role changed."
        />
      </div>
    );
  }

  const selected =
    selection?.kind === 'role' ? roles.data?.find((r) => r.key === selection.key) : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles and permissions"
        description="A role is a set of permissions. Each person has one role. Built-in roles can be changed but not deleted."
        actions={
          canCreate ? (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              Add role
            </Button>
          ) : undefined
        }
      />

      {roles.isPending ? (
        <LoadingState label="Loading roles…" />
      ) : roles.isError ? (
        <ErrorState
          title="Could not load roles"
          description={errorText(roles.error)}
          onRetry={() => void roles.refetch()}
        />
      ) : (
        <RoleList
          roles={roles.data}
          selectedKey={selection?.kind === 'role' ? selection.key : null}
          onSelect={(key) => setSelection({ kind: 'role', key })}
        />
      )}

      <div ref={editorRef} className="scroll-mt-4">
        {selection?.kind === 'new' && (
          <RoleEditor
            key="new"
            isNew
            initial={selection.draft}
            userCount={0}
            system={false}
            onClose={() => setSelection(null)}
            onSaved={(r) => setSelection({ kind: 'role', key: r.key })}
          />
        )}
        {selected && (
          <RoleEditor
            key={selected.key}
            initial={toDraft(selected)}
            userCount={selected.userCount}
            system={selected.system}
            onClose={() => setSelection(null)}
            onDeleted={() => setSelection(null)}
          />
        )}
      </div>

      {adding && roles.data && (
        <AddRoleDialog
          roles={roles.data}
          onClose={() => setAdding(false)}
          onContinue={(draft) => {
            setAdding(false);
            setSelection({ kind: 'new', draft });
          }}
        />
      )}
    </div>
  );
}

function RoleList({
  roles,
  selectedKey,
  onSelect,
}: {
  roles: Role[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface">
      <table className="w-full text-left text-sm" aria-label="Roles">
        <thead className="border-b border-border bg-surface-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Role
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Type
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              All projects
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Two-factor
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Active users
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Permissions
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {roles.map((r) => (
            <tr key={r.key} className={r.key === selectedKey ? 'bg-accent/40' : undefined}>
              <th scope="row" className="px-4 py-2 font-medium">
                <button
                  type="button"
                  className="rounded-sm text-left underline-offset-4 hover:underline"
                  aria-pressed={r.key === selectedKey}
                  onClick={() => onSelect(r.key)}
                >
                  {r.name}
                </button>
                {r.description && (
                  <span className="block max-w-md text-xs font-normal text-muted-foreground">
                    {r.description}
                  </span>
                )}
              </th>
              <td className="px-4 py-2">
                <Badge tone={r.system ? 'neutral' : 'brand'}>
                  {r.system ? 'Built in' : 'Added'}
                </Badge>
              </td>
              <td className="px-4 py-2">{r.allProjects ? 'Yes' : 'No'}</td>
              <td className="px-4 py-2">{r.requiresMfa ? 'Required' : 'Optional'}</td>
              <td className="tabular px-4 py-2 text-right">{r.userCount}</td>
              <td className="tabular px-4 py-2 text-right">{countGrants(r.grants)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Collects the basics of a new role; the permissions are then edited like any other role. */
function AddRoleDialog({
  roles,
  onClose,
  onContinue,
}: {
  roles: Role[];
  onClose: () => void;
  onContinue: (draft: Draft) => void;
}) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    const parsedKey = roleKeySchema.safeParse(key);
    if (!parsedKey.success) next.key = parsedKey.error.issues[0]?.message ?? 'Enter a key.';
    else if (roles.some((r) => r.key === parsedKey.data)) next.key = 'That key is already used.';
    if (!name.trim()) next.name = 'Enter a name.';
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsedKey.success) return;
    const source = roles.find((r) => r.key === copyFrom);
    onContinue({
      key: parsedKey.data,
      name: name.trim(),
      description: description.trim(),
      // Copying starts from the other role's settings; nothing is saved until the editor's Save.
      allProjects: source?.allProjects ?? false,
      requiresMfa: source?.requiresMfa ?? false,
      grants: source ? normalizeGrants(source.grants) : {},
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Add role</DialogTitle>
        <DialogDescription>
          Name the role, then choose its permissions. Nothing is saved until you press Create role.
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4">
          <FormField
            label="Key"
            required
            error={errors.key}
            hint="Short code, lower-case letters, digits or underscores. It cannot be changed later."
          >
            <Input
              autoComplete="off"
              autoCapitalize="none"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </FormField>
          <FormField label="Name" required error={errors.name}>
            <Input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label="Description (optional)">
            <Input
              autoComplete="off"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormField>
          <FormField label="Copy permissions from">
            <NativeSelect value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
              <option value="">Nothing (start empty)</option>
              {roles.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Continue</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RoleEditor({
  initial,
  isNew = false,
  userCount,
  system,
  onClose,
  onSaved,
  onDeleted,
}: {
  initial: Draft;
  isNew?: boolean;
  userCount: number;
  system: boolean;
  onClose: () => void;
  onSaved?: (role: Role) => void;
  onDeleted?: () => void;
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const canEdit = isNew
    ? (session?.can('roles', 'create') ?? false)
    : (session?.can('roles', 'edit') ?? false);
  const canDelete = !isNew && !system && (session?.can('roles', 'delete') ?? false);
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [asking, setAsking] = useState<'save' | 'delete' | null>(null);

  const mfaLocked = isSystemRoleKey(draft.key) && MFA_LOCKED_ROLES.includes(draft.key);
  const problems = useMemo(() => roleRuleProblems(draft.key, draft), [draft]);
  const accessChanged =
    isNew ||
    !sameGrants(draft.grants, saved.grants) ||
    draft.allProjects !== saved.allProjects ||
    draft.requiresMfa !== saved.requiresMfa;
  const changed =
    isNew || accessChanged || draft.name !== saved.name || draft.description !== saved.description;
  const newSensitive = useMemo(
    () => sensitiveGrants(addedGrants(isNew ? {} : saved.grants, draft.grants)),
    [draft.grants, saved.grants, isNew],
  );
  const nameError = draft.name.trim() ? undefined : 'Enter a name.';

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: rolesQueryKey }),
      // The Users screen's role picker lists the same roles.
      queryClient.invalidateQueries({ queryKey: roleOptionsQueryKey }),
    ]);
  };

  /** Sends the change. Only what differs is sent, so a name fix never needs the password. */
  const save = async (password?: string) => {
    const grants = normalizeGrants(draft.grants);
    let role: Role;
    if (isNew) {
      role = await rolesClient().create({
        key: draft.key,
        name: draft.name.trim(),
        description: draft.description.trim(),
        allProjects: draft.allProjects,
        requiresMfa: draft.requiresMfa,
        grants: grants as CreateRoleRequest['grants'],
        password: password ?? '',
      });
    } else {
      const change: UpdateRoleRequest = {};
      if (draft.name.trim() !== saved.name) change.name = draft.name.trim();
      if (draft.description.trim() !== saved.description) {
        change.description = draft.description.trim();
      }
      if (draft.allProjects !== saved.allProjects) change.allProjects = draft.allProjects;
      if (draft.requiresMfa !== saved.requiresMfa) change.requiresMfa = draft.requiresMfa;
      if (!sameGrants(grants, saved.grants)) change.grants = grants as UpdateRoleRequest['grants'];
      if (password) change.password = password;
      role = await rolesClient().update(draft.key, change);
    }
    toast.success(isNew ? `Added ${role.name}.` : `Saved ${role.name}.`);
    setAsking(null);
    const next = toDraft(role);
    setSaved(next);
    setDraft(next);
    await refresh();
    onSaved?.(role);
  };

  const onSaveClick = async () => {
    if (accessChanged) {
      setAsking('save');
      return;
    }
    try {
      await save();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const toggle = (module: ModuleInfo, action: Action, on: boolean) =>
    setDraft((d) => {
      const current = new Set(d.grants[module.key] ?? []);
      if (on) current.add(action);
      else current.delete(action);
      return { ...d, grants: normalizeGrants({ ...d.grants, [module.key]: [...current] }) };
    });
  const toggleRow = (module: ModuleInfo, on: boolean) =>
    setDraft((d) => ({
      ...d,
      grants: normalizeGrants({ ...d.grants, [module.key]: on ? module.actions : [] }),
    }));

  return (
    <Card aria-labelledby="role-editor-heading">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle id="role-editor-heading">
            {isNew ? 'New role' : canEdit ? 'Edit role' : 'Role'}: {saved.name || draft.name}
          </CardTitle>
          <Badge tone={system ? 'neutral' : 'brand'}>{system ? 'Built in' : 'Added'}</Badge>
        </div>
        <CardDescription>
          {isNew
            ? 'Choose what this role may do, then create it.'
            : `${userCount} active ${userCount === 1 ? 'user holds' : 'users hold'} this role.`}
          {!canEdit && ' You can look but not change: your role may not edit roles.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Name" required error={canEdit ? nameError : undefined}>
            <Input
              value={draft.name}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </FormField>
          <FormField label="Description">
            <Input
              value={draft.description}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </FormField>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <SettingSwitch
            label="Sees all projects"
            hint="Otherwise people only see the projects they are assigned to."
            checked={draft.allProjects}
            disabled={!canEdit}
            onChange={(v) => setDraft({ ...draft, allProjects: v })}
          />
          <SettingSwitch
            label="Requires two-factor"
            hint={
              mfaLocked
                ? 'Always required for this built-in role.'
                : 'Needed for any role that manages users or roles.'
            }
            checked={draft.requiresMfa}
            disabled={!canEdit || mfaLocked}
            onChange={(v) => setDraft({ ...draft, requiresMfa: v })}
          />
        </div>

        <PermissionMatrix
          grants={draft.grants}
          disabled={!canEdit}
          onToggle={toggle}
          onToggleRow={toggleRow}
        />

        {canEdit && problems.length > 0 && (
          <div
            role="alert"
            className="rounded-md border border-danger/30 bg-danger-subtle p-3 text-sm text-danger-foreground"
          >
            <p className="font-medium">This role cannot be saved yet:</p>
            <ul className="list-disc pl-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
        {canEdit && newSensitive.length > 0 && (
          <div
            role="status"
            className="flex gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-foreground"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              <p className="font-medium">
                This gives access to sensitive information. Check it is intended.
              </p>
              <ul className="list-disc pl-5">
                {newSensitive.map((g) => (
                  <li key={`${g.module}:${g.action}`}>
                    {getModule(g.module).label}: {ACTION_LABELS[g.action]}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {canDelete && (
              <Button variant="danger" onClick={() => setAsking('delete')}>
                Delete role
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit ? (
              <>
                <Button variant="outline" onClick={isNew ? onClose : () => setDraft(saved)}>
                  {isNew ? 'Cancel' : 'Discard changes'}
                </Button>
                <Button
                  disabled={!changed || problems.length > 0 || !!nameError}
                  onClick={() => void onSaveClick()}
                >
                  {isNew ? 'Create role' : 'Save changes'}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            )}
          </div>
        </div>
      </CardContent>

      {asking === 'save' && (
        <PasswordDialog
          title={isNew ? `Create ${draft.name}?` : `Save changes to ${saved.name}?`}
          description="This changes what people may do, so we ask for your password again."
          confirmLabel={isNew ? 'Create role' : 'Save changes'}
          onClose={() => setAsking(null)}
          run={save}
        />
      )}
      {asking === 'delete' && (
        <PasswordDialog
          title={`Delete ${saved.name}?`}
          description={
            userCount > 0
              ? `${userCount} active ${userCount === 1 ? 'user still holds' : 'users still hold'} this role. A role in use cannot be deleted: first move them to another role on the Users screen.`
              : 'The role is removed for good. This cannot be undone.'
          }
          confirmLabel="Delete role"
          danger
          onClose={() => setAsking(null)}
          run={async (password) => {
            try {
              await rolesClient().remove(draft.key, password);
            } catch (e) {
              if (isApiError(e) && e.code === ACCESS_ERROR_CODES.roleInUse) {
                throw new ApiRequestError(
                  e.status,
                  e.code,
                  'Some people still hold this role. Move them to another role on the Users screen, then delete it.',
                );
              }
              throw e;
            }
            toast.success(`Deleted ${saved.name}.`);
            await refresh();
            onDeleted?.();
          }}
        />
      )}
    </Card>
  );
}

function SettingSwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = `switch-${label.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3">
      <Switch
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-describedby={`${id}-hint`}
      />
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      </div>
    </div>
  );
}

/**
 * Modules (grouped by department) by the six actions. The table scrolls sideways inside its own
 * box on narrow screens, with the module name pinned, so the page itself never overflows.
 */
function PermissionMatrix({
  grants,
  disabled,
  onToggle,
  onToggleRow,
}: {
  grants: Grants;
  disabled: boolean;
  onToggle: (module: ModuleInfo, action: Action, on: boolean) => void;
  onToggleRow: (module: ModuleInfo, on: boolean) => void;
}) {
  return (
    <section aria-labelledby="matrix-heading" className="space-y-2">
      <h3 id="matrix-heading" className="text-sm font-semibold">
        Permissions
      </h3>
      <p className="text-xs text-muted-foreground">
        <span aria-hidden>★ </span>Sensitive modules hold information such as pay or bank details. A
        dash means the action does not exist for that module.
      </p>
      <div
        role="region"
        aria-label="Permission matrix"
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-md border border-border"
      >
        <table className="w-full min-w-[44rem] border-collapse text-sm">
          <thead className="bg-surface-muted text-xs text-muted-foreground">
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 min-w-48 bg-surface-muted px-3 py-2 text-left font-medium"
              >
                Module
              </th>
              {ACTIONS.map((a) => (
                <th key={a} scope="col" className="px-2 py-2 text-center font-medium">
                  {ACTION_LABELS[a]}
                </th>
              ))}
              <th scope="col" className="px-2 py-2 text-center font-medium">
                All
              </th>
            </tr>
          </thead>
          {GROUPS.map((g) => (
            <tbody key={g.id} className="border-t border-border">
              <tr className="bg-surface-muted/60">
                <th
                  scope="rowgroup"
                  colSpan={ACTIONS.length + 2}
                  className="px-3 py-1.5 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                >
                  {g.label}
                </th>
              </tr>
              {g.modules.map((m) => {
                const all = m.actions.every((a) => hasGrant(grants, m.key, a));
                return (
                  <tr key={m.key} className="border-t border-border">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        {m.label}
                        {m.sensitive && (
                          <Badge tone="warning">
                            <span aria-hidden>★</span> Sensitive
                          </Badge>
                        )}
                      </span>
                      <span className="block max-w-xs text-xs text-muted-foreground">
                        {m.description}
                      </span>
                    </th>
                    {ACTIONS.map((a) => (
                      <td key={a} className="px-2 py-2 text-center">
                        {m.actions.includes(a) ? (
                          <Checkbox
                            aria-label={`${m.label}: ${ACTION_LABELS[a]}`}
                            checked={hasGrant(grants, m.key, a)}
                            disabled={disabled}
                            onCheckedChange={(v) => onToggle(m, a, v === true)}
                          />
                        ) : (
                          <span className="text-muted-foreground">
                            <span aria-hidden>—</span>
                            <span className="sr-only">Not available</span>
                          </span>
                        )}
                      </td>
                    ))}
                    <td className="px-2 py-2 text-center">
                      <Checkbox
                        aria-label={`${m.label}: All`}
                        checked={all}
                        disabled={disabled}
                        onCheckedChange={(v) => onToggleRow(m, v === true)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}

/** Asks for the admin's own password before a change that decides what people may do. */
function PasswordDialog({
  title,
  description,
  confirmLabel,
  danger = false,
  onClose,
  run,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  run: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your password to confirm.');
      return;
    }
    setBusy(true);
    setError(null);
    setDetails([]);
    try {
      await run(password);
    } catch (err) {
      setError(errorText(err));
      // INVALID_ROLE comes with the guard rails it broke, in plain language.
      if (isApiError(err)) setDetails(err.details);
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
          <FormField
            label="Your password"
            required
            error={details.length === 0 ? (error ?? undefined) : undefined}
          >
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          {details.length > 0 && (
            <div role="alert" className="text-sm text-danger">
              <p>{error}</p>
              <ul className="list-disc pl-5">
                {details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
