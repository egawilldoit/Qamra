# Qamra

Qamra (قمرة) is a private dashboard for one owner. It shows what needs you, what is running, today's plan, and what finished, and lets you act on it, in three sources:

- **EGA House**: tasks, projects, the plan for today and the timer.
- **T3 Code**: agent threads and their runs.
- **Hermes**: bots, scheduled jobs, deliveries and incidents.

You can act from Qamra:

| Source | Actions |
| --- | --- |
| EGA House | Create a task, change its status, plan it for today, start and stop the timer |
| T3 Code | Start a thread, send a message, answer a question, settle a thread, stop a run |
| Hermes | Chat with a bot and watch it work, stop it, answer its questions, run, pause and resume a job, deliver again, pause and resume a bot |

Every change starts with a button you press. The background sync uses a separate client that can only read. Qamra cannot approve T3 Code permission requests, create or archive bots, or delete anything at a source.

Owner acceptance is in progress.

## How it works

```
Browser ── Cloudflare Access ── Worker ── D1
                                  │
             cron, every minute ──┼── EGA House MCP   (OAuth, public HTTPS)
                                  ├── T3 Code MCP     (OAuth, public HTTPS)
                                  └── Hermes gateway  (Workers VPC, loopback on the host)
             cron, every 2 min ───── Google Calendar MCP (OAuth, optional)
```

