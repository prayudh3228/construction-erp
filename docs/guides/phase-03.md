# Phase 3 user guide: roles, permissions and projects

Everyone now sees only what their role allows. The full table of who may do what is in [PERMISSIONS.md](../PERMISSIONS.md).

## What people notice

- The sidebar (and the phone's More screen) shows only the departments your role can open. HR sees only HR; Admin sees only Admin; the Director sees everything.
- The project switcher (and the phone's site picker) lists only the projects assigned to you. Admin and Director see every project.
- Typing the address of a department you cannot open shows "You do not have access", and the server refuses the data anyway. A project you are not assigned to shows "not found".
- A change to your role, or to what your role may do, applies straight away on your next click; you are not signed out. If your role now requires two-factor sign-in, you are asked to set it up first.

## Roles (Admin > Roles and permissions)

- The list shows every role, whether it is built in, whether it sees all projects, whether it requires two-factor sign-in, and how many active people hold it.
- Open a role to change what it may do: tick the actions (View, Create, Edit, Approve, Delete, Export) for each module. A dash means the action does not exist for that module. Modules marked **Sensitive** (payroll, vendor bank details, tender pricing) are highlighted and the screen warns when you add them.
- **Sees all projects** gives the role every project without assigning them one by one. **Requires two-factor** makes everyone with the role use an authenticator app.
- Saving a change to access asks for **your own password**.
- **Add role** to make a new mix, for example a Finance clerk who can enter bills but not approve them. You can copy the permissions of an existing role and adjust them.
- **Delete** works only for roles you added and only when nobody holds them (leavers count, because their records keep their role).
- The screen stops you breaking the rules: Admin always keeps user and role management; Admin, Director and Finance always require two-factor; a role that can manage users or roles must require two-factor; you cannot take role management away from your own role, and you cannot add access to your own role (another admin has to).

## Projects for a person (Admin > Users > Projects…)

- Open the row menu of a user and choose **Projects…**, tick the projects they work on, and confirm with your password.
- For roles that see all projects the list does not matter now, but it is kept in case their role changes.

## Notes

- The default permissions are a starting point. Please review them with the company before go-live (open question Q5).
- Only the Users permission can give roles, and it can give any role, including Admin. Give it only to people trusted with all access.
- Who changed what will be recorded by the audit log in Phase 4.
