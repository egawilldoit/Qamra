# Qamra

Qamra (قمرة) is a private, read-only dashboard for one owner. It shows what needs you, what is running, today's plan, and what finished, from three sources:

- **EGA House**: tasks, projects, the plan for today and the timer.
- **T3 Code**: agent threads and their runs.
- **Hermes**: bots, scheduled jobs, deliveries and incidents.

Qamra never changes a source. It has no start, stop, reply, approve or schedule action. The only things it writes are its own: projects, mappings, pins, read position and settings.

Application testing and owner acceptance are still pending.

## How it works

```
Browser ── Cloudflare Access ── Worker ── D1
                                  │
             cron, every minute ──┼── EGA House MCP   (OAuth, public HTTPS)
                                  ├── T3 Code MCP     (OAuth, public HTTPS)
                                  └── Hermes gateway  (Workers VPC, loopback on the host)
```

- One Worker serves the API and the static files. It verifies the signed Access token on **every** request, static files included. A missing setting denies everyone.
- A cron trigger claims at most five due scopes per minute with a lease, reads them, and commits items, history and the cursor in one guarded D1 transaction. Page views never call a source.
- Each source has a fixed list of read operations. Any other tool name is refused before a request is made.
- A partial read never retires a row. Counts read "at least" when a contributing scope is stale, partial or missing.
- Hermes reports execution and delivery separately, and so does Qamra. A T3 run counts as completed only when T3 Code says so.
- Titles are replaced with aliases until the owner turns titles on in Settings.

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
| Scope reads with two Hermes bots | about 6,200 | |
| D1 rows written | 30,000 to 45,000 | 100,000 |
| D1 rows read | 1.5 to 3 million | 5 million |
| Outbound requests per run | up to 24 calls plus sign-in | 50 |

Each further Hermes bot adds about 720 scope reads per day.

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
8. **Connect.** Open Settings, then Connections. Nothing syncs until you connect a source. On the consent page choose read-only access.

### T3 Code endpoint

Run `t3 mcp url` on the machine that runs T3 Code and set the result as `T3_MCP_URL`. The Worker must be able to reach it over public HTTPS. T3 Code does not issue renewable access, so you reconnect when it expires.

### Hermes gateway

`gateway/hermes_gateway.py` listens on loopback only. It publishes four read tools and refuses to start unless its policy file is limited to reads.

1. Write a policy file from `gateway/policy.example.json` that names the bots Qamra may see.
2. Write a random token to a file that only you can read.
3. Copy `gateway/qamra-hermes-gateway.service.example` to your user units, fill in the paths, and enable it.
4. Create a Workers VPC service of type HTTP that points at `127.0.0.1:8765` through your existing tunnel, and add its ID to `vpc_services`.

An empty incident list does not prove health. Hermes evaluates alerts elsewhere, and Qamra never triggers that.

## Roll back

- **Code:** `pnpm exec wrangler rollback --config wrangler.local.jsonc`
- **Data:** [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) restores any minute of the last 7 days on the free plan.
- **Stop reading a source:** use Disconnect in Settings. Also revoke the grant at the source.
- **Take it offline:** remove the custom domain, or remove the Allow policy from the Access application.
