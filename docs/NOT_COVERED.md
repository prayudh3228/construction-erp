# Rules the software does not cover

This list grows as compliance phases are built (TDS, GST, payroll, labour law). Nothing is excluded yet.

- Known limits of sign-in protection: someone who knows a username can keep that account locked (5 tries every 15 minutes) from changing addresses; per-address throttling slows this but cannot stop a distributed attempt. Accounts whose password hash predates a cost increase answer slightly faster until their next sign-in. Sign-in events are recorded in the audit log (Phase 4).
- Tax rates, thresholds and due dates are seeded as defaults only and must be verified with the company's CA before go-live.
- Audit log tamper-resistance: the database refuses changes and deletes through its trigger, but the database owner account (or a superuser) can still drop the trigger. Running the application with a database account that does not own the tables, off-site log shipping and retention rules are for Phase 34 (hardening).
- Viewing ordinary lists is not recorded in the audit log (A70); only sensitive data views, exports and changes are.
- Company profile numbers (GSTIN, PAN, TAN, CIN) are checked for format and the GSTIN check digit only, not against the government registers.
- Cost codes and blocks have no bulk import yet; the company's list is entered on screen or loaded by a one-off script at go-live (Q8).
- Party GSTINs, PANs and bank accounts are checked for format only, not against the GST portal, the income-tax PAN register or the bank (no penny-drop check). Opening balances and bill-wise opening entries come with Tally integration (Phase 22). The party export leaves out bank details; there is no bank-details export yet.
- TDS categories on parties are labels only; rates, thresholds, lower-deduction certificates and the 2025 Act's section numbers come in Phase 19 (verify with the company's CA).
- On the phone, any failed refresh of the profile (including a server error, not only no signal) falls back to the saved offline copy until its absolute expiry. Phase 28 (sync engine) separates "offline" from "server refused".
- Phone sign-out without signal wipes the phone at once, but the server session then ends only by its timeout (idle or absolute); there is no retry of the sign-out later. Phase 28 (sync engine) adds a retry queue.
- Uploaded files are checked by type, size and first bytes only; there is no virus scan, and files are kept on the API server's disk (a named volume in Compose) without off-site backup. Object storage, scanning and backups are for Phase 34 (hardening). Downloads are not recorded in the audit log (A102).
- A BOQ import reads the first sheet's values, not Excel formulas or merged-cell layouts beyond the header search; amounts are always quantity times rate.
- Schedules (Phase 9) have no task links, critical path, working calendar, holidays or resource levelling, and no import from MS Project or Primavera; alerts are on screen only (no e-mail, SMS or phone notifications). Site daily progress against the schedule comes in Phase 27.
- Purchase orders (Phase 12) have no HSN/SAC codes, reverse charge, TDS/TCS, freight as a separate charge or rounding to the rupee, and are not e-mailed, WhatsApped or turned into PDF files by the software (Print uses the browser). Receipts against PO lines come with Stores (Phase 13) and vendor bills with Phase 16; until then a closed PO commits its full amount.
