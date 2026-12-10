# Phase 12 user guide: Purchase orders

A **purchase order** (PO) tells a vendor what to supply, at what price, and when. Purchase makes it from approved indents (or from lines awarded on an RFQ), the software works out GST and checks it against the project budget, the Director approves it, and Purchase sends it to the vendor and follows up delivery.

## Who can do what (default roles)

| Role          | Purchase orders                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Purchase      | See, start, edit, submit, withdraw, send, record acceptance, change delivery date, revise, close, cancel, delete drafts, export |
| Director      | See, approve, return to draft, reject, export                                                                                   |
| Finance       | See and export                                                                                                                  |
| Stores        | See                                                                                                                             |
| Everyone else | No access                                                                                                                       |

People see POs only for the projects assigned to them. Budget figures (budget, committed, remaining) show only to people who can see estimates; others see the order's amount and whether it is within budget. An Admin can change these rights on the Roles screen.

## Starting a purchase order

1. Open **Purchase > Purchase orders** (or the **Purchase orders** card on the Purchase page) and choose **New purchase order**.
2. Pick the project, the vendor, optionally a block, and the expected delivery date. Choose **Start purchase order**.
3. The delivery address (the project's site address), payment terms (from the vendor's credit period) and the standard terms are filled in for you. Change them with **Edit details**.

## Adding lines

- **Add from indent**: tick lines of approved indents. Each is copied for the quantity the indent still has open, at the indent's estimated rate; pick one GST rate for them (change any line afterwards). An indent line can never be ordered above its quantity.
- **Add from RFQ award**: lines awarded to this vendor on RFQs of this project. Each is copied at the awarded rate, discount and GST. Once a PO uses an award, that award can no longer be revoked.
- **Add line**: a line not on any indent (still checked against the budget).

Each line shows taxable amount, GST and total. Within the same state GST is split into **CGST and SGST**; when the vendor is in another state it is **IGST**. The vendor's state comes from the party master (state or GSTIN).

## Submitting and approval

The **Ready to submit?** box lists anything missing (vendor, rates, GST rate not in the list, the vendor's state). **Submit** gives the order its number, for example `PO/2026-27/0004`. If the order is over budget, write the reason; by default an over-budget order goes to the top approver (the Director). The approver chooses **Approve**, **Return to draft** (to fix, with a reason) or **Reject** (final, with a reason). Purchase can **Withdraw** an order until the first approval.

## Sending and following up

- **Send to vendor** records the date and how it was sent (e-mail, WhatsApp, by hand, courier, other). The software does not send it for you: use **Print** to print or save the order as a PDF.
- **Vendor accepted** records the vendor's acceptance.
- **Change delivery date** moves the expected delivery (with a reason; the history keeps every change). The list shows **Due soon** and **Overdue** orders; the **Overdue only** filter finds them.
- **Close** ends an order when nothing more is coming (with a reason). Receiving material against POs comes with the Stores phase.

## Revising and cancelling

**Revise** reopens an approved or sent order as the next revision (same number, shown as "Rev 1"); the approved version is kept under **Revisions**. Make the changes and submit it again for approval. **Cancel purchase order** (with a reason) cancels a numbered draft, an approved or a sent order. A draft that was never submitted can be deleted.

## Settings (Admin > Settings > Purchase)

- **When a purchase order is over budget**: needs the top approver (default), warn only, or cannot be submitted.
- **Due soon (days before delivery)**: default 3.
- **Standard purchase order terms**: copied onto each new order.
- **GST rates**: dated lists of the rates a PO line may use. The starting list (0%, 0.25%, 3%, 5%, 18%, 40% from 22-09-2025) is a demo default: verify with the company's CA before go-live. Add a new list from a future date when rates change.
