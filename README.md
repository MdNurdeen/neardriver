# NearDriver — Driver Help Network

A web app (PWA) where verified gig drivers (Uber, Lyft, DoorDash, taxi) can see
nearby drivers within a chosen radius (default 5 km) who are **available to
help**, see **what help each driver offers** (booster pack/cables, tow strap,
fuel, translation, general help), and post a request **with a cash offer**
(e.g. $20 for a boost). When a driver accepts, both drivers see each other's
exact live location and the helper drives to them.

## Privacy design (the core rule)

- Nobody's exact live location is ever shown on the map.
- Available drivers appear as an **approximate area** (a blurred circle), and
  only while they have "Available to help" switched on.
- Exact location is shared **only** between the two drivers in an accepted
  help request, and it expires when the request closes.
- This is enforced in the database rules (see `supabase-schema.sql`), not just
  hidden in the interface.

## Current state: demo build

`index.html` is a working front-end demo:

- Driver profile setup (saved on the phone)
- Map (Leaflet + OpenStreetMap, free) with approximate-area circles
- Real phone GPS for your own position
- Nearby driver list within 2/5/10/25 km, each showing the help they offer
- Profile: pick the help you can offer (booster, tow, fuel, translation…)
- Cash offer on every request; exact locations shared both ways on accept,
  helper marker moves toward you
- Full help-request flow: choose type → request sent → a driver accepts →
  exact-location notice + chat → resolved/cancelled
- Incoming-request simulation
- Installable to the Home Screen (manifest + service worker), opens full-screen

Demo drivers and the auto-accept are simulated until the backend is connected.

## Hosting on GitHub (free)

1. Create a GitHub repository, e.g. `neardriver`.
2. Upload these files to the repo root: `index.html`, `manifest.json`,
   `sw.js`, `icon.svg` (this README and the SQL file can go too).
3. Repo **Settings → Pages → Deploy from a branch → main / (root)**.
4. The app goes live at `https://<username>.github.io/neardriver/`.
5. Open that link on a phone → Share / menu → **Add to Home Screen**.

GitHub Pages hosts only the front end. Live accounts, locations and requests
need the backend below.

## Backend: Supabase (free tier)

1. Create a project at supabase.com.
2. In the SQL editor, run `supabase-schema.sql`.
3. Enable **Phone** auth (or email first, phone later) and Realtime on the
   `presence` and `help_requests` tables.
4. Put the project URL + anon key into the app config. The anon key is safe
   to ship in a public web app **only because** Row Level Security in the
   schema restricts every row; never ship the service-role key.

What the schema enforces:

- `profiles` — one row per driver; verification status set by an admin only.
- `presence` — approximate location (rounded) readable by verified drivers
  only while `available = true` and fresh (< 2 minutes old).
- `help_requests` — exact pickup location readable only by the requester and
  the driver who accepted; nobody else.
- `messages` — chat only between the two drivers on a request.

## Known web-app limits

- Location updates run only while the app is open (foreground). A driver who
  wants to be visible keeps NearDriver open while driving.
- iPhone push notifications work only after the app is added to the Home
  Screen (iOS 16.4+) and the driver allows notifications.
- If the pilot works, wrap the same code into a native app for background
  location and reliable push.

## Pilot plan

1. Recruit 30–50 Halifax drivers in person (airport lot, charging stations,
   driver groups). Verify each one manually at first.
2. Run it free for a month. Measure: requests made, accept rate, time to help.
3. Only then decide on charging (tow/mechanic partnerships, not drivers).

## Live backend

Supabase project `neardriver` (Canada Central, free plan), connected in `index.html` with the publishable key. Drivers join with email + password (no email confirmation step), turn on Available, and appear to nearby registered drivers at approximate locations with the help they offer. Requests carry a cash offer; on accept, exact locations and chat are shared only between the two drivers. Guest mode still shows demo drivers until a driver joins live.
