# Phase 4 user guide: audit log and company settings

Admin now has two new screens: **Company settings** and **Audit log**. Both are on the Admin page.

## Audit log (Admin > Audit log)

- Lists who did what and when: sign-ins (and failed sign-ins), sign-outs, two-factor and password changes, changes to users, roles, project assignments and company settings. Later phases add their own events (bills, payments, approvals and so on).
- Entries cannot be changed or deleted, by anyone. The database refuses.
- Filter by date range (India time), action, area, or words in the person, item or summary. Newest first; **Load older** shows the next 50.
- Click an entry to see each changed field, before and after, plus the device and network address it came from. Passwords, codes and keys are never recorded.
- **Export CSV** downloads the filtered list (up to 50,000 rows) for Excel. The export is itself recorded.
- Failed sign-ins with an unknown username are recorded without the username, so a password typed into the wrong box is not kept.

## Company settings (Admin > Company settings)

### Company profile

Legal and trade name, address, state, PIN, GSTIN, PAN, TAN, CIN and contact details. The screen checks the formats, that the GSTIN's check character is right, that its first two digits match the chosen state, and that the PAN inside the GSTIN matches the PAN. Later phases print these on documents.

### Branding

Company name, product name and logo (PNG, JPEG, WebP or SVG, up to 256 KB). They show on the sign-in page, the sidebar and the phone app. With no logo, a placeholder is shown.

### Numbering

How each document is numbered, for example `PO/{FY}/{SEQ:4}` gives `PO/2026-27/0001`.

- Tokens: `{FY}` (2026-27), `{FYS}` (2627), `{PROJECT}` (the project code), `{SEQ:n}` (the running number, padded to n digits).
- **Restart** each financial year or never; **count** across the company or separately per project; **first number**.
- GST documents (sales invoices, debit and credit notes) are limited to 16 characters, which the screen checks against the longest possible number.
- Numbers never repeat and have no gaps: a number is taken only when the document saves. If you change a pattern and a number it produces was already used, that number is skipped.
- The series exist now; the documents that use them come in later phases (the screen shows which phase).

### Approval limits

Who must approve each kind of document, by amount. For example, an indent up to ₹5,00,000 is approved by Planning, and above that by the Director.

- **One approval**: the lowest level whose limit covers the amount approves. **Chain of approvals**: every level up to that one approves, in turn.
- Limits are dated. **Add limits** sets new ones from a date, so a document is always checked against the limits in force on its date. Limits already in force cannot be edited; add a new version instead. Future versions can be edited or deleted.
- **Try an amount** shows who would approve a given amount on a given date.
- The person who made a document cannot approve it, and one person approves only once in a chain.
- A role named in approval limits cannot be deleted or lose its Approve permission for that document.
- The starting limits are demo defaults. Please confirm them with the company (open question Q6).

### Sign-in

How long a session lasts before signing out: idle and absolute limits for the web and the phone. Empty boxes use the server defaults. Saving asks for your password and applies to sessions already open.

## Notes

- By default Admin can change company settings and the Director can look at them; both can read and export the audit log (see PERMISSIONS.md; still open question Q5). The server enforces this, not just the screen.
- Please send your current document number formats so the defaults can match (open question Q7).
