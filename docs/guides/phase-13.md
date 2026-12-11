# Goods receipts and stock

## Record a delivery

Open **Stores → Goods receipts** and choose an issued purchase order line. The screen shows the project, PO number, item, unit and remaining quantity due. Choose a stock location, enter the delivery date and supplier delivery note, then enter received, accepted and rejected quantities. Accepted and rejected quantities must add up to the quantity received. A rejection needs a reason.

Saving creates a draft receipt. A user with stock approval access can post it after checking the delivery. Posting reserves the remaining PO quantity and records the accepted quantity in the stock ledger. Rejected and unaccepted quantities do not increase stock. A posted receipt is a permanent record.

## Locations and balances

Users with stock create access can add a location to a project. Stock on hand is shown by item, unit and location. Stores users see item and quantity details only; PO rates and receipt costs are not included in the Stores API views.

## Demo setup

Development data includes a sample stock location and posted receipt. Numbering follows the editable Goods Receipt numbering series. Replace sample materials and defaults with company-approved values before go-live; tax and financial defaults should be verified with the company's CA before go-live.
