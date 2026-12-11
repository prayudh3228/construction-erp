# TDS settings

Company settings > TDS lets an Admin maintain the TDS categories used on party records and add dated rules for each category. A rule stores its section or table reference, normal rate, no-PAN rate, annual threshold, single-transaction threshold, effective date and a note.

Past rules are immutable. Admins can add a prospective version and remove a version only before it takes effect. Deactivating a category keeps historical party assignments but removes it from new party selection.

The installed rates and thresholds are illustrative demo values, not tax advice. Verify every category, rate, threshold, section reference, deduction base and PAN treatment with the company's CA before go-live. The Income Tax Department says transactions paid or credited on or after 1 April 2026 are governed by the Income-tax Act, 2025 and its corresponding withholding provisions; update the editable section references accordingly.

When Finance records an approved supplier payment as paid, the system applies the effective rule for the vendor category. It computes the base from bill taxable value excluding GST, tracks yearly vendor/category amounts for the aggregate threshold, chooses the no-PAN rate when the vendor has no PAN, saves the rule snapshot, and shows gross settled amount, TDS withheld and net cash paid. Bill allocations settle the gross amount.

Finance can open Finance > TDS register to review payment deductions by tax year and record a challan deposit. Deposits are append-only, need a seven-digit BSR code and five-digit serial number, and cannot exceed the undeposited register balance. The product does not create or file statutory TDS forms. The demo calculation triggers at payment completion; confirm the correct deduction timing and all rule details with the company's CA before go-live.
