# Mobile site tools (Phase 29)

## Choose a site

Select the project on the Today tab before opening a site action. The phone uses that selected project for attendance, goods receipts, material issues, vouchers and photos.

## Receive goods, issue material and request site funds

Use the Today tiles to create a draft goods receipt from an open purchase order line, a draft material issue from available site stock, or a draft site fund request. These drafts are sent to the office for review. The app does not post stock or approve funds; the existing Stores and Finance permissions control those actions.

Goods receipts and material issues need a network connection. Quantities are validated by the server against order and stock balances. Enter voucher amounts in rupees; the app sends integer paise to the API.

## Capture photos

Choose Site voucher, Delivery challan or Progress photo, add an optional caption, then open the camera. The image is copied to app storage and queued before the app tries to upload it. It remains on this phone while offline and uploads when the signed-in account is online. The server saves it as a versioned project document in the Admin-managed folder list.

The Sync tab shows pending records. Keep the same account signed in and do not reset or share the phone while items are waiting. Local demo sign-in only keeps photos on that phone and does not send them to the company server.
