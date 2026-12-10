# Invoice scan

## Capture an invoice

Open **Accounts and finance → Invoice scan**. Choose the project and document folder, then select an invoice image or PDF. OCR runs in your browser; the original is saved to the project's document library. The first use may download OCR code and the selected language model from jsDelivr. Invoice bytes are not sent there.

The screen suggests an invoice number, date and total when it recognizes them. A scanned PDF is rendered page by page in the browser (up to 20 pages). Poor scans may return incomplete or incorrect text.

## Review and create a bill draft

Open a scan from the review queue and compare it with the original. Choose the supplier, confirm the invoice number and dates, enter the taxable amount and dated GST rate, and explain why the invoice has no purchase order. The total suggestion is informational; it does not fill the taxable amount.

Save the reviewed fields, then create a vendor bill draft. The normal vendor, duplicate invoice and dated GST checks run again. The Finance team can complete and submit the draft from Bills and payments.

OCR output is never verified automatically. Check all values against the supplier's invoice before creating or approving a bill.

## Admin: OCR language

In **Company settings → Invoice scan**, Admin can choose the default OCR language. The choice applies to future scans. English is the demo default.
