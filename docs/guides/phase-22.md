# Tally integration

Finance users with Tally access can open **Tally integration**. Admin or another user with Tally edit permission can map each active ERP chart account to the exact ledger name used in Tally. The migration starts with demo names copied from the Phase 17 chart; edit them before using an export.

Import a balanced opening balance or trial balance snapshot by entering one CSV row per ERP account: `ACCOUNT_CODE,DEBIT_RUPEES,CREDIT_RUPEES`. Amounts are entered as rupee strings and converted to integer paise in the ERP. Use a unique source reference for each import. The original source name, date, reference and balance rows are retained.

The reconciliation view compares a selected imported snapshot with the previous imported snapshot plus approved manual journal movements in the ERP. It shows ledger-level differences for review. It does not reconcile vendor bills, payments or site funds yet.

To export, select the period and the target company and voucher type. The system includes approved manual journals whose accounts have active Tally mappings. It creates XML and CSV files and records every included journal. A journal can be exported only once. This demo XML envelope must be checked against an anonymized sample from the company's Tally version before go-live. No direct connection to Tally is made.
