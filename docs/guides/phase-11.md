# Phase 11 user guide: RFQs and quotes

An **RFQ** (request for quotation) asks vendors to quote for material that an approved indent needs. Purchase records the quotes as they come in; the software works out each quote's **landed cost** (what the material really costs at site), compares the vendors line by line in a **comparative statement**, and Purchase or the Director **awards** each line. Awarded lines are what purchase orders will be made from (Phase 12).

## Who can do what (default roles)

| Role          | RFQs                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| Purchase      | See, start, edit and send RFQs, invite vendors, enter quotes, award, revoke, cancel, delete drafts, export |
| Director      | See, award (including to a vendor that is not the lowest), revoke an award, export                         |
| Everyone else | No access                                                                                                  |

People see RFQs only for the projects assigned to them. An Admin can change these rights on the Roles screen.

## Starting an RFQ

1. Open **Purchase > RFQs and quotes** (or the **RFQs and quotes** card on the Purchase page) and choose **New RFQ**.
2. Pick the project, give a title and the date quotes are due, and optionally the terms for vendors (delivery place, what prices include).
3. Tick the indent lines to ask for. Only lines of **approved** indents that are not already on another RFQ are offered. The RFQ asks for the indent's quantity.
4. Tick the vendors to invite (active vendors from the party master). Choose **Start RFQ**.

While it is a draft you can add or remove lines and vendors (**Add lines**, **Invite vendors**, the bin buttons) and change the details. The **Before sending** box lists anything missing.

## Sending for quotes

Choose **Send for quotes**. The RFQ gets its number, for example `RFQ/2026-27/0003`, and its lines are fixed. The software does not e-mail or print the RFQ: send it to vendors as you do today. More vendors can still be invited while quotes are coming in. A draft never sent can be deleted; a sent RFQ is cancelled with a reason instead.

## Entering a quote

For each vendor choose **Enter quote of …** and fill in:

- the vendor's quote number and date, and the date it is **valid until**;
- for each line, the **rate** per unit, the **discount %** and the **GST %** (leave the rate blank for a line the vendor did not quote);
- **freight** and **other charges** for the whole quote, delivery days, payment terms and remarks.

**Revise quote of …** changes a quote (the audit log keeps the earlier figures); the bin button deletes it.

## The comparative statement

For each line and vendor the statement shows the **landed cost per unit** and for the whole line:

> landed cost = quantity × rate, less discount, plus the line's share of freight and other charges (split by the lines' amounts), plus GST if GST counts.

Example: 10 cum at ₹5,500 less 2% is ₹53,900; with ₹2,496 of freight shared over two lines, this line's share is ₹2,156, so the landed cost without GST is ₹56,056 (₹5,605.60 a cum). With GST at 18% it would be ₹66,146.08.

Whether GST counts is set in **Admin > Settings > Purchase**. The default, **by project type**, leaves GST out on contract projects (the company normally claims the input credit) and includes it on development projects (where it normally cannot). Check this with the company's CA before go-live.

The cheapest valid quote on each line is marked **Lowest**. A quote whose valid-until date has passed is struck through and cannot be chosen. **Whole RFQ** at the bottom ranks vendors who quoted every line. **Export comparison** downloads the statement as a CSV file.

## Awarding

Choose **Award**. For each line pick the vendor (the lowest is chosen for you) or **Do not award this line**.

- Only the **Director** can award a line to a vendor that is **not the lowest**, and gives a reason for that line, for example faster delivery or better payment terms. Purchase sees those vendors marked "Director only" and asks the Director to award the RFQ.
- If fewer valid quotes came in than the company asks for (3 by default, set in **Admin > Settings > Purchase**), write an **award note** saying why that is enough.

After the award the quotes are locked and the **Award** section shows who got each line, at what landed cost, and the reasons. Lines that were not awarded are free to go on a new RFQ.

**Revoke award** (with a reason) takes the RFQ back to comparing quotes so quotes can be revised and it can be awarded again. It is refused if a line that was not awarded has since been put on another RFQ. To cancel an awarded RFQ, revoke the award first. **Cancel RFQ** (with a reason) frees all its lines.

An indent cannot be cancelled while its lines are on an RFQ that is a draft, out for quotes, or awarded for those lines.

## Not in this phase

- E-mailing or printing RFQs to vendors, and vendors entering their own quotes.
- Purchase orders from awards (Phase 12).
