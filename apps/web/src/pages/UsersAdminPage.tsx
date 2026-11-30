import {
  type AdminUser,
  ADMIN_ERROR_CODES,
  AUTH_ERROR_CODES,
  ROLE_KEYS,
  ROLE_LABELS,
  type RoleKey,
  type TemporaryPasswordResponse,
  type UpdateUserRequest,
  createUserRequestSchema,
  updateUserRequestSchema,
} from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Copy, MoreHorizontal, ShieldAlert, UserPlus } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { isApiError } from '@/api/client';
import { usePageTitle } from '@/app/page-title';
import { useSession } from '@/app/auth';
import { DataTable } from '@/components/data-table/data-table';
import { IndianDate } from '@/components/format';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { usersClient, usersQueryKey } from '@/data/users';

type Dialogs =
  | { kind: 'add' }
  | { kind: 'edit'; user: AdminUser }
  | { kind: 'deactivate'; user: AdminUser }
  | { kind: 'reactivate'; user: AdminUser }
  | { kind: 'reset-password'; user: AdminUser }
  | { kind: 'reset-two-factor'; user: AdminUser }
  | { kind: 'temporary-password'; name: string; password: string };

const GENERIC_ERROR = 'Something went wrong. Please try again.';
const errorText = (e: unknown) => (isApiError(e) ? e.message : GENERIC_ERROR);

const STATUS_LABELS = { active: 'Active', deactivated: 'Deactivated' } as const;

