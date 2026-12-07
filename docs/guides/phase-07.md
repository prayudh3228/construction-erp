# Phase 7 user guide: project intake, documents and BOQ

Phase 7 covers the start of every job: an enquiry or tender comes in, the Director decides whether to take it on, and an approved one becomes a planned project with its papers already filed. Every project gets a document store with folders and versions, and a bill of quantities (BOQ) imported from Excel.

## Who can do what (default roles)

| Role          | Intake and documents                            | BOQ                                                         |
| ------------- | ----------------------------------------------- | ----------------------------------------------------------- |
| Planning      | Record and edit intakes, upload, rename, delete | Import, edit lines, see and change rates, export with rates |
| Director      | See everything, decide intakes                  | See, approve, see rates (each look is recorded), export     |
| Site, Sales   | See and download files of their projects        | See quantities, no rates                                    |
| Everyone else | No access                                       | No access                                                   |

Rates and amounts in a BOQ are **tender pricing**, which is sensitive: only people with tender pricing rights see them, and each time someone shows them it is written in the audit log. An Admin can change these rights on the Roles screen.

## Project intake

Open it from the **Planning** page (**Open project intake**).

1. **New intake**: write down the title, contract or development, where it came from (tender, client enquiry, referral, repeat client, own land, joint development), the date received and the due date, the city and site, the client (pick one from the party master, or type a name), the contact, an estimated value and dates, and the scope. It gets a number such as INT/2026-27/0001.
2. **Papers**: attach the tender documents, drawings or letters on the intake's **Papers** tab.
3. **Decision**: the Director approves or declines. Declining needs a reason. A declined intake can be reopened (also with a reason).
4. **Make project**: once approved, Planning clicks **Make project**, gives a project code (it goes into document numbers and never changes), and the intake becomes a **planned** project. Its papers move into the project's **Tender and intake** folder. This happens once; after that the intake is read-only and the project cannot be deleted.

Open or declined intakes without papers can be deleted. The list can be exported to Excel (CSV).

## Project documents

Every project has a **Documents** tab with folders. New projects start with the company's default folders: Tender and intake, Contract and agreements, Drawings, BOQ and estimates, Approvals and permits, Correspondence, Site photos. Folders can be added (three levels deep), renamed, moved and deleted while empty.

- **Upload file**: choose the file and the folder; the title defaults to the file name. Allowed types: PDF, images (JPG, PNG, WebP, HEIC, TIFF), drawings (DWG, DXF), Word, Excel, PowerPoint, CSV, text and ZIP, up to the company's size limit (100 MB at most). The file is checked by its contents, not only its name. A file with the same contents as another one in the project is saved, with a note saying so.
- **New version**: upload a newer copy of the same document (for example a revised drawing). Older versions stay and can be downloaded; they can never be changed or removed.
- **Rename or move** a file to another folder.
- **Delete** puts the file in **Deleted files** (seen by those who may delete), from where it can be restored. A folder holding deleted files cannot be deleted.
- **Search** looks through titles and file names of the whole project.

Admins set the default folders and the size limit under **Admin > Company settings > Documents**.

## BOQ

Every project has a **BOQ** tab. A BOQ comes in revisions: R0, R1, R2 and so on.

1. **Import from Excel**: choose an .xlsx or .csv file (use **Download template** for the right columns: Item no, Description, Unit, Quantity, Rate, Amount, Cost code). Common column names (Qty, UOM, Unit rate, Total) are recognised, and the header row may sit below a title block. Lines without a unit and quantity become headings. Nothing is saved until you have seen the check and click **Import**. Errors (a missing quantity, an unknown cost code) must be fixed in the file; warnings (an amount that differs from quantity times rate by more than ₹1) are shown but do not stop the import. Amounts are always worked out as quantity times rate.
2. The imported BOQ is a **draft**. Lines can be edited, or the whole draft replaced by importing again.
3. The Director **approves** the draft. It becomes the current BOQ and can no longer be changed.
4. For changes later, **New revision** copies the current BOQ into the next draft (R1). When R1 is approved, R0 is marked superseded but kept.

Only one draft exists at a time. Someone without tender pricing rights can import only sheets without rates, and cannot replace a draft that already has rates. **Export CSV** gives the quantities; **Export with rates** (tender pricing export) adds rates and amounts and is recorded in the audit log.

## Things to confirm with the company

- The default folder list and whether more intake details are needed (Q10).
- Who may approve intakes and BOQs; today it is the Director (Q5).
