import { type FormEvent, useEffect, useState } from 'react';
import { toIsoDateInIndia } from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import {
  useAttendance,
  useAttendanceEmployees,
  useCreateEmployee,
  useCreateLeave,
  useEmployees,
  useHrSettings,
  useLeaveAction,
  useLeaves,
  useRecordAttendance,
  useUpdateHrSettings,
  useUpdateEmployee,
} from '@/data/hr';

const today = () => toIsoDateInIndia(new Date());
const hours = today();
const emptySettings = {
  leaveTypes: [] as Array<{
    key: string;
    label: string;
    paid: boolean;
    annualEntitlementDays: number;
    active: boolean;
  }>,
};

export function HrPage() {
  usePageTitle('Employees, attendance and leave');
  const session = useSession();
  const canEmployees = session?.can('employees', 'view') ?? false;
  const canEmployeeCreate = session?.can('employees', 'create') ?? false;
  const canLeaveApprove = session?.can('employees', 'approve') ?? false;
  const canAttendance = session?.can('attendance', 'view') ?? false;
  const canAttendanceCreate = session?.can('attendance', 'create') ?? false;
  const canSettingsEdit = session?.can('settings', 'edit') ?? false;
  const [date, setDate] = useState(hours);
  const employees = useEmployees(canEmployees);
  const attendanceEmployees = useAttendanceEmployees(canAttendance);
  const attendance = useAttendance(date, canAttendance);
  const leaves = useLeaves(canEmployees);
  const settings = useHrSettings(canEmployees);
  const createEmployee = useCreateEmployee();
  const updateEmployee = useUpdateEmployee();
  const recordAttendance = useRecordAttendance();
  const createLeave = useCreateLeave();
  const leaveAction = useLeaveAction();
  const saveSettings = useUpdateHrSettings();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('Site');
  const [designation, setDesignation] = useState('Site engineer');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [joinedOn, setJoinedOn] = useState(today());
  const [employeeStatus, setEmployeeStatus] = useState<'active' | 'inactive'>('active');
  const [editingEmployee, setEditingEmployee] = useState<{
    id: string;
    expectedUpdatedAt: string;
  } | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [attendanceStatus, setAttendanceStatus] = useState<
    'present' | 'absent' | 'half_day' | 'leave' | 'rest_day'
  >('present');
  const [checkIn, setCheckIn] = useState('09:00');
  const [checkOut, setCheckOut] = useState('18:00');
  const [leaveType, setLeaveType] = useState('annual');
  const [leaveFrom, setLeaveFrom] = useState(today());
  const [leaveTo, setLeaveTo] = useState(today());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveTypes, setLeaveTypes] = useState(emptySettings.leaveTypes);
  const [newType, setNewType] = useState({
    key: '',
    label: '',
    paid: true,
    annualEntitlementDays: 0,
    active: true,
  });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate editable leave settings from the server
    if (settings.data) setLeaveTypes(settings.data.leaveTypes);
  }, [settings.data]);
  useEffect(() => {
    if (!employeeId)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- select a default employee after options load
      setEmployeeId(
        employees.data?.find((e) => e.status === 'active')?.id ??
          attendanceEmployees.data?.[0]?.id ??
          '',
      );
  }, [employees.data, attendanceEmployees.data, employeeId]);
  const cancelEmployeeEdit = () => {
    setEditingEmployee(null);
    setCode('');
    setName('');
    setDepartment('Site');
    setDesignation('Site engineer');
    setPhone('');
    setEmail('');
    setJoinedOn(today());
    setEmployeeStatus('active');
  };
  const onCreateEmployee = (event: FormEvent) => {
    event.preventDefault();
    const values = {
      code,
      name,
      department,
      designation,
      phone: phone || undefined,
      email: email || undefined,
      joinedOn,
      status: employeeStatus,
    };
    if (editingEmployee)
      updateEmployee.mutate(
        { ...editingEmployee, value: values },
        { onSuccess: cancelEmployeeEdit },
      );
    else createEmployee.mutate(values);
  };
  const editEmployee = (employee: NonNullable<typeof employees.data>[number]) => {
    setEditingEmployee({ id: employee.id, expectedUpdatedAt: employee.updatedAt });
    setCode(employee.code);
    setName(employee.name);
    setDepartment(employee.department);
    setDesignation(employee.designation);
    setPhone(employee.phone ?? '');
    setEmail(employee.email ?? '');
    setJoinedOn(employee.joinedOn);
    setEmployeeStatus(employee.status);
  };
  const onAttendance = (event: FormEvent) => {
    event.preventDefault();
    recordAttendance.mutate({
      employeeId,
      date,
      status: attendanceStatus,
      ...(attendanceStatus === 'present' ? { checkIn, checkOut } : {}),
    });
  };
  const onLeave = (event: FormEvent) => {
    event.preventDefault();
    createLeave.mutate({
      employeeId,
      leaveType,
      fromDate: leaveFrom,
      toDate: leaveTo,
      reason: leaveReason,
    });
  };
  const onSettings = (event: FormEvent) => {
    event.preventDefault();
    saveSettings.mutate({ leaveTypes });
  };
  const hasAccess = canEmployees || canAttendance;
  if (!hasAccess)
    return (
      <EmptyState
        title="You do not have access to HR records"
        description="Ask an Admin if you need HR or attendance access."
      />
    );
  if (
    (canEmployees && employees.isPending) ||
    (canAttendance && (attendance.isPending || attendanceEmployees.isPending)) ||
    (canEmployees && leaves.isPending)
  )
    return <LoadingState label="Loading HR records…" />;
  if (canEmployees && employees.isError)
    return (
      <ErrorState
        title="Could not load employees"
        description={employees.error.message}
        onRetry={() => void employees.refetch()}
      />
    );
  if (canAttendance && attendance.isError)
    return (
      <ErrorState
        title="Could not load attendance"
        description={attendance.error.message}
        onRetry={() => void attendance.refetch()}
      />
    );
  if (canEmployees && leaves.isError)
    return (
      <ErrorState
        title="Could not load leave requests"
        description={leaves.error.message}
        onRetry={() => void leaves.refetch()}
      />
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees, attendance and leave"
        description="Maintain the employee directory, daily attendance and a reviewable leave register. Demo leave types are editable in company settings."
      />
      {canEmployeeCreate && (
        <form
          onSubmit={onCreateEmployee}
          className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <h2 className="font-semibold sm:col-span-2 lg:col-span-4">
            {editingEmployee ? 'Edit employee' : 'Add employee'}
          </h2>
          <label className="grid gap-1 text-sm">
            Employee code
            <Input required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Name
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Department
            <Input required value={department} onChange={(e) => setDepartment(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Designation
            <Input required value={designation} onChange={(e) => setDesignation(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Phone
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Email
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Joining date
            <Input
              type="date"
              required
              value={joinedOn}
              onChange={(e) => setJoinedOn(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Status
            <NativeSelect
              value={employeeStatus}
              onChange={(e) => setEmployeeStatus(e.target.value as typeof employeeStatus)}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </NativeSelect>
          </label>
          <Button type="submit" disabled={createEmployee.isPending || updateEmployee.isPending}>
            {editingEmployee ? 'Save employee' : 'Add employee'}
          </Button>
          {editingEmployee && (
            <Button type="button" variant="secondary" onClick={cancelEmployeeEdit}>
              Cancel edit
            </Button>
          )}
          {(createEmployee.isError || updateEmployee.isError) && (
            <p role="alert" className="text-sm text-danger">
              {createEmployee.error?.message ?? updateEmployee.error?.message}
            </p>
          )}
        </form>
      )}
      {canEmployees && (
        <section className="space-y-3">
          <h2 className="font-semibold">Employee directory</h2>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Department</th>
                  <th>Designation</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {employees.data?.map((employee) => (
                  <tr key={employee.id} className="border-t border-border">
                    <td>{employee.code}</td>
                    <td>{employee.name}</td>
                    <td>{employee.department}</td>
                    <td>{employee.designation}</td>
                    <td className="capitalize">{employee.status}</td>
                    <td>
                      {canEmployeeCreate && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => editEmployee(employee)}
                        >
                          Edit
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {canAttendance && (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <div className="flex flex-wrap items-end gap-3">
            <h2 className="mr-auto font-semibold">Daily attendance</h2>
            <label className="grid gap-1 text-sm">
              Date
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
          {canAttendanceCreate && (
            <form onSubmit={onAttendance} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="grid gap-1 text-sm">
                Employee
                <NativeSelect
                  required
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                >
                  <option value="">Choose employee</option>
                  {attendanceEmployees.data?.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.code} · {e.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-sm">
                Status
                <NativeSelect
                  value={attendanceStatus}
                  onChange={(e) => setAttendanceStatus(e.target.value as typeof attendanceStatus)}
                >
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="half_day">Half day</option>
                  <option value="leave">Approved leave</option>
                  <option value="rest_day">Rest day</option>
                </NativeSelect>
              </label>
              {attendanceStatus === 'present' && (
                <>
                  <label className="grid gap-1 text-sm">
                    Check in
                    <Input
                      type="time"
                      value={checkIn}
                      onChange={(e) => setCheckIn(e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Check out
                    <Input
                      type="time"
                      value={checkOut}
                      onChange={(e) => setCheckOut(e.target.value)}
                    />
                  </label>
                </>
              )}
              <Button type="submit" disabled={recordAttendance.isPending || !employeeId}>
                Save attendance
              </Button>
            </form>
          )}
          <ul className="divide-y divide-border">
            {attendance.data?.map((row) => (
              <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>{row.employeeName}</span>
                <span className="capitalize">{row.status.replace('_', ' ')}</span>
                <span>
                  {row.checkIn ?? '—'}–{row.checkOut ?? '—'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canEmployees && (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <h2 className="font-semibold">Leave requests</h2>
          {canEmployeeCreate && (
            <form onSubmit={onLeave} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="grid gap-1 text-sm">
                Employee
                <NativeSelect
                  required
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                >
                  <option value="">Choose employee</option>
                  {employees.data
                    ?.filter((e) => e.status === 'active')
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.code} · {e.name}
                      </option>
                    ))}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-sm">
                Type
                <NativeSelect value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
                  {settings.data?.leaveTypes
                    .filter((x) => x.active)
                    .map((x) => (
                      <option key={x.key} value={x.key}>
                        {x.label}
                      </option>
                    ))}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-sm">
                From
                <Input
                  type="date"
                  required
                  value={leaveFrom}
                  onChange={(e) => setLeaveFrom(e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-sm">
                To
                <Input
                  type="date"
                  required
                  value={leaveTo}
                  onChange={(e) => setLeaveTo(e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Reason
                <Input
                  required
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                />
              </label>
              <Button type="submit" disabled={createLeave.isPending || !employeeId}>
                Submit leave
              </Button>
            </form>
          )}
          <div className="space-y-2">
            {leaves.data?.map((leave) => (
              <article
                key={leave.id}
                className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3"
              >
                <div>
                  <p className="font-medium">
                    {leave.employeeName} · {leave.leaveType} · {leave.days} day(s)
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {leave.fromDate} – {leave.toDate} · {leave.reason} ·{' '}
                    <span className="capitalize">{leave.status}</span>
                  </p>
                  {leave.decisionNote && (
                    <p className="text-xs text-muted-foreground">{leave.decisionNote}</p>
                  )}
                </div>
                {canLeaveApprove && leave.status === 'submitted' && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        leaveAction.mutate({
                          id: leave.id,
                          action: 'approve',
                          expectedUpdatedAt: leave.updatedAt,
                        })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        leaveAction.mutate({
                          id: leave.id,
                          action: 'return',
                          expectedUpdatedAt: leave.updatedAt,
                          note: 'Please update dates or reason',
                        })
                      }
                    >
                      Return
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        leaveAction.mutate({
                          id: leave.id,
                          action: 'reject',
                          expectedUpdatedAt: leave.updatedAt,
                          note: 'Not approved',
                        })
                      }
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {canSettingsEdit && (
        <form
          onSubmit={onSettings}
          className="space-y-3 rounded-xl border border-border bg-surface p-4"
        >
          <h2 className="font-semibold">Admin · leave types and demo entitlement defaults</h2>
          {leaveTypes.map((type, index) => (
            <div key={type.key} className="grid gap-2 sm:grid-cols-5">
              <Input
                value={type.key}
                onChange={(e) =>
                  setLeaveTypes((all) =>
                    all.map((row, i) => (i === index ? { ...row, key: e.target.value } : row)),
                  )
                }
              />
              <Input
                value={type.label}
                onChange={(e) =>
                  setLeaveTypes((all) =>
                    all.map((row, i) => (i === index ? { ...row, label: e.target.value } : row)),
                  )
                }
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={type.paid}
                  onChange={(e) =>
                    setLeaveTypes((all) =>
                      all.map((row, i) => (i === index ? { ...row, paid: e.target.checked } : row)),
                    )
                  }
                />{' '}
                Paid
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={type.active}
                  onChange={(e) =>
                    setLeaveTypes((all) =>
                      all.map((row, i) =>
                        i === index ? { ...row, active: e.target.checked } : row,
                      ),
                    )
                  }
                />{' '}
                Active
              </label>
              <label className="flex items-center gap-2 text-sm">
                Days/year{' '}
                <Input
                  type="number"
                  min={0}
                  max={365}
                  value={type.annualEntitlementDays}
                  onChange={(e) =>
                    setLeaveTypes((all) =>
                      all.map((row, i) =>
                        i === index
                          ? { ...row, annualEntitlementDays: Number(e.target.value) }
                          : row,
                      ),
                    )
                  }
                />
              </label>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Input
              placeholder="new-key"
              value={newType.key}
              onChange={(e) => setNewType((x) => ({ ...x, key: e.target.value }))}
            />
            <Input
              placeholder="New leave type"
              value={newType.label}
              onChange={(e) => setNewType((x) => ({ ...x, label: e.target.value }))}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (newType.key.trim() && newType.label.trim()) {
                  setLeaveTypes((x) => [...x, newType]);
                  setNewType({
                    key: '',
                    label: '',
                    paid: true,
                    annualEntitlementDays: 0,
                    active: true,
                  });
                }
              }}
            >
              Add type
            </Button>
            <Button type="submit" disabled={saveSettings.isPending}>
              Save leave settings
            </Button>
          </div>
        </form>
      )}
      {(createLeave.isError ||
        leaveAction.isError ||
        recordAttendance.isError ||
        saveSettings.isError) && (
        <p role="alert" className="text-sm text-danger">
          {createLeave.error?.message ??
            leaveAction.error?.message ??
            recordAttendance.error?.message ??
            saveSettings.error?.message}
        </p>
      )}
    </div>
  );
}
