# Rules the software does not cover

This list grows as compliance phases are built (TDS, GST, payroll, labour law). Nothing is excluded yet.

- Known limits of sign-in protection: someone who knows a username can keep that account locked (5 tries every 15 minutes) from changing addresses; per-address throttling slows this but cannot stop a distributed attempt. Accounts whose password hash predates a cost increase answer slightly faster until their next sign-in. Sign-in events are recorded in the audit log (Phase 4).
- Tax rates, thresholds and due dates are seeded as defaults only and must be verified with the company's CA before go-live.
- Audit log tamper-resistance: the database refuses changes and deletes through its trigger, but the database owner account (or a superuser) can still drop the trigger. Running the application with a database account that does not own the tables, off-site log shipping and retention rules are for Phase 34 (hardening).
- Viewing ordinary lists is not recorded in the audit log (A70); only sensitive data views, exports and changes are.
- Company profile numbers (GSTIN, PAN, TAN, CIN) are checked for format and the GSTIN check digit only, not against the government registers.
- Cost codes and blocks have no bulk import yet; the company's list is entered on screen or loaded by a one-off script at go-live (Q8). Projects link to a client party only from Phase 6 (free-text client name until then).
