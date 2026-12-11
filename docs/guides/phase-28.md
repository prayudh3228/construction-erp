# Mobile sync and attendance (Phase 28)

The phone stores attendance check-in and check-out actions in an on-device SQLite queue before attempting the API. It sends queued actions in order when the network is available. Each action has a stable client mutation ID; if a response is lost, retrying the same ID returns the original accepted result without creating a second attendance change. Each employee can queue one check-in and one check-out per project and local date.

Attendance requires a signed-in account linked to an active employee record and access to the selected project. Offline actions remain on that device until the same account returns online. Do not share or reset the phone while entries are waiting. The phone's site choice and today's attendance summary are cached locally. Camera capture and mobile site actions are described in the Phase 29 guide.
