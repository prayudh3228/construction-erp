# Phase 2d user guide: signing in on the phone

## For everyone

- Open the app and sign in with the same **username (or email) and password** as on the web.
- If you use **two-factor sign-in**, the phone asks for the 6-digit code from your authenticator app. Lost the app? Tap **Use a recovery code instead** and type one of the codes you saved.
- If an admin gave you a **temporary password**, the phone asks you to choose your own before anything else. This signs you out on every other device.
- **Admin, Director and Finance** must set up two-factor sign-in **on the web first** (sign in on a computer, scan the QR code with your phone, save the recovery codes). Then sign in on the phone again.
- The phone **stays signed in** between launches for up to 7 days without use (30 days at most), then asks again.
- **No signal on site?** The app still opens with your saved sign-in and says so on the More tab. It checks with the server as soon as the phone is back online. If you have left the company or your sign-in has ended, the phone signs out then.
- **Sign out** (More tab) wipes your sign-in from the phone, so the next person on a shared phone starts clean.

Your sign-in is kept in the phone's secure store (Keychain on iPhone, Keystore on Android). It is not copied to other phones or backups.

## For whoever runs the system

- The phone talks to the same API as the web, through nginx: `http(s)://<server>/api`.
- The address is fixed when the app is built: set `EXPO_PUBLIC_API_URL`, for example `EXPO_PUBLIC_API_URL=http://192.168.1.20:8080/api`. A real phone cannot use `localhost` (that is the phone itself); use the computer's address on the same Wi-Fi.
- To see the phone screens in a browser against the Docker stack, the browser export must be served from the same address as the API (or that address added to `CORS_ORIGIN`). In the browser export a reload signs out (there is no secure store there).
- A leaver deactivated on the web (Admin → Manage users) is signed out on the phone the next time it reaches the server.
