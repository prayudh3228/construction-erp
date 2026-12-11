# Stock issues and transfers

## Issue material

Open **Stores → Issues and transfers**. Choose a location and an item with available stock, enter the quantity, issue date, recipient and purpose, then save the draft. A Stores approver can post the issue. Posting checks the live balance while holding a lock on the source location, then writes a negative movement to the append-only stock ledger.

## Transfer between locations

Choose a source and destination location in the same project, select available stock, enter a quantity, date and reason, then save the draft. Posting locks both locations in a stable order, rechecks source stock and writes matching outgoing and incoming ledger entries in one transaction. Transfers do not change the project's total stock.

Drafts can only be posted once. Posted documents and ledger movements are immutable. A correction is made with a later compensating movement. Stores users see item names and quantities, never PO rates.
