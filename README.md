# SaaS Starter (Angular + NestJS)

[![CI](https://github.com/armansargsyan/saas-starter-angular-nestjs/actions/workflows/ci.yml/badge.svg)](https://github.com/armansargsyan/saas-starter-angular-nestjs/actions/workflows/ci.yml)

![Free → Pro upgrade: hit the link limit, pay with Stripe, plan upgraded instantly](docs/demo.gif)

[![Demo video](https://img.youtube.com/vi/-3v9RW4kzLg/maxresdefault.jpg)](https://youtu.be/-3v9RW4kzLg)

Live demo: https://saas-starter-demo-as.web.app

A production-style SaaS starter: auth, roles, Stripe subscriptions, teams and an admin panel, all working end to end. Its demo app is a link shortener with click analytics.

**Live demo:** [saas-starter-demo-as.web.app](https://saas-starter-demo-as.web.app). Click "Try the live demo" (one click, no sign-up), or sign up and upgrade with the Stripe test card `4242 4242 4242 4242` (any future expiry, any CVC). Everything runs in Stripe test mode, so no real payments are made. To run it yourself, see [Quick start](#quick-start).

![Landing page](docs/screenshots/landing.png)

## Screenshots

| Dashboard                                                      | Link analytics                                                                           |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ![Links dashboard](docs/screenshots/dashboard.png)             | ![Analytics for one link](docs/screenshots/analytics.png)                                |
| **Billing** (team on the Team plan)                            | **Admin panel**                                                                          |
| ![Billing page](docs/screenshots/billing.png)                  | ![Admin panel](docs/screenshots/admin.png)                                               |
| **Dark mode**                                                  | **Mobile (390px)**                                                                       |
| ![Analytics in dark mode](docs/screenshots/analytics-dark.png) | <img src="docs/screenshots/dashboard-mobile.png" alt="Dashboard on a phone" width="260"> |

Screenshots are generated from the seeded demo data against the local emulators. For the admin shot, a few sample customers and subscriptions were added by hand.

## Features

- **Auth:** email/password with verification and password reset, and Google sign-in (Firebase Auth). Every api route needs an ID token unless it's marked public.
- **Roles:** `admin` from a Firebase custom claim, set only server-side (`npx nx grant-admin api -- <email>`).
- **Plans and limits:** Free, Pro and Team, defined once in `libs/shared` and enforced by the api in a transaction.
- **Stripe billing (test mode):** Checkout, customer portal and invoices. The plan comes only from signature-verified webhooks.
- **Teams:** owner/admin/member roles, invites by email (Resend) or by link (only a hash of the token is stored), a workspace switcher, and seats limited by the plan.
- **Link shortener:** custom or random codes, and 302 redirects that record the referrer host, country and device (never the IP). Bots are counted separately, and clicks pre-aggregated per day.
- **Analytics:** clicks per day (an accessible chart, with a table view), top referrers and countries, and devices over 7, 30 or 90 days.
- **Admin panel:**
  - MRR, live subscriptions and signups per day.
  - User search, ban/unban, and impersonation (read-only, 30 minutes).
  - Every ban, unban and impersonation is audit-logged.
- **Account settings:** profile and theme, and account deletion (needs a recent sign-in; cancels the subscriptions and deletes the data).
- **Demo account:** one-click "Try the live demo" with 90 days of seeded analytics. It's locked down so a shared account can't be abused.
- **Polish:**
  - Works from 375px up, with light and dark themes.
  - Loading, empty and error states on every page.
  - Audited by hand with axe (WCAG A/AA, no violations) and for visible keyboard focus.
  - Bundle budgets enforced in the build.

## Architecture

```mermaid
flowchart LR
  browser["Browser<br/>Angular 22 (zoneless, signals)"]
  subgraph firebase["Firebase / Google Cloud"]
    hosting["Firebase Hosting<br/>static app + rewrites"]
    run["Cloud Run<br/>NestJS 11 api"]
    auth["Firebase Auth"]
    firestore[("Firestore")]
    secrets["Secret Manager"]
  end
  stripe["Stripe<br/>(test mode)"]

  browser -- "app, /api/**, /r/**" --> hosting
  hosting -- "/api/**, /r/** (same origin)" --> run
  browser -- "sign-in (ID tokens)" --> auth
  run -- "verify tokens, custom claims (Admin SDK)" --> auth
  run -- "all reads and writes (rules deny clients)" --> firestore
  run -- "Checkout, portal, invoices" --> stripe
  stripe -- "signed webhooks" --> run
  secrets -. "Stripe keys" .-> run
```

- **One origin:** Hosting serves the Angular build and rewrites `/api/**` and short links (`/r/**`) to Cloud Run, so there's no CORS.
- **The api owns all data:** Firestore rules deny every client read and write. The web app talks only to the api and to Firebase Auth.
- **Shared contracts:** request/response types, plans and error codes live in `libs/shared`, used by both apps. Nx module-boundary rules stop the apps importing each other.
- **Swappable providers:** Firebase Admin and Stripe sit behind injectable interfaces, so tests run without the network.

The data model, plan enforcement and Stripe design are in [docs/PLAN.md](docs/PLAN.md).

### Stripe flow

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web app
  participant A as api (Cloud Run)
  participant S as Stripe
  participant F as Firestore

  U->>W: Upgrade to Pro
  W->>A: POST /api/billing/checkout { workspaceId, plan }
  A->>A: caller owns the workspace, no live subscription
  A->>S: create customer (once) + Checkout Session
  A-->>W: { url }
  W->>S: redirect to Stripe Checkout
  U->>S: pay with 4242 4242 4242 4242
  S-->>W: redirect back to /billing
  S->>A: webhook (checkout.session.completed, customer.subscription.*)
  A->>A: verify Stripe-Signature against the raw body, skip duplicate event ids
  A->>S: re-fetch the subscription (never trust the event payload)
  A->>F: write workspace.plan + subscriptions/{id}
  W->>A: GET /api/usage, /api/billing/subscription
  A-->>W: Pro plan, unlimited links
```

The client never sets the plan. The api enforces limits from the record the webhook wrote. Upgrading from Free goes through Checkout, and the customer portal handles cancellation and payment methods.

## Quick start

Requires Node 24, the [Firebase CLI](https://firebase.google.com/docs/cli) and Java 21+ (for the emulators). No Stripe account is needed to look around, and nothing reaches a real Firebase project: with the emulator hosts set, the project id only names the emulators' data.

```sh
npm ci
cp .env.example .env
```

Fill in `.env` for the emulators (every value here is a local placeholder):

```sh
APP_URL=http://localhost:4200
FIREBASE_PROJECT_ID=demo-saas-starter           # the id in .firebaserc
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
DEMO_ENABLED=true
# Billing needs real test-mode values (see "Stripe test mode" below); for
# browsing, any well-formed placeholders let the api boot:
STRIPE_SECRET_KEY=sk_test_placeholder
STRIPE_WEBHOOK_SECRET=whsec_placeholder
STRIPE_PRICE_PRO=price_placeholder_pro
STRIPE_PRICE_TEAM=price_placeholder_team
```

Then, in three terminals:

```sh
npm run emulators                       # Auth :9099, Firestore :8080, UI :4000
npm run firebase:web-config:emulator && npx nx seed-demo api   # demo account + data
npm start                               # api :3000, web http://localhost:4200
```

Open http://localhost:4200 and click **Try the live demo**, or sign up with any email. Short links (`/r/<code>`) work too: the dev server proxies them to the api.

- **Verification emails** go through Firebase's emulator (unless Resend is set up in `.env`): it doesn't send them, it lists their links (see [Firebase](#firebase)).
- **Admin:** verify your email first, then run `npx nx grant-admin api -- <your email>` and sign in again.
- **Emulator data isn't kept:** after restarting `npm run emulators`, run `npx nx seed-demo api` again.

### Stripe test mode

Billing needs a free Stripe account in **test mode** and the [Stripe CLI](https://docs.stripe.com/stripe-cli). The setup (prices, webhook forwarding) is under [Billing](#billing-stripe-test-mode-only). Then pay at checkout with:

| Card number           | What happens                      |
| --------------------- | --------------------------------- |
| `4242 4242 4242 4242` | Succeeds                          |
| `4000 0025 0000 3155` | Asks for 3D Secure authentication |
| `4000 0000 0000 9995` | Declined (insufficient funds)     |

Use any future expiry date, any CVC and any postal code. The api refuses live keys (`sk_live_…`) at startup.

## Tests and checks

```sh
npx nx run-many -t lint test build     # everything
npx nx test-firestore api              # repository specs against the Firestore emulator
npx nx format:check
```

CI (`.github/workflows/ci.yml`) runs on pull requests and on pushes to `main`: `nx affected -t lint test build`, the format check, and the Firestore emulator specs.

- **web:** Vitest + TestBed (zoneless), with fake Auth and `HttpTestingController`.
- **api:** Vitest + `@nestjs/testing`. The e2e specs boot the real Nest app over HTTP with fake providers, and the repository specs run against the Firestore emulator.
- **shared:** plain Vitest.
- External services (Firebase, Stripe) are always mocked: no test touches the network.

## Stack

- **Nx 24** monorepo (npm, integrated layout)
- **web** (`apps/web`): Angular 22 (standalone, signals, zoneless, esbuild), Tailwind v4, spartan/ui
- **api** (`apps/api`): NestJS 11 (native ES modules), Firebase Admin, Stripe
- **shared** (`libs/shared`): types, plans, DTO schemas (zod) and error codes shared by both apps
- **Infra:** Firebase Hosting, Cloud Run, Firestore, Firebase Auth, Secret Manager, Cloud Build
- **Tests:** Vitest everywhere

## Reference

### Firebase

Requires the [Firebase CLI](https://firebase.google.com/docs/cli) (`firebase login`) and Java 21+ for the emulators.
`.firebaserc` names `demo-saas-starter`, an emulator-only project: the `demo-` prefix keeps the emulators fully offline, and it means a fresh clone can never reach a real Firebase project by accident. Commands for a real project take its id explicitly (`PROJECT_ID=…` for `scripts/deploy.sh` and the web config below, `FIREBASE_PROJECT_ID` for the api and its scripts). Firestore lives in `europe-west1`.

```sh
PROJECT_ID=<your-project-id> npm run firebase:web-config   # the real project's public web config for local dev (gitignored; POSIX shell, so on Windows use WSL or Git Bash)
npm run emulators             # Auth :9099, Firestore :8080, emulator UI :4000
```

The web app loads its Firebase config at runtime from `/__/firebase/init.json`. Firebase Hosting serves it in production, and the command above generates it for local dev. Production builds leave the generated file out, so `nx serve-static web` (which serves the production build) can't boot without Hosting; use `npm start` locally. Firestore rules deny all client access: only the api reads and writes, through the Admin SDK.

**Sign-in against the emulators (no real accounts):**

```sh
npm run emulators                       # Auth :9099, Firestore :8080
npm run firebase:web-config:emulator    # points the web app at the Auth emulator (dev builds only)
# api: add FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 and FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 to .env
npm start
```

- Verification and reset emails are not sent: their links are listed by the emulator at `http://127.0.0.1:9099/emulator/v1/projects/<project>/oobCodes`.
- Run `PROJECT_ID=<your-project-id> npm run firebase:web-config` to switch back to a real project.

**Web app routes:**

- `/login` and `/signup` (email/password or Google) send signed-in users to the dashboard.
- `/reset-password` sends a password-reset email (see [Account emails](#account-emails)).
- `/verify-email` is for password accounts.
- `/auth/action` is where emailed links land: verify an email, choose a new password, or undo an email change.
- Signed-in pages redirect to `/login?redirect=…`.
- Admin pages also need the `admin` claim. The api checks every admin call itself, too.

### Auth and roles

- **Authentication:** every api route needs a Firebase ID token (`Authorization: Bearer …`). Routes opt out with `@Public()`. Read the caller with `@CurrentUser()`, which gives `uid`, `email`, `emailVerified` and `role`. Anything that grants access by email must check `emailVerified`.
- **Admin routes:** restricted with `@Roles('admin')`. The role comes from the `role` custom claim.
- **Account emails:** see [Account emails](#account-emails).
- **Credentials:** the api verifies tokens with a revocation check, so it needs Admin credentials. Locally that means `gcloud auth application-default login`, or running against the emulators with `FIREBASE_AUTH_EMULATOR_HOST` / `FIRESTORE_EMULATOR_HOST` set.
- **Granting admin:**

  ```sh
  npx nx grant-admin api -- someone@example.com            # grant admin
  npx nx grant-admin api -- someone@example.com --revoke   # back to user
  ```

  - **Verified emails only:** granting refuses an unverified email, since anyone can sign up with an address they don't own. Pass `--force` after checking the account the script prints.
  - **Granting** takes effect when the user's ID token refreshes.
  - **Revoking** also revokes their sessions, so it takes effect at once.
  - **Audit log:** every change is written to `auditLog`.

### Account emails

Verification and password-reset emails come from the app, not from Firebase. Firebase only creates the one-time codes (Admin SDK `generateEmailVerificationLink` / `generatePasswordResetLink`, which send nothing). The api builds its own link to `<APP_URL>/auth/action?mode=…&oobCode=…` and sends it through Resend from your domain. Every email the app sends then looks the same and opens the app's own page. Firebase's hosted page can't be swapped out on newer projects: its template settings, including the custom action URL, refuse updates (`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`).

- **Verification:** `POST /api/auth/verification-email` (signed in) emails the caller's own address and returns `{ delivery }`, which is one of:
  - `sent`
  - `already_verified`
  - `daily_limit` (5 a day per account)
  - `disabled` or `failed`, and the web app then asks Firebase to send its own email instead. `disabled` covers both "no provider" and "the app's allowance is used up".
- **Password reset:** `POST /api/auth/password-reset-email { email }` (public, 5 a minute per IP) never reveals whether an address has an account:
  - **Same answer:** an account gets `sent`, whether the email went out, hit a limit or failed, and an unknown address gets `sent` too.
  - **`disabled`** only for reasons that apply to every address alike: no provider, the app's allowance used up, or Firebase or Firestore failing before the lookup. The web app then uses Firebase's reset email.
  - **Same timing:** every request takes at least 1.5 s, so a registered address (which costs a Firestore write and a Resend call) doesn't answer measurably slower. Known limit: when Resend is unusually slow, a registered address still answers later. Sending after the response isn't possible, because Cloud Run throttles CPU once a response is sent.
  - **No allowance for unknown addresses:** they stop before any is used, so guessing addresses can't use up the app's emails. One address gets at most 3 resets a day, so an inbox can't be flooded.
  - **Never the demo address:** the shared demo address is never emailed.
- **Allowances:** 90 emails a day for the whole app (under Resend's free 100), and at most 60 each for invites and for account emails, so neither can use up more than 60 (the other always keeps at least 30). When account emails run out, Firebase sends them instead. All counts live in `emailQuota/<day>` (deleted by a TTL). Quota and idempotency keys hold an HMAC (keyed with the Resend key), never an address or a code.
- **Same Resend settings as invites** (`RESEND_API_KEY`, `EMAIL_FROM`).
- **Without Resend** (locally, or before a domain is set up), everything works as before through Firebase's own emails. The emulator lists their links (see [Firebase](#firebase)).

### Links api

| Method and path                                       | What it does                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| `POST /api/workspaces/:workspaceId/links`             | Create a link: `{ targetUrl, title?, slug? }`. Limited to 30 per minute per user. |
| `GET /api/workspaces/:workspaceId/links?limit&cursor` | List links, newest first.                                                         |
| `GET` / `PATCH` / `DELETE /api/links/:code`           | Read, update (`targetUrl`, `title`) or delete one link.                           |
| `GET /api/links/:code/stats?days=30`                  | Clicks per day, top referrers and countries, devices (up to 90 days).             |
| `GET /r/:code`                                        | Public. 302 redirect that records the click; unknown codes get a 404 page.        |

- **Workspaces:** your personal workspace id is your uid. Links in a workspace you can't access return 404.
- **Click data:** each click stores only the referrer host, the country and the device type, never the IP. The country comes from an offline geoip-lite lookup.
- **Bots** are counted separately.
- **Inflation guard:** each IP counts at most 10 clicks per link per minute. Clicks over the limit still redirect, they just aren't counted.
- **Raw clicks** expire after 90 days through a Firestore TTL policy.

### Plans and limits

Plans are defined once, in `libs/shared` (`PLANS`):

| Plan | Links     | Members | Price  |
| ---- | --------- | ------- | ------ |
| Free | 10        | 1       | $0     |
| Pro  | unlimited | 1       | $9/mo  |
| Team | unlimited | 10      | $29/mo |

- **Enforced by the api:** the link-create transaction checks the workspace's stored `linkCount` against its effective plan, so concurrent requests can't overshoot the limit. At the limit the api returns `403 { code: 'plan_limit_reached', resource, limit, plan }`.
- **Downgrades:** existing links keep working, but new ones are blocked until the workspace is back under the limit.
- **Usage for the UI:** `GET /api/usage?workspaceId=…` returns `{ plan, links: { used, limit }, members: { used, limit } }`, where `limit: null` means unlimited.
- **Error codes:** machine-readable error codes are listed in `libs/shared` (`API_ERROR_CODES`).

### Billing (Stripe, test mode only)

| Endpoint                                                              | What it does                                                                                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/billing/checkout` `{ workspaceId, plan: 'pro' \| 'team' }` | Returns `{ url }` for Stripe Checkout. Only the workspace owner can call it: Pro for a personal workspace, Team for a team. |
| `POST /api/billing/portal` `{ workspaceId }`                          | Returns `{ url }` for the Stripe customer portal (change plan, cancel, payment method).                                     |
| `GET /api/billing/invoices?workspaceId=…`                             | The customer's invoices, with links to Stripe's hosted invoice pages.                                                       |
| `POST /api/billing/webhook`                                           | Public. Checks the `Stripe-Signature` header against the raw request body.                                                  |

- **The plan comes only from webhooks.** For each event the api re-fetches the subscription from Stripe and writes `workspace.plan` and `subscriptions/{id}`.
- **Duplicate events are skipped**, using the event id stored in `stripeEvents/{id}`.
- **Handled events:** checkout completed, subscription created/updated/deleted, and invoice paid/failed. Other events are acknowledged and ignored.

**Local setup.** You need a Stripe test-mode account and the [Stripe CLI](https://docs.stripe.com/stripe-cli).

```sh
stripe login
# Create two monthly prices (Pro $9, Team $29) and put their ids in .env:
stripe prices create --unit-amount 900  --currency usd --recurring.interval month --product-data.name "Pro"
stripe prices create --unit-amount 2900 --currency usd --recurring.interval month --product-data.name "Team"
# Forward webhooks to the local api; copy the printed whsec_… into STRIPE_WEBHOOK_SECRET:
stripe listen --forward-to localhost:3000/api/billing/webhook
```

Pay with the test card `4242 4242 4242 4242`, using any future expiry date and any CVC. In the Stripe dashboard, enable the customer portal under Settings → Billing → Customer portal.

- **Plan switching:** don't let the portal switch between the Pro and Team products. Pro belongs to personal workspaces and Team to teams, and the webhook ignores a plan that doesn't fit the workspace.
- **Live mode:** live-mode events are ignored. The api only runs in test mode.

### Teams

- **Create:** `POST /api/teams { name }`. The creator becomes the owner. Adding members needs the Team plan (up to 10 seats), bought through billing checkout for the team.
- **Invite:** `POST /api/teams/:id/invites { email, role }` returns `{ invite, acceptUrl, emailStatus }`.
  - The token is `<teamId>.<inviteId>.<256-bit secret>`. Only the secret's SHA-256 is stored, and invites expire after 7 days.
  - **Email (optional):** with `RESEND_API_KEY` and `EMAIL_FROM` set, the invitee also gets the link by email through [Resend](https://resend.com) (free tier: 100 emails a day). Without them, `emailStatus` is `disabled` and the inviter shares `acceptUrl`, which they can always copy. Emails go to any address an inviter types, so:
    - only an inviter with a **verified** email triggers one (`unverified` otherwise)
    - each user can send 20 a day, and invites get at most 60 of the app's 90 emails a day (UTC; see [Account emails](#account-emails)), counted in Firestore (`emailQuota/<day>`, deleted by a TTL) (`daily_limit`)
    - the team name and inviter are HTML-escaped, the provider gets an idempotency key per invite, and a provider error never fails the invite (`failed`). Logs hold only the HTTP status, never the link, recipient or key.
  - **Setting it up:** add your domain in Resend and its DNS records (SPF, DKIM), create an API key with sending access only, then `scripts/deploy.sh setup` (it asks for the key) and deploy with `EMAIL_FROM="SaaS Starter <invites@your.domain>"`.
- **Accept:** the invitee opens `<APP_URL>/invite#token=…`, signs in, then calls `POST /api/invites/preview|accept|decline { token }`. The token sits in the URL fragment and in request bodies, never in a query string, so it stays out of server logs and `Referer` headers.
  - Accepting needs a **verified** email that matches the invite.
  - Seats are checked in the same transaction that adds the member.
  - Invite endpoints allow 20 requests per minute per user. Creating teams and sending invites share a limit of 30 per minute.
  - Removing members, inviting and revoking re-check the caller's role inside the transaction, so a just-demoted admin can't finish a write.
- **Manage:** `GET /api/teams/:id/members`, `PATCH /api/teams/:id/members/:uid { role }`, `DELETE /api/teams/:id/members/:uid` (remove someone, or leave yourself), and `DELETE /api/teams/:id/invites/:inviteId` (revoke).

| Permission                                                     | Owner | Admin | Member |
| -------------------------------------------------------------- | :---: | :---: | :----: |
| Billing, changing roles, inviting admins                       |   ✓   |       |        |
| Inviting members, removing members, revoking invites, renaming |   ✓   |   ✓   |        |
| Team links, member list                                        |   ✓   |   ✓   |   ✓    |

Non-members get a 404 on every team route. Team links use the same membership check, so removing someone takes away their access at once.

### Account and settings

The `/settings` page edits the profile, picks the theme and deletes the account.

- **Profile:** `PATCH /api/account/profile { displayName?, photoURL? }` updates the Firebase Auth user and the `users/{uid}` mirror. An empty value clears the field. There's no upload (no Storage bucket): the avatar is an `https://` image URL, and without one the app shows initials.
- **Theme:** light, dark or system, kept in `localStorage` on the device. An inline script in `index.html` applies it (and the `theme-color` the browser UI uses) before first paint; "system" follows the OS setting live, and other tabs follow along.
- **Delete:** `DELETE /api/account` (204) needs a sign-in at most 5 minutes old, otherwise `403 requires_recent_login`; the web app then asks for the password, or a Google popup, and retries. It runs in this order, so a retry after any failure is safe:
  1. Refuses with `409 owns_team_with_members` (listing the teams) while you own a team that has other members. There's no ownership transfer yet: remove the other members first.
  2. Locks each team you own alone (`deletingAt`, re-checking its members in the same transaction). From then on nobody can join it or be invited (`409 team_deleting`). Then it locks your personal workspace the same way. Locked workspaces refuse new checkouts and portal sessions (`409 account_deleting` / `team_deleting`). A lock from an attempt that was given up on lapses after 15 minutes; a retry locks again.
  3. Cancels, at once and without a refund, every Stripe subscription of your personal workspace and of those teams that could still bill (any status but `canceled` and `incomplete_expired`), and expires open checkouts. If Stripe fails, nothing is deleted yet (503). The **Stripe customer is kept**: its invoices are needed for accounting and tax.
  4. Deletes every one of those team docs first (each re-checked in its transaction; invites to them are invalid from then on), then sweeps the teams' and your personal workspace's data: links, click data, workspace docs, subscription mirrors. Short codes stay retired, without anything tying them to you.
  5. Leaves your other teams, revoking the pending invites you sent there, deletes `users/{uid}`, then the Firebase Auth user last.
- **What stays:** the Stripe customer and its invoices; `createdBy` (your uid) on links you created in teams you leave, since those links belong to the team; and admin audit-log entries about your account.
- The deletion runs within the request. A very large workspace (tens of thousands of links) can outlast a proxy timeout; the steps are idempotent, so retrying continues where it stopped. If the request fails with a 401, a 5xx or a network error, the web app asks Firebase (the Identity Toolkit lookup, directly) whether the user still exists: only `USER_NOT_FOUND` counts as deleted, not a revoked session. Otherwise a 401 shows "your session expired, sign in again" (back to `/settings` afterwards), anything else "try again".
- Both routes allow 10 requests per minute per user and are refused in impersonated sessions.

### Admin api

Every route under `/api/admin` needs the `admin` custom claim (`npx nx grant-admin api -- <email>`).

| Endpoint                                   | What it does                                                                                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/admin/users?q=&limit=&cursor=`   | Users, searchable by email prefix, with plan, link count and status.                                                                                                                 |
| `GET /api/admin/users/:uid`                | One user.                                                                                                                                                                            |
| `POST /api/admin/users/:uid/ban` / `unban` | Disables or re-enables the Firebase user. A ban also revokes their sessions, so the api's revocation check rejects even tokens they still hold.                                      |
| `POST /api/admin/users/:uid/impersonate`   | Returns `{ customToken, expiresAt }` for `signInWithCustomToken`.                                                                                                                    |
| `GET /api/admin/stats?days=30`             | MRR per currency (active and past_due subscriptions, normalized to monthly), live subscriptions (active, trialing, past_due) by plan, and signups per day (one count query per day). |

- **Impersonated sessions** carry `impersonatedBy` in the token, which `GET /api/auth/me` shows. They are **read-only** (any write returns `403 impersonation_read_only`), never have admin rights, and end 30 minutes after the token was minted (or after sign-in, if that comes first).
- **Protected users:** admins can't be banned or impersonated, and neither can you yourself.
- **Audit log:** every ban, unban and impersonation, and every account deletion, is written to `auditLog`, first as `pending`, then marked `applied` or `failed`, together with the steps that completed.

### Demo account

A shared demo account with sample data, opened with one click ("Try the live demo" on the landing and login pages, shown only while the demo is on):

```sh
npx nx seed-demo api                 # against the emulators (both FIREBASE_*_EMULATOR_HOST set)
npx nx seed-demo api -- --confirm    # against the real project in FIREBASE_PROJECT_ID
npx nx seed-demo api -- --unban      # also lift an admin's ban on the demo user
```

- **What the seed creates:** the demo user (`demo@example.com`, uid `demo-user`, no password) and a teammate, a personal workspace on Free and an "Acme Marketing" team on Team, and 7 links with 90 days of click history (referrers, countries, devices, bots).
- **Re-running it resets the demo:** links visitors made are deleted (their codes stay retired, so shared URLs can't be reused), extra members and invites go, and sign-in methods or a changed profile on the demo user are undone. In production it runs daily on its own (see Deploy: the demo reset job).
- **It never touches real users:** only the demo's own users, workspaces and links. It skips any link code someone else owns or retired, and refuses to run if `demo@example.com` belongs to another account with a verified email. An unverified account on that address is a squat (`example.com` can't receive mail) and is deleted.
- **Sign-in:** set `DEMO_ENABLED=true` on the api. `GET /api/auth/demo` says whether it's on; `POST /api/auth/demo` (public, 10 a minute per IP) returns a custom token for the demo user, only if that user exists, isn't banned and isn't an admin.
- **What a demo session can't do** (`403 demo_account`), since everyone shares it: change or delete the account, pay or open the billing portal, create teams, invite people or join a team, or point links anywhere but `example.com`, `example.org` and `example.net` (redirects check this too). Each demo workspace holds at most 50 links, and rate limits count each visitor's IP separately. It is never admin, and the api only accepts it through the demo custom token, so a password or Google account someone attaches to it through Firebase is useless.

### Resetting a user for demo recordings

`npm run reset:demo-user -- <email>` turns one account back into a brand-new one, so you can record sign-up, checkout and teams from scratch:

- **Stripe:** cancels its subscriptions immediately and deletes its Stripe customers (test mode only)
- **Firestore:** deletes its links with click data, the teams it owns alone, its team memberships and profile
- **Auth:** deletes the Firebase Auth user

It runs through `npm run`, not an Nx target, on purpose: Nx's task runner takes over the terminal, and the y/N prompt needs it.

Sign up again with the same email to start over on Free. Sign out of the app first: an open, signed-in tab could otherwise recreate the profile mid-reset. The script deletes it once more at the end anyway.

```sh
# Against the deployed project: real credentials, no emulators, the Stripe test key from Secret Manager
export FIREBASE_AUTH_EMULATOR_HOST= FIRESTORE_EMULATOR_HOST= \
  FIREBASE_PROJECT_ID=saas-starter-demo-as GOOGLE_CLOUD_QUOTA_PROJECT=saas-starter-demo-as
export STRIPE_SECRET_KEY="$(gcloud secrets versions access latest --secret=stripe-secret-key --project=saas-starter-demo-as)"
npm run reset:demo-user -- you@example.com --dry-run   # shows what it would delete
npm run reset:demo-user -- you@example.com             # same list, then asks y/N
```

- **Safety:**
  - it runs only against `saas-starter-demo-as` (`ALLOWED_PROJECT` in the script; in a fork, change it to your own test project), or against the emulators with a `demo-*` project. With the emulators, Stripe is never called, even if `.env` holds a real test key
  - it refuses any Stripe key that isn't `sk_test_…`
  - it never touches the shared demo account
  - it refuses a user who owns a team with other members, since that would take the team from them too. It also refuses a team whose owner and member list disagree
  - before changing anything, it locks the user's workspaces as account deletion does (creating the personal one if needed), so nobody can join a team or start a checkout mid-reset. It also checks team ownership, team memberships and Stripe again at that point, so a change made while the prompt was open isn't missed. If memberships changed, it stops and asks you to run it again
  - from other users' teams it only removes this user's membership, and revokes the invites they sent
- **Every account at once:** `npm run reset:demo-user -- --all-users [--clear-history]` resets every account except the demo's own (`demo@example.com` and its teammate). Teams shared between those accounts go too: their members leave first, then the owners reset.
  - `--clear-history` also empties `stripeEvents`, `auditLog` (this run's entries included) and `emailQuota`, and frees the deleted links' codes, leaving a test project as clean as new. It frees only the codes of links deleted in that run: if a run stops after deleting some links, those codes stay retired after a rerun (delete their `retiredCodes/{code}` docs by hand if you need them back).
  - Accounts are found by account id, not email: Auth users, plus any profile left without an Auth user or with an outdated or missing email.
  - Membership in the demo's team, a team with a member who isn't being reset, or a team whose member count doesn't match its members stops the run before anything is deleted.
  - `--clear-history` also resets today's email counters, while Resend's own daily count doesn't reset. Only on a day that already sent close to 90 emails could that go past Resend's free 100.
- **`--skip-stripe`** leaves Stripe alone, for when you've already deleted the customers in the Dashboard. Without a Stripe key, the script stops if the user still has a Stripe customer, unless you pass it.
- **What stays** (unless `--all-users --clear-history`, which frees the codes and clears the counters):
  - **link codes** the user had stay retired, as with any account deletion, so old short URLs can't be taken over. Pick new codes in the recording
  - **invites other teams sent to that address** stay valid, so the new account can still accept them (they belong to those teams)
  - **the address's daily password-reset email allowance** stays as it was
- **Audit log:** every run writes an `account.delete` entry (`actorUid: 'cli'`, `meta.via: 'reset-demo-user'`), marked `applied`, or `failed` with the steps that finished.
- **The code:** it's `apps/api/scripts/reset-demo-user.mts`, using the same deletion steps as account deletion in the api (`apps/api/src/account/account-data.ts`). If it stops halfway, run it again: every step is idempotent.

## Deploy

The web app goes to **Firebase Hosting** and the api to **Cloud Run**. Hosting serves the Angular build and rewrites `/api/**` and `/r/**` to the Cloud Run service, so the app, the api and short links share one origin (no CORS). `scripts/deploy.sh` does all of it. Every step is idempotent, and `--dry-run` prints the commands without running them.

```
browser ──► Firebase Hosting ──┬─ static files (dist/apps/web/browser)
                               └─ /api/**, /r/** ──► Cloud Run "saas-starter-api" (europe-west1)
                                                      ├─ Firestore, Firebase Auth (service account)
                                                      └─ Stripe (secrets from Secret Manager)
```

The Cloud Run service id and region are set once, in the Hosting rewrites in `firebase.json`, and the script reads them from there.

### Prerequisites

- **Firebase project** on the **Blaze** plan. Cloud Run needs billing, though a low-traffic demo should stay within the free tiers (see Costs).
- **Hosting:** the project's default Hosting site exists. If the first deploy reports there is none, open Hosting in the console and click Get started.
- **Auth:** the Email/Password and Google providers are enabled under Authentication.
- **Web app** registered in the project. Hosting then serves its config at `/__/firebase/init.json`, which the web app loads at startup.
- **CLIs:** `gcloud` (`gcloud auth login`), `firebase` (`firebase login`) and, optionally, the Stripe CLI.
- **Stripe:** a test-mode account with the Pro and Team prices (see Billing above).

### One-time setup

```sh
PROJECT_ID=<your-project-id> scripts/deploy.sh setup
```

Re-running it is safe. It:

- enables the APIs (Cloud Run, Artifact Registry, Cloud Build, Cloud Storage, Secret Manager, IAM, IAM Credentials, Cloud Scheduler, Firestore, Hosting, Identity Toolkit)
- creates the Firestore database in `europe-west1` and an Artifact Registry repository that only keeps recent images
- creates the runtime service account `saas-starter-api@…` with `roles/datastore.user`, `roles/firebaseauth.admin`, and token-creator rights on itself (`createCustomToken` signs through the IAM Credentials API, as there's no key file)
- creates a dedicated build service account `saas-starter-build@…`, so images aren't built by the shared Compute Engine default account. It gets only what a build needs:
  - read access to its own source bucket `gs://<project-id>-build-source` (uploads are deleted after 7 days)
  - `roles/artifactregistry.writer` on the one repository
  - `roles/logging.logWriter` (build logs go to Cloud Logging only)
- creates two accounts for the demo reset: `saas-starter-demo-reset@…`, which the job runs as, with only `roles/datastore.user` and `roles/firebaseauth.admin` (no Stripe secrets), and `saas-starter-scheduler@…`, whose only right is starting that job (`roles/run.invoker` on the one job, granted by deploy)
- creates the secrets `stripe-secret-key` (`sk_test_…`) and `stripe-webhook-secret` (`whsec_…`), plus the optional `resend-api-key` (`re_…`, for invite emails; press Enter to skip), and grants read access to them only to the runtime account (project Owners and Secret Manager admins can still read them)

Running setup and deploy needs a project Owner, or equivalent roles, including `iam.serviceAccountUser` on the runtime, build, demo reset and scheduler service accounts, so that Cloud Build, Cloud Run and Cloud Scheduler can run as them. Upgrading from a version without the demo reset job: re-run setup once (deploy stops and says so if its accounts are missing).

The secret values are typed at a hidden prompt and piped to `gcloud` on stdin, so they never show up in arguments, shell history or files. Live keys are refused. You can skip the webhook secret at first and re-run setup once the endpoint exists (see below).

### Deploy

```sh
PROJECT_ID=<your-project-id> STRIPE_PRICE_PRO=price_… STRIPE_PRICE_TEAM=price_… scripts/deploy.sh deploy
# with the demo: add DEMO_ENABLED=true, then seed it once with `gcloud run jobs execute saas-starter-api-demo-reset --region=europe-west1 --project=<project-id>` (the daily schedule takes over from there)
```

1. **Build:** `nx run-many -t build -p api web`. Both default to production.
2. **Image:** Cloud Build builds `apps/api/Dockerfile` with `apps/api/cloudbuild.yaml`, as the build service account, and pushes it to Artifact Registry tagged with the git sha (`-dirty` if the tree has changes). `BUILDER=docker` builds and pushes from your machine instead, for `linux/amd64`.
3. **Cloud Run:**
   - runs as the runtime service account
   - plain config in env vars: `APP_URL`, `FIREBASE_PROJECT_ID`, `STRIPE_PRICE_*`, `TRUST_PROXY_HOPS=2`, `DEMO_ENABLED`, and `EMAIL_FROM` when set
   - Stripe keys from Secret Manager with `--set-secrets`, plus the Resend key when `EMAIL_FROM` is set
   - scales from 0 to `MAX_INSTANCES` (default 2)
4. **Demo reset job:** the Cloud Run Job `saas-starter-api-demo-reset` runs the same image with `node seed-demo.js --confirm` (a second entry of the api build, `apps/api/src/seed-demo.ts`), as `saas-starter-demo-reset@…`. With `DEMO_ENABLED=true`, a Cloud Scheduler job starts it daily at 04:00 UTC (`DEMO_RESET_SCHEDULE`, `DEMO_RESET_TIME_ZONE`), calling the Run API as the scheduler account. With the demo off, the schedule is paused. It never lifts an admin's ban on the demo user. To reset right away: `gcloud run jobs execute saas-starter-api-demo-reset --region=europe-west1 --project=<project-id>`.
5. **Firebase:** Firestore rules and indexes (including the clicks TTL), then Hosting.

`APP_URL` defaults to `https://<project-id>.web.app`. With a custom domain, set `APP_URL=https://<domain>`, add the domain to Authentication → Settings → Authorized domains, and register the webhook for it. `scripts/deploy.sh --help` lists every option.

To build and run the image locally: `npx nx docker-build api`, then `docker run -p 3100:8080 -e PORT=8080 …` with the same variables as `.env`.

### Stripe webhook (test mode)

The endpoint is `https://<project-id>.web.app/api/billing/webhook`, so it can be registered before the first deploy. `scripts/deploy.sh webhook` prints the exact command, filling in the API version from `STRIPE_API_VERSION` in `apps/api/src/billing/stripe-api-version.ts`:

```sh
stripe webhook_endpoints create -d "url=https://<project-id>.web.app/api/billing/webhook" \
  -d "api_version=<STRIPE_API_VERSION>" \
  -d "enabled_events[]=checkout.session.completed" \
  -d "enabled_events[]=customer.subscription.created" \
  -d "enabled_events[]=customer.subscription.updated" \
  -d "enabled_events[]=customer.subscription.deleted" \
  -d "enabled_events[]=invoice.paid" \
  -d "enabled_events[]=invoice.payment_failed"
```

- **API version:** the endpoint must use the version the api pins, not the account default. The api reads fields that older versions don't send, such as the invoice's `parent.subscription_details`.
- **Test mode:** the Stripe CLI uses test mode unless given `--live`, which you should never pass.
- **Dashboard:** the same is Developers → Webhooks → Add endpoint, with test mode on. Pick the same API version there.

Put the endpoint's signing secret into `stripe-webhook-secret` with `scripts/deploy.sh setup`, then deploy again. Secrets are referenced as `:latest` and read when an instance starts, so a deploy rolls every instance onto the new value.

### Client IPs and proxies

Requests reach the api through two proxies: Firebase Hosting, then Cloud Run's front end. Each one appends the address it received the request from to `X-Forwarded-For`, so the api sees `<client>, <hosting>` and trusts exactly two hops (`TRUST_PROXY_HOPS=2`). `req.ip` is then the real client, even if the client sends its own `X-Forwarded-For`. The per-IP click limit, the geoip country and the anonymous rate limits all use it. Called directly on its `*.run.app` URL, Cloud Run is only one hop, and the default of `1` would be right there.

- **Check after the first deploy:**
  - Call `curl https://<app>/r/<code>` 12 times within a minute, each with a different fake `-H 'X-Forwarded-For: …'`. The link's click count should rise by 10, not 12, because the fake header can't change `req.ip`. (The limit is kept in memory per instance, so this assumes one warm instance.)
  - Then open the link from another network, for example a phone on mobile data. That click should still count, which shows `req.ip` isn't Hosting's address.
  - If either check fails, adjust `TRUST_PROXY_HOPS` and deploy again.
- **Known limit:** Hosting rewrites need the service to allow public calls, so the `*.run.app` URL stays reachable. Through it, a client can spoof `X-Forwarded-For` and get around the per-IP click limit and anonymous rate limits. Signed-in limits are per user, and nothing else trusts the IP.

### Security headers and caching

`firebase.json` sets these headers:

- **Security headers:** HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a restrictive `Permissions-Policy` everywhere.
- **Framing:** `X-Frame-Options: DENY` and the CSP's `frame-ancestors 'none'` (below), on every path except Firebase's reserved `/__/…`. The Google sign-in popup loads `/__/auth/iframe` from the same Hosting site in a hidden iframe, so framing it must stay allowed. The rule is a regex that skips paths starting with `/__`.
- **Caching:**
  - Hashed `*.js`/`*.css` files are cached for a year as `immutable`.
  - HTML (including SPA routes) is `no-cache`, so a deploy shows up on the next page load.
  - The api marks every `/api` response `Cache-Control: no-store` itself, and the redirect does the same for `/r/…`.
  - `firebase.json` repeats `no-store` for `/api/**` and `/r/**`. That keeps the site-wide `no-cache` default from replacing it, in case Hosting applies its headers to rewritten responses.

**Content-Security-Policy** (enforced, in `firebase.json`), in two layers that both apply:

- **Hosting header:** `default-src 'self'`, scripts from `'self'` and `apis.google.com` (the Google sign-in popup), `connect-src` limited to `'self'`, `identitytoolkit` and `securetoken`, frames only from `*.firebaseapp.com` and `apis.google.com`, `form-action 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `upgrade-insecure-requests`. Images allow any `https:` (avatars are https URLs). Styles allow `'unsafe-inline'`, because Angular injects component styles at runtime.
- **Meta tag from the build** (Angular `security.autoCsp`): a hash-based strict `script-src` (`'strict-dynamic'` plus a SHA-256 for each inline script in `index.html`), recomputed on every build. The header's `'unsafe-inline'` for scripts is there only so the hashed inline scripts pass it: the meta policy, which also applies, allows no other inline script.
- **Zod** runs `jitless` in the web app (`main.ts`). Otherwise its probe for `eval` would trip the policy on every page load.
- **Reports:** browsers post violations to `POST /api/csp-report` (`report-uri`, plus `report-to` through `Reporting-Endpoints`). It's public, limited to 30 a minute per IP, and parses only the two report media types, up to 16 kB. Anything else gets the same empty 204, as valid reports do (429 when throttled). It logs a sanitized line (`[CSP] {"cspViolation":…}`: the directive, and URLs cut to origin + path, so no query strings or tokens). Find them with `gcloud logging read 'textPayload:"cspViolation"' --project=<project-id>`.
- **What the reports can't show:** a `<meta>` policy can't carry `report-uri`/`report-to`, so violations of the build's script policy (an unhashed inline script, an inline event handler, a `javascript:` URL) appear only in the browser console. Quiet logs prove the header policy clean, not the meta one. Check the console after changing `index.html`.
- **`frame-src https://*.firebaseapp.com`** allows any Firebase project's auth domain, so the config works for any project id. Framing needs an injection first. To tighten it, put your own `<project-id>.firebaseapp.com` there.
- **How it was rolled out:** report-only on the live site first, with every page walked in Chrome (including the Google popup) and a real sign-in, sign-up, checkout and cancel. Once that showed no violations, it was enforced.

### Verify

```sh
curl -fsS https://<project-id>.web.app/api/health          # {"status":"ok",…}
curl -sI https://<project-id>.web.app/api/health | grep -i cache-control   # no-store
curl -sI https://<project-id>.web.app/r/does-not-exist     # 404 from the api
curl -sI https://<project-id>.web.app/dashboard | grep -i x-frame-options  # DENY
gcloud run services logs read saas-starter-api --region=europe-west1 --project=<project-id> --limit=50
```

Then check sign-up and log-in with email and with Google. Google uses a popup and a hidden `/__/auth/iframe`, which is the first thing a wrong frame header breaks. Then create a link, open its short URL, and run a test checkout with `4242 4242 4242 4242`. The plan changes once the webhook arrives, which the Stripe Dashboard shows under the endpoint's deliveries. To grant admin on the deployed project, run `npx nx grant-admin api -- <email>` with `FIREBASE_PROJECT_ID=<project-id>` and Application Default Credentials (`gcloud auth application-default login`).

### Costs

A demo with little traffic should cost nothing or a few cents a month. Free tiers change, so check current pricing, and set a budget alert under Billing → Budgets.

- **Cloud Run:** scales to zero, with a monthly free allowance of requests, CPU and memory. `--max-instances=2` caps the worst case.
- **Firebase Hosting:** free storage and transfer allowances.
- **Firestore:** daily free reads, writes and deletes, plus 1 GiB of storage.
- **Secret Manager:** a few active secret versions and 10,000 accesses a month are free. Secrets are read only when an instance starts.
- **Cloud Scheduler:** 3 jobs per billing account are free; the demo reset is one. Its daily Cloud Run Job run takes well under a minute.
- **Artifact Registry:** 0.5 GB of free storage. The cleanup policy keeps the last 5 images and deletes others after 30 days.
- **Cloud Build:** a free allowance of build minutes. Each deploy builds one small image. The source bucket deletes uploads after 7 days.

### Tear down

```sh
gcloud run services delete saas-starter-api --region=europe-west1 --project=<project-id>
firebase hosting:disable --project=<project-id>
gcloud artifacts repositories delete saas-starter --location=europe-west1 --project=<project-id>
gcloud secrets delete stripe-secret-key --project=<project-id>
gcloud secrets delete stripe-webhook-secret --project=<project-id>
gcloud storage rm --recursive gs://<project-id>-build-source
# Project-level roles from setup (bucket, repo, secret and self bindings go with those resources):
gcloud projects remove-iam-policy-binding <project-id> --condition=None \
  --member=serviceAccount:saas-starter-api@<project-id>.iam.gserviceaccount.com --role=roles/datastore.user
gcloud projects remove-iam-policy-binding <project-id> --condition=None \
  --member=serviceAccount:saas-starter-api@<project-id>.iam.gserviceaccount.com --role=roles/firebaseauth.admin
gcloud projects remove-iam-policy-binding <project-id> --condition=None \
  --member=serviceAccount:saas-starter-build@<project-id>.iam.gserviceaccount.com --role=roles/logging.logWriter
gcloud iam service-accounts delete saas-starter-api@<project-id>.iam.gserviceaccount.com --project=<project-id>
gcloud iam service-accounts delete saas-starter-build@<project-id>.iam.gserviceaccount.com --project=<project-id>
stripe webhook_endpoints delete we_…        # the endpoint id from `stripe webhook_endpoints list`
```

Or delete the whole project with `gcloud projects delete <project-id>`, which also removes every resource, service account and role binding above.

## Author

**Arman Sargsyan**, Full-Stack & AI Engineer

[LinkedIn](https://www.linkedin.com/in/arman-sargsyan-a12a17153/) · [GitHub](https://github.com/armansargsyan) · [Email](mailto:armansargsyan9991@gmail.com)

## License

[MIT](LICENSE) © 2026 Arman Sargsyan
