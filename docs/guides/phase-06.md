# Phase 6 user guide: party master

The party master is the one list of everyone the company deals with: material suppliers, sub-contractors, consultants, hire companies, contract clients and flat buyers. Later screens (purchase orders, bills, payments, sales) pick parties from here, so each party is entered once. Open it from the **Accounts and finance** or **Purchase** page.

## Who can do what (default roles)

| Role     | Party master                             | Bank details              |
| -------- | ---------------------------------------- | ------------------------- |
| Finance  | View, add, change, merge, delete, export | View, add, change, export |
| Purchase | View, add, change, export                | No access                 |
| Director | View, export                             | View, export              |

An Admin can change this on the Roles screen.

## Groups

Parties sit in groups, as in Tally. The two Tally primary groups, **Sundry Creditors** (people the company pays) and **Sundry Debtors** (people who pay the company), are always there. Add your own groups under them, for example _Sundry Creditors / Material Suppliers_, up to four levels. A group can be renamed or switched off; it can be deleted only while it is empty.

## Adding a party

- **Tally ledger name**: the name used in Tally and on our screens. It must be unique.
- **Legal name**: as on the GST registration or PAN; it goes on documents.
- **Group**, and whether the party is a **creditor**, a **debtor** or both (a party in a Sundry Creditors group must be a creditor, and so on).
- **Constitution**, **GST registration**, **GSTIN** and **PAN**. A valid GSTIN fills the PAN and state for you. A GSTIN that fails its check, or does not match the PAN or state, is refused.
- Address, contact person, phone, email, **credit period** in days and **TDS category**. The TDS categories are a starting list: verify them with the company's CA before go-live.

## Duplicates

While you type, the form looks for parties that may be the same one:

- **Same Tally ledger name or same GSTIN**: you cannot save. Use the existing party, or merge.
- **Same PAN, phone, email, bank account or a very similar name** (for example "M/s Sharma & Sons Pvt Ltd" and "Sharma and Sons Private Limited"): you are shown the matches and can still save if it really is a different party. That choice is recorded in the audit log.

## Switching off, deleting and merging

- **Switch off** a party you no longer use, with a reason. It stays in history and lists but is not offered on new records. You can switch it on again.
- **Delete** works only for a party nothing points at (no project, no bank account, nothing merged into it).
- **Merge** folds a duplicate into the party you keep: projects that named the duplicate now name the kept party, and the duplicate is switched off for good with a note saying where it went. Merging cannot be undone. The duplicate's bank accounts are switched off and stay with it; add them to the kept party if they are still right.

## Bank details

Bank details are sensitive. Only roles with the bank-details permission see the **Bank accounts** tab. Numbers are shown masked (XXXXXXXX1234); **Show number** reveals one, and each time it is recorded in the audit log. An account number cannot be edited: add the new account and switch the old one off, so every change of bank details can be traced. One active account is the primary one.

## Importing from Excel

1. **Download template** (it opens in Excel), or use your own file with a header row such as _Tally ledger name, Legal name, Group, GSTIN, PAN_.
2. **Import** and choose the .xlsx or .csv file (up to 500 rows; split bigger lists).
3. The software checks every row and shows a report: ready, error (with the reason) or possible duplicate.
4. Fix errors in the file and choose it again: nothing is saved while any row has an error. Tick **Import anyway** on possible duplicates you want, then **Import**.

Blank cells are filled sensibly: the constitution from the PAN, the GST registration from whether there is a GSTIN, and creditor/debtor from the group. **Export CSV** gives the list in the same layout (without bank details), so it can be corrected and imported again.

## Project clients

On a project's details, **Client (party master)** links the project to a debtor party. The free-text client name stays available for clients not yet in the party master.
