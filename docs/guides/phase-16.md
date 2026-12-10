# Vendor bills and payments

## Register a vendor bill

Use **Accounts and finance > Bills and payments**. Select the project, supplier invoice number, invoice date and due date. For a PO-backed invoice, choose the issued purchase order and one or more lines from posted goods receipts. The system copies the PO description, unit, rate and GST rate, calculates the paise totals, and checks that accepted quantities have not already been billed. For overheads that have no PO, choose the supplier, enter the line and GST rate, and give a reason.

Draft bills can be edited. Submit when the supplier invoice and match are complete. Admin maintains the dated GST rate list and bill approval limits in settings. An approver can approve a step or return the bill for changes. Returning a bill releases its receipt quantity until it is submitted again.

## Prepare a payment

On the Payments tab, choose an approved bill with an outstanding balance. A voucher can allocate to several bills for the same project and supplier. Each allocation is checked against the current bill balance. Submit the voucher for the dated payment approval route. After approval, Finance records that the transfer or other payment method was completed; the application does not initiate the bank transaction.

The voucher can be returned for changes while it is pending. Draft vouchers can be edited. A posted payment updates each bill's paid and outstanding amounts in the same transaction.

Supplier bill registration and payment allocation are operational records. TDS and GST returns are handled in Phases 19 and 20, journals in Phase 17, and bank reconciliation/opening balances in Phase 22. Demo approval limits and numbering should be reviewed with the company and its CA before go-live.
