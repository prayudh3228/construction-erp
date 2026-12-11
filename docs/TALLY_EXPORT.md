# Tally export

Phase 22 provides editable ERP-to-Tally ledger mappings, balanced opening/trial-balance CSV imports, approved manual-journal XML and CSV exports, export batches that prevent duplicate journal export, and monthly balance reconciliation. Existing Phase 6 party import supports party CSV intake; map imported parties in the existing party master.

The default XML envelope is a demo adapter because no real anonymized Tally sample or version was supplied (Q3). The company name, voucher type, ledger names, source references and periods are editable in the Tally screen. Check the XML against an anonymized company sample and the installed Tally version before go-live. Amounts in exports are written with `toRupeeString()` from `@erp/shared` (two decimals, no grouping). Opening imports and reconciliation remain integer paise in the ERP.

The initial export contains approved manual journals only. Bills, payments, statutory returns and site fund settlements are not automatically posted as Tally vouchers; connect those after the ERP-to-Tally account mapping and posting policy are confirmed.