- One Worker serves the API and the static files. It verifies the signed Access token on **every** request, static files included. A missing setting denies everyone. The one exception is the private [calendar link](#calendar-link), which answers only under `/calendar-feed/`.
- A cron trigger claims at most five due scopes per minute with a lease, reads them, and commits items, history and the cursor in one guarded D1 transaction. Lists never call a source. Opening a task or a thread reads that one item live.
- Each source has a fixed list of read operations and a separate one of actions. Any other tool name is refused before a request is made. An action's client gets only the operations it needs.
- A bot's answer streams from Hermes through the gateway and the Worker to the page, which resumes after the last event if the connection drops. Hermes keeps the conversation. A permission can be given once or refused, never for longer.
- Every write that a source can deduplicate carries an ID that a retry reuses. If no confirmation arrives, Qamra says so and does not claim that nothing happened.
- A partial read never retires a row. Counts read "at least" when a contributing scope is stale, partial or missing.
- Hermes reports execution and delivery separately, and so does Qamra. A T3 run counts as completed only when T3 Code says so.
- Titles and project names are stored and shown. Settings can replace them with aliases. Task descriptions and conversations are read live when an item opens and are never stored.
- Every EGA House and T3 Code project gets a Qamra project of the same name. Equal names share one. A mapping you change in Settings stays as you set it.

| Path | Contents |
| --- | --- |
| `src/domain` | Shared vocabulary, status rules, time zones |
| `src/connectors` | MCP client, OAuth client, one adapter per source |
| `src/worker` | Access gate, API routes, encrypted grants, sync |
| `src/db`, `migrations` | Drizzle schema and D1 migrations |
| `src/ui` | React client |
| `gateway` | Restricted HTTP gateway that runs beside Hermes |

## Choices

| Choice | Reason |
| --- | --- |
| [Cloudflare Workers](https://developers.cloudflare.com/workers/) with [static assets](https://developers.cloudflare.com/workers/static-assets/) and `run_worker_first` | One deployment, and no file is served before the token check |
| [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and [jose](https://github.com/panva/jose) | Sign-in at the edge, checked again in the Worker |
| [D1](https://developers.cloudflare.com/d1/) with [Drizzle](https://orm.drizzle.team/docs/get-started/d1-new) | Drizzle owns the schema and migrations. Queries are prepared SQL |
| [Hono](https://hono.dev/) and [Zod](https://zod.dev/) | Small router, validated input and source payloads |
| Own MCP and OAuth client | Only a few methods of [MCP](https://modelcontextprotocol.io/specification/) are needed, and the free plan allows 10 ms CPU per invocation |
| [React](https://react.dev/), [TanStack Router](https://tanstack.com/router/latest) and [Query](https://tanstack.com/query/latest), [Radix](https://www.radix-ui.com/primitives), [Tailwind CSS](https://tailwindcss.com/) | Filters live in the URL, accessible dialogs and menus |
| [Workers VPC](https://developers.cloudflare.com/workers-vpc/) | Reaches the Hermes gateway without a public route |

## Expected usage

These are estimates from the configured intervals. They have not been measured.

| | Per day | [Free plan](https://developers.cloudflare.com/workers/platform/pricing/) |
| --- | --- | --- |
| Worker requests (cron and one owner) | 1,440 + about 2,000 | 100,000 |
| Scope reads with eight Hermes bots | about 7,000 | |
| D1 rows written | 30,000 to 45,000 | 100,000 |
| D1 rows read | 1.5 to 3 million | 5 million |
| Outbound requests per run | up to 24 calls plus sign-in | 50 |

Each further Hermes bot adds about 290 scope reads per day.

## Setup

You need Node 22.19 or later, pnpm, and a Cloudflare zone with Zero Trust turned on.

1. **Install.** `pnpm install`
2. **Protect the hostname first.** In Zero Trust, create a self-hosted Access application for your hostname with one Allow policy for your own email. Note its AUD tag.
3. **Create the database.** `pnpm exec wrangler d1 create qamra`
4. **Configure.** Copy `wrangler.example.jsonc` to `wrangler.local.jsonc`, which Git ignores, and fill it in. Keep `workers_dev` and `preview_urls` off. Leave `routes` commented out until step 2 is done.
5. **Migrate.** `pnpm exec wrangler d1 migrations apply qamra --remote --config wrangler.local.jsonc`
6. **Build and deploy.** `pnpm build`, then `pnpm exec wrangler deploy --config wrangler.local.jsonc`
7. **Add secrets** with `pnpm exec wrangler secret put NAME --config wrangler.local.jsonc`:
   - `OWNER_EMAIL`: the only identity the Worker accepts.
   - `GRANT_KEYS`: `{"1":"<base64 of 32 random bytes>"}`. It encrypts stored grants. To rotate, add a higher number and keep the old one.
   - `HERMES_GATEWAY_TOKEN`: at least 32 random characters, the same as on the gateway.
   - `VAPID_PRIVATE_KEY` (optional): base64url P-256 private key for Web Push notifications.
   - `GOOGLE_CLIENT_SECRET` (optional): see [Google Calendar two-way sync](#google-calendar-two-way-sync).
8. **Connect.** Open Settings, then Connections. Nothing syncs until you connect a source. On the consent page allow changes if you want to act from Qamra. With read-only access the dashboard still works and the buttons stay hidden.

### T3 Code endpoint

Run `t3 mcp url` on the machine that runs T3 Code and set the result as `T3_MCP_URL`. The Worker must be able to reach it over public HTTPS. T3 Code does not issue renewable access, so you reconnect when it expires.

### Hermes gateway

`gateway/hermes_gateway.py` listens on loopback only. It publishes four read tools and seven actions, and live conversations under `/chat`. It reads the bot's main chat, which every Hermes app shares, the chats started in other apps, and the job reports. `GET /chats` tells when each bot last said something, which Qamra compares with what you have seen. New messages appear whichever app they came from. The live words come from Hermes's own local viewer connection, so the gateway must run as the same user as Hermes. A message sent while the bot works waits in Hermes's own queue, where it can be edited, removed or sent into the running answer. Files are held in the gateway's memory for up to an hour, at most 8 MB each, until their message is sent. The main chat and chats from the Hermes desktop app take any file. Chats started in Qamra run over the Hermes API, which takes images and small text files. Images in a chat are read only from the bot's own folder. Chats can be searched, renamed, pinned and archived, except that the main chat keeps its name. Chats that belong to another messaging app can only be read. A bot with a run budget cannot be used in live chat, because only the bridge's own runs enforce it. The gateway refuses to start if its policy file grants the admin tier. Set `allowed_tiers` to `["read"]` to turn the actions off.

1. Write a policy file from `gateway/policy.example.json` that names the bots Qamra may use. `allowed_models` and `allowed_destinations` limit what jobs may run with and deliver to.
2. Write a random token to a file that only you can read.
3. Install `websockets` 15 into a folder of its own with `pip install --target` and set `PYTHONPATH` to it. Keep `hermes_gateway.py`, `hermes_chat.py` and `hermes_files.py` in one folder.
4. Copy `gateway/qamra-hermes-gateway.service.example` to your user units, fill in the paths, and enable it.
5. Create a Workers VPC service of type HTTP that points at `127.0.0.1:8765` through your existing tunnel, and add its ID to `vpc_services`.

An empty incident list does not prove health. Hermes evaluates alerts elsewhere, and Qamra never triggers that.


### Calendar link

The simple way to see your tasks in Google Calendar. It needs no Google client and no keys. Every task with a date becomes an event: at its start and end when it has them, otherwise for the whole day.

1. Let Google past the sign-in for this one path. In Zero Trust open **Access controls → Applications**, edit the Qamra application, and under **Destinations → Public path overrides → Manage public paths** add the pattern `/calendar-feed/*` for its hostname. Press **Apply**, then **Save**. See [Cloudflare's guide](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/).
2. In Qamra open Settings, then Connections, and press **Get my link**. It needs `GRANT_KEYS`.
3. On a computer open Google Calendar. Next to **Other calendars** press **+**, choose **From URL**, paste the link and press **Add calendar**.

- It goes one way. Google decides when it reads the link again, which can take hours or more than a day.
- The link holds 256 random bits and gives only task titles, dates and hours. Any other address under that path gets a plain 404. **Make a new link** and **Turn off** end the old link at once.
- Hours appear in Google as you typed them in Qamra. The file names their time zone, the planning time zone from Settings. Morocco has been on GMT all year since 20 September 2026, and the file says so itself, so it does not depend on how recent the zone data of a server is.
- Canceled, archived and Someday tasks are left out, and finished ones are marked ✓. One answer holds at most 500 tasks: open ones first, then the latest finished ones.
- Keep `invocation_logs` off, as in the example configuration. Those logs would record the link.

### Google Calendar two-way sync

Optional, and not needed for the link above. Use one of the two, or each task appears twice. Settings shows this only once `GOOGLE_CLIENT_ID` and its secret are set. Your events appear in Today and Upcoming, and every Qamra task with a day becomes an all-day event in one calendar you choose. Qamra talks to [Google's own Calendar MCP server](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server).

1. In the Google Cloud console create an OAuth client with the redirect URI `<APP_ORIGIN>/api/oauth/google/callback`. Google's [personal-use setup](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp&clientType=web&isAgent=true) is the short way: it turns on the APIs, and access does not expire. To do it by hand:
   - Turn on the Google Calendar API and the Calendar MCP API.
   - Choose the type **Web application** and tick **Use this client for an AI-powered agent**. Without it Google refuses the calendar requests.
   - For an external app in **Testing**, add yourself as a test user. Google then ends the access after seven days, so publish the app or use the personal setup if the sync must keep running.
2. Set `GOOGLE_CLIENT_ID` in `wrangler.local.jsonc`, keep both cron triggers from the example file, and store the secret: `pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.local.jsonc`
3. Apply the migrations and deploy.
4. In Google Calendar create a calendar named **Qamra**. Google's server cannot create one for you.
5. In Qamra open Settings, then Connections, and press **Connect** under Google Calendar two-way sync. Allow both permissions.

What the sync does:

- It runs about every five minutes, and within about two minutes of a task change. It covers the last 7 and the next 60 days.
- Renaming, moving, finishing or canceling a task updates its event. Moving the event to another day moves the task. If both moved, Qamra wins.
- An hour you give a task's event in Google is kept. An event you delete in Google stays deleted until the task gets another day.
- Events that Qamra did not create are only read. Task events send no mail, ring no reminder and block no time.
- Disconnecting removes the cached events and the stored access. Events already in Google stay there.

### Phone app (PWA) and Web Push notifications

Qamra ships as an installable standalone PWA (`public/manifest.webmanifest` and `public/sw.js`). The Service Worker caches static app-shell assets only and never caches `/api/*` responses, so stale data is never shown as fresh. When you return to the app in the foreground, Qamra refreshes active views and recovers any open Hermes chat stream.

Because mobile browsers freeze background tabs, Qamra watches for new items in **Needs me** from the Worker's 1-minute cron and wakes your phone with encrypted Web Push notifications (VAPID + RFC 8291 `aes128gcm`). If VAPID is not configured, push stays off without affecting sync or the dashboard.

1. **Generate VAPID keys** once:
   `npx web-push generate-vapid-keys`
2. **Configure the Worker**:
   - Set `VAPID_PUBLIC_KEY` and `VAPID_SUBJECT` (e.g. `mailto:you@example.com`) in `wrangler.local.jsonc` (`vars` changes take effect on `wrangler deploy`).
   - Store the private key as a secret: `pnpm exec wrangler secret put VAPID_PRIVATE_KEY --config wrangler.local.jsonc`
3. **Apply the migration**:
   `pnpm exec wrangler d1 migrations apply qamra --remote --config wrangler.local.jsonc`
4. **Install on Android Chrome**: open Qamra over HTTPS, choose **Add to Home screen / Install app**, open the installed app, go to **Settings → Notifications**, and tap **Turn on notifications**. You can send a test alert and set quiet hours there.
5. **Cloudflare Access note**: `index.html` loads `/manifest.webmanifest` with `crossorigin="use-credentials"` so your Access session cookie is sent with manifest and Service Worker requests. Use a comfortable Access session duration on your phone so background manifest or Service Worker updates do not fail while a token is expired; once subscribed, incoming Web Push messages arrive directly through your browser's push service without needing an active Access session until you tap the notification.

## Roll back

- **Code:** `pnpm exec wrangler rollback --config wrangler.local.jsonc`
- **Data:** [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) restores any minute of the last 7 days on the free plan.
- **Stop reading a source:** use Disconnect in Settings. Also revoke the grant at the source.
- **Take it offline:** remove the custom domain. Or turn off the calendar link, or remove its `/calendar-feed/*` override, and then remove the Allow policy from the Access application. The policy alone does not stop the link. If Web Push is configured, also delete `VAPID_PRIVATE_KEY` (`pnpm exec wrangler secret delete VAPID_PRIVATE_KEY --config wrangler.local.jsonc`) or remove the cron trigger so background pushes stop too.
