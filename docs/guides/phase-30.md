# Sales (Phase 30)

## Development projects

Sales screens only show development projects you are assigned to (Admin and Director can see all). Project GST state must be set before an invoice can be issued.

## Leads and units

Add enquiries with contact details, source, expected budget and notes. Change the lead stage as the conversation progresses. Add units with a code, Admin-configured unit type, area and agreed price. Prices are saved in integer paise and treated as the pre-GST value.

## Bookings

Create a booking draft for an available unit and buyer. The agreed price is the taxable base before GST. An authorized approver confirms it; confirmation reserves the unit. An approver can cancel a booking only when no collection has been recorded.

## Invoices and collections

Issue one tax invoice for a confirmed booking. Choose the buyer state and a GST rate in force on the invoice date from the Admin-managed dated rate list. The API uses the project and buyer states to split CGST/SGST or IGST, validates an optional buyer GSTIN and freezes the invoice totals. Verify GST treatment and invoice wording with the company CA before go-live.

Record collections against the booking. Before an invoice exists, the maximum is the agreed base value; after invoicing, the maximum is the invoice total. Collections and issued invoices cannot be edited or deleted. Payment schedules, refunds, credit notes and statutory filings are not included in this demo.

## Admin settings

Admin > Company settings > Sales defaults edits lead sources, unit types and collection methods. Admin > Company settings > Numbering edits booking and invoice number formats. GST rates are maintained in the dated Purchase GST settings and are shared with purchase-order rate validation.