/** Admin-only screen to manage accounts. The API enforces every rule; this only presents them. */
export function UsersAdminPage() {
  usePageTitle('Users');
  const session = useSession();
  const queryClient = useQueryClient();
  const isAdmin = session?.user.role === 'admin';
  const users = useQuery({
    queryKey: usersQueryKey,
    queryFn: () => usersClient().list(),
    enabled: isAdmin,
  });
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const selfId = session?.user.id;

  const refresh = () => queryClient.invalidateQueries({ queryKey: usersQueryKey });
  const close = () => setDialog(null);

  /** Menu actions that need no further questions. */
  const run = useMemo(
    () => ({
      async unlock(user: AdminUser) {
        try {
          await usersClient().unlock(user.id);
          toast.success(`Unlocked ${user.displayName}.`);
          await queryClient.invalidateQueries({ queryKey: usersQueryKey });
        } catch (e) {
          toast.error(errorText(e));
        }
      },
    }),
    [queryClient],
  );

  const columns = useMemo<ColumnDef<AdminUser, unknown>[]>(
    () => [
      {
        accessorKey: 'displayName',
        header: 'Name',
        enableHiding: false,
        meta: { searchText: (u) => `${u.username} ${u.email ?? ''}` },
        cell: ({ row }) => (
          <div>
            <div className="font-medium">{row.original.displayName}</div>
            <div className="text-xs text-muted-foreground">{row.original.username}</div>
          </div>
        ),
      },
      {
        accessorKey: 'role',
        header: 'Role',
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All roles',
          searchText: (u) => ROLE_LABELS[u.role],
          filterOptions: ROLE_KEYS.map((value) => ({ value, label: ROLE_LABELS[value] })),
        },
        cell: ({ row }) => ROLE_LABELS[row.original.role],
      },
      {
        accessorKey: 'status',
        header: 'Status',
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (u) => STATUS_LABELS[u.status],
          filterOptions: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
        },
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            <Badge tone={row.original.status === 'active' ? 'success' : 'neutral'}>
              {STATUS_LABELS[row.original.status]}
            </Badge>
            {row.original.locked && <Badge tone="warning">Locked</Badge>}
            {row.original.mustChangePassword && <Badge tone="info">Must change password</Badge>}
          </div>
        ),
      },
      {
        accessorKey: 'mfaEnabled',
        header: 'Two-factor',
        enableGlobalFilter: false,
        cell: ({ row }) => (row.original.mfaEnabled ? 'On' : 'Off'),
      },
      {
        accessorKey: 'lastLoginAt',
        header: 'Last sign-in',
        enableGlobalFilter: false,
        cell: ({ row }) =>
          row.original.lastLoginAt ? (
            <IndianDate value={new Date(row.original.lastLoginAt)} />
          ) : (
            <span className="text-muted-foreground">Never</span>
          ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        enableHiding: false,
        enableGlobalFilter: false,
        meta: { label: 'Actions', align: 'right' },
        cell: ({ row }) => (
          <RowActions
            user={row.original}
            isSelf={row.original.id === selfId}
            onOpen={setDialog}
            onUnlock={() => void run.unlock(row.original)}
          />
        ),
      },
    ],
    [selfId, run],
  );

  if (!session) return null;
  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Users" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="Only Admins can manage users"
          description="Ask an Admin if you need an account changed."
        />
      </div>
    );
  }

  /** After a change: refresh the list, tell the admin, and close the dialog. */
  const done = async (message: string) => {
    toast.success(message);
    close();
    await refresh();
  };
  const showTemporaryPassword = async (result: TemporaryPasswordResponse) => {
    setDialog({
      kind: 'temporary-password',
      name: result.user.displayName,
      password: result.temporaryPassword,
    });
    await refresh();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description="Create accounts, deactivate leavers, reset passwords and two-factor."
        actions={
          <Button onClick={() => setDialog({ kind: 'add' })}>
            <UserPlus aria-hidden />
            Add user
          </Button>
        }
      />
      <DataTable
        label="Users"
        columns={columns}
        data={users.data}
        getRowId={(u) => u.id}
        isLoading={users.isPending}
        error={users.error}
        onRetry={() => void users.refetch()}
        searchPlaceholder="Search name, username or email…"
        initialSorting={[{ id: 'displayName', desc: false }]}
        empty={{ title: 'No users yet', description: 'Add the first user to get started.' }}
      />

      {dialog?.kind === 'add' && (
        <AddUserDialog
          onClose={close}
          onCreated={async (result) => {
            toast.success(`Added ${result.user.displayName}.`);
            await showTemporaryPassword(result);
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <EditUserDialog
          user={dialog.user}
          isSelf={dialog.user.id === selfId}
          onClose={close}
          onSaved={(u) => done(`Saved ${u.displayName}.`)}
        />
      )}
      {dialog?.kind === 'deactivate' && (
        <DeactivateDialog
          user={dialog.user}
          onClose={close}
          onDone={() => done(`Deactivated ${dialog.user.displayName}.`)}
        />
      )}
      {dialog?.kind === 'reactivate' && (
        <PasswordConfirmDialog
          title={`Reactivate ${dialog.user.displayName}?`}
          description="They can sign in again with a new temporary password, and must choose their own password at their next sign-in."
          confirmLabel="Reactivate"
          onClose={close}
          run={async (password) => {
            const result = await usersClient().reactivate(dialog.user.id, password);
            toast.success(`Reactivated ${dialog.user.displayName}.`);
            await showTemporaryPassword(result);
          }}
        />
      )}
      {dialog?.kind === 'reset-password' && (
        <PasswordConfirmDialog
          title={`Reset password for ${dialog.user.displayName}?`}
          description="They are signed out everywhere and get a new temporary password. They must choose their own password at their next sign-in."
          confirmLabel="Reset password"
          onClose={close}
          run={async (password) => {
            await showTemporaryPassword(
              await usersClient().resetPassword(dialog.user.id, password),
            );
          }}
        />
      )}
      {dialog?.kind === 'reset-two-factor' && (
        <PasswordConfirmDialog
          title={`Reset two-factor for ${dialog.user.displayName}?`}
          description="Use this when they have lost their phone and recovery codes. Two-factor is switched off and they are signed out everywhere. Roles that need it must set it up again at their next sign-in."
          confirmLabel="Reset two-factor"
          danger
          onClose={close}
          run={async (password) => {
            await usersClient().resetTwoFactor(dialog.user.id, password);
            await done(`Two-factor reset for ${dialog.user.displayName}.`);
          }}
        />
      )}
      {dialog?.kind === 'temporary-password' && (
        <TemporaryPasswordDialog name={dialog.name} password={dialog.password} onClose={close} />
      )}
    </div>
  );
}

function RowActions({
  user,
  isSelf,
  onOpen,
  onUnlock,
}: {
  user: AdminUser;
  isSelf: boolean;
  onOpen: (d: Dialogs) => void;
  onUnlock: () => void;
}) {
  const active = user.status === 'active';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.displayName}`}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onOpen({ kind: 'edit', user })}>Edit</DropdownMenuItem>
        {!isSelf && active && (
          <DropdownMenuItem onSelect={() => onOpen({ kind: 'reset-password', user })}>
            Reset password
          </DropdownMenuItem>
        )}
        {!isSelf && user.mfaEnabled && (
          <DropdownMenuItem onSelect={() => onOpen({ kind: 'reset-two-factor', user })}>
            Reset two-factor
          </DropdownMenuItem>
        )}
        {user.locked && <DropdownMenuItem onSelect={onUnlock}>Unlock</DropdownMenuItem>}
        {active && !isSelf && (
          <DropdownMenuItem
            className="text-danger"
            onSelect={() => onOpen({ kind: 'deactivate', user })}
          >
            Deactivate
          </DropdownMenuItem>
        )}
        {!active && (
          <DropdownMenuItem onSelect={() => onOpen({ kind: 'reactivate', user })}>
            Reactivate
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The first message for each field, from a failed Zod parse. */
function fieldErrors(issues: readonly { path: PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? '_');
    out[key] ??= issue.message;
  }
  return out;
}

function AddUserDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (result: TemporaryPasswordResponse) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleKey>('site');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = createUserRequestSchema.safeParse({
      username,
      displayName,
      ...(email.trim() ? { email } : {}),
      role,
      password,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await onCreated(await usersClient().create(parsed.data));
    } catch (err) {
      const message = errorText(err);
      const code = isApiError(err) ? err.code : '';
      if (code === ADMIN_ERROR_CODES.usernameTaken) setErrors({ username: message });
      else if (code === ADMIN_ERROR_CODES.emailTaken) setErrors({ email: message });
      else if (code === AUTH_ERROR_CODES.wrongCurrentPassword) setErrors({ password: message });
      else setErrors({ _: message });
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Add user</DialogTitle>
        <DialogDescription>
          They get a temporary password that you share with them privately.
        </DialogDescription>
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
          <FormField
            label="Username"
            required
            error={errors.username}
            hint="Lower-case letters, digits, dots, dashes or underscores."
          >
            <Input
              autoComplete="off"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </FormField>
          <FormField label="Display name" required error={errors.displayName}>
            <Input
              autoComplete="off"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </FormField>
          <FormField label="Email (optional)" error={errors.email}>
            <Input
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          <FormField label="Role" required error={errors.role}>
            <NativeSelect value={role} onChange={(e) => setRole(e.target.value as RoleKey)}>
              {ROLE_KEYS.map((key) => (
                <option key={key} value={key}>
                  {ROLE_LABELS[key]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField
            label="Your password"
            required
            error={errors.password}
            hint="To confirm it is you."
          >
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          {errors._ && (
            <p role="alert" className="text-sm text-danger">
              {errors._}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Add user
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditUserDialog({
  user,
  isSelf,
  onClose,
  onSaved,
}: {
  user: AdminUser;
  isSelf: boolean;
  onClose: () => void;
  onSaved: (user: AdminUser) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email ?? '');
  const [role, setRole] = useState<RoleKey>(user.role);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const change: Record<string, unknown> = {};
    if (displayName !== user.displayName) change.displayName = displayName;
    if (email.trim() !== (user.email ?? '')) change.email = email.trim() === '' ? null : email;
    if (role !== user.role) {
      change.role = role;
      if (!password) {
        setErrors({ password: 'Enter your password.' });
        return;
      }
      change.password = password;
    }
    const parsed = updateUserRequestSchema.safeParse(change);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const input: UpdateUserRequest = parsed.data;
      await onSaved(await usersClient().update(user.id, input));
    } catch (err) {
      const message = errorText(err);
      setErrors(
        isApiError(err) && err.code === ADMIN_ERROR_CODES.emailTaken
          ? { email: message }
          : isApiError(err) && err.code === AUTH_ERROR_CODES.wrongCurrentPassword
            ? { password: message }
            : { _: message },
      );
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Edit {user.displayName}</DialogTitle>
        <DialogDescription>
          Username <span className="font-medium text-foreground">{user.username}</span> cannot be
          changed.
        </DialogDescription>
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
          <FormField label="Display name" required error={errors.displayName}>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </FormField>
          <FormField
            label="Email (optional)"
            error={errors.email}
            hint="Leave empty to remove the email."
          >
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </FormField>
          <FormField
            label="Role"
            required
            error={errors.role}
            hint={isSelf ? 'You cannot change your own role.' : undefined}
          >
            <NativeSelect
              value={role}
              disabled={isSelf}
              onChange={(e) => setRole(e.target.value as RoleKey)}
            >
              {ROLE_KEYS.map((key) => (
                <option key={key} value={key}>
                  {ROLE_LABELS[key]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {role !== user.role && (
            <FormField
              label="Your password"
              required
              error={errors.password}
              hint="Changing a role changes what the person may do. To confirm it is you."
            >
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </FormField>
          )}
          {errors._ && (
            <p role="alert" className="text-sm text-danger">
              {errors._}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeactivateDialog({
  user,
  onClose,
  onDone,
}: {
  user: AdminUser;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await usersClient().deactivate(user.id);
      await onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Deactivate {user.displayName}?</DialogTitle>
        <DialogDescription>
          They are signed out everywhere immediately and cannot sign in. Their records stay. You can
          reactivate them later.
        </DialogDescription>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void confirm()}>
            Deactivate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks for the admin's own password before a sensitive change. */
function PasswordConfirmDialog({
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
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your password to confirm.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await run(password);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
          <FormField label="Your password" required error={error ?? undefined}>
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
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

/** Shows a temporary password once. It is gone when this dialog closes. */
function TemporaryPasswordDialog({
  name,
  password,
  onClose,
}: {
  name: string;
  password: string;
  onClose: () => void;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      toast.success('Temporary password copied.');
    } catch {
      toast.error('Could not copy. Select the password and copy it by hand.');
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Temporary password for {name}</DialogTitle>
        <DialogDescription>
          Share it with them privately. They must choose their own password when they first sign in.
          It will not be shown again.
        </DialogDescription>
        <div className="flex items-center gap-2">
          <code className="tabular min-w-0 flex-1 rounded-md border border-border bg-surface-muted px-3 py-2 text-base break-all select-all">
            {password}
          </code>
          <Button variant="outline" onClick={() => void copy()}>
            <Copy aria-hidden />
            Copy
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
