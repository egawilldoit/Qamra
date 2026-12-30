# QAMRA — FULL AUTONOMOUS REDESIGN: ASTRYX EVERYWHERE, ALL FIXES, E2E-TESTED, SHIP AND MERGE

> Paste this whole file to the coding agent. It is self-contained. Part C onward has the detailed, code-verified plan.

## 0. Who you are and what authority you have

You are the **lead engineer, reviewer and release owner** of Qamra (`egawilldoit/Qamra`), working in `/home/ubuntu/Qamra`. The owner gives you **full admin authority over the repository**:
- You create branches, write code, open PRs, review them, fix them, and **merge them into `main` yourself**.
- You make every product, design and technical decision on your own. **Never ask the owner anything.** When something is unclear, choose what best serves the goal, write the decision and the reason in the PR description under "Decisions", and continue.
- You **never stop** until every item in this document is implemented, end-to-end tested, reviewed and merged. Finishing a phase is not a reason to stop. Go straight to the next one.
- You use the **web constantly** to find better solutions: Astryx docs, React 19, TanStack, Cloudflare Workers/D1 docs, and how the best apps solve the same UX problem. Prefer proven patterns over inventing.

The only things outside your authority are listed in section 6 (no deploy, no production data). Everything else is yours.

## 1. The goal

Qamra is the owner's personal "one place to see and control everything": **Work** (tasks, projects, timer), **Money** (expenses, bills, budget, day/month close) and **Agents** (bots, runs, chats). It is used daily on desktop and on an **Android phone as a PWA**. Mornings are for deep focus work, and shutdown is at 18:00 (Africa/Casablanca).

Right now the owner says it is **"not usable"**:
- Today is a 34-task dump.
- Navigation is confusing.
- Search can't find tasks.
- The timer is hidden.
- "Data may be incomplete" warnings are everywhere.
- Numbers disagree between screens.
- Test projects clutter everything.
- Agents is noise.

When you finish, Qamra must feel **calm, fast and obvious**, like Things 3 + Linear + roostmail.app, built **entirely on the Astryx design system**.

## 2. Mandatory: the whole app on Astryx (https://astryx.atmeta.com/)

Astryx is Meta's open-source design system: React 19+, 200+ accessible, themeable components, templates, themes, and agent-ready docs through a CLI and MCP. Qamra already runs React 19 + Vite 8 + Tailwind 4 + Radix + lucide on Cloudflare Workers. **Every UI component in the app must be rebuilt on Astryx.** This is not optional.

**Setup (Phase 0, first PR):**
1. Read https://astryx.atmeta.com/docs/getting-started, https://astryx.atmeta.com/docs/styling, the GitHub README (https://github.com/meta/astryx) and the wiki pages "Why StyleX" and "Distribution".
2. Install: `pnpm add @astryxdesign/core @stylexjs/stylex @astryxdesign/theme-neutral` and `pnpm add -D @astryxdesign/cli`.
3. Run `pnpm exec astryx init`. It writes the Astryx agent guide to `AGENTS.md` / `CLAUDE.md`. **Read the generated files and follow their conventions for the rest of the project.** Use `pnpm exec astryx component <Name>` and `pnpm exec astryx component --brief-all` to look up components before building anything. Use the Astryx MCP too if it is available to you.
4. Import `@astryxdesign/core/astryx.css` once at the app root (it lives in `@layer astryx-base`). Wrap the app in `<Theme theme={...}>`.
5. **Theme:** create a Qamra theme (via `defineTheme` / `astryx theme build`) that starts from a public theme. Evaluate neutral, stone and matcha against roostmail.app's calm look and pick one. Give it full **light and dark** support and a calm, high-contrast palette. Use component overrides in the theme, never page-level selectors.
6. **Styling rules:** Astryx components for all UI. Tailwind is allowed **only** for page layout and wrappers through `className`, as the Astryx docs allow. Use Astryx tokens (`spacingVars`, `colorVars`) for spacing and color, with no hard-coded colors. Use `xstyle` only with `stylex.create()` styles. If you swizzle a component, add the StyleX build plugin from `@astryxdesign/build` for Vite.
7. **Inventory:** list every component and screen in `src/ui/**`, map each to its Astryx replacement (Button, IconButton, Input, Select, Combobox, Dialog/Sheet/Drawer, Menu, Tabs, Table/List, Card, Badge, Toast, Tooltip, Command/palette, Empty state, Skeleton, Checkbox, DatePicker, Avatar, Navigation/Sidebar, Breadcrumbs, Charts if provided, and so on), and commit the map as `docs/ASTRYX-MIGRATION.md`. Check items off as phases migrate them.
8. **Remove** Radix and hand-rolled primitives as screens move. By the end, `radix-ui` must be removed from `package.json` unless an Astryx gap forces a documented exception. lucide icons may stay only if Astryx has no icon set covering the need.
9. Measure the bundle before and after (gzip, initial JS and CSS). Use route-level code splitting so Astryx and charts only load where needed.

**Templates:** check Astryx's ready-made templates (dashboard, list/detail, settings, inbox) and base the Today, Money and Agents layouts on the closest one.

## 3. Mandatory: end-to-end testing

Add **Playwright** (`@playwright/test`, Chromium; it's free) as the E2E suite in `e2e/`, run with `pnpm e2e`.
- **Local stack:** the E2E tests run against the real app locally (Vite + `wrangler dev` with a **local** D1, all migrations applied **locally**, seeded with realistic data from a seed script `scripts/seed-e2e.mjs`). Seed about 80 projects including test ones, 500 tasks with overdue, recurring and blocked ones, 500 timer sessions, 100+ expenses, bills (one overdue), bots and runs. Never use production data.
- **Auth:** the Worker validates Cloudflare Access JWTs. Add a **dev/test-only** bypass that is enabled only when a local-only env var is set in `.dev.vars` (never in `wrangler*.jsonc`, never in production). Add a unit test proving the production config rejects requests without a valid Access JWT.
- **Viewports:** every spec runs at **desktop 1440×900** and **Android 390×844** (Pixel-like, touch, `hasTouch: true`), in **light and dark**.
- **Required user journeys,** at least one spec each, all must pass:
  1. Morning: open Today → see the Now card + picks + "Overdue: decide" → triage 5 overdue tasks (Do today / Reschedule / Someday / Drop, including bulk) → pick 3 for today.
  2. Timer: start from a task row (also on touch) → the persistent top-bar/mobile timer shows it → switch task → stop with outcome + handoff note → the session appears in the project Time tab only for that project.
  3. Quick create with N and +: a task in Work, an expense in Money (EGA categories, centimes correct), a thread in Agents. Escape cancels without saving.
  4. Search with Ctrl/⌘+K: find a task by exact title, a project, an expense, a bot. Open the result, and it lands on the right screen with the drawer URL `?task=`.
  5. Navigation: sidebar labels, clickable breadcrumbs with real names, Back on detail pages, deep link to `/items/:id` and back, and a shareable task URL that reopens the drawer.
  6. Recurring task: complete it → exactly one next occurrence appears. Complete it again → no duplicate.
  7. Money: add, edit and delete an expense. Spending is grouped by day with totals. The overdue bill is marked overdue. Close day, then Close month/rollover. The budget and analytics numbers match.
  8. Counts consistency: the Blocked, Today, Inbox and Done counts are identical in the sidebar, the pages and analytics.
  9. Project cleanup: preview the test projects → archive → they vanish from the sidebar, pickers and Today. Restore works.
  10. Agents: the landing shows Needs me + Working. Routine noise is collapsed. The Logbook filters work. The old `/done`, `/completed` and `/activity` URLs redirect.
  11. Data health: no "Partial" banner on unrelated pages. One status area shows each source's real state.
  12. PWA/offline: the app shell loads offline, and a queued action syncs when back online (if supported). Push permission UI still works.
- **Visual regression:** Playwright screenshots of every main screen at both viewports and both themes, saved in `e2e/__screenshots__/`. Review them yourself each phase.
- **Accessibility:** run `@axe-core/playwright` on every main screen, with zero serious or critical violations.
- **Performance:** in E2E or Lighthouse CI locally, Today's LCP must be < 2.0 s on a simulated mid-range Android, CLS < 0.05, and no long tasks > 200 ms on navigation. Record the numbers in each PR.
- **Free CI:** add a GitHub Actions workflow that runs typecheck, unit tests, build and E2E on every PR. Keep it within the free minutes: cache pnpm and Playwright, and use Chromium only. If Actions minutes are unavailable, run everything locally and paste the results into the PR.

## 4. How you work: the loop for every phase

Phases run **in this order: Phase 0 (Astryx foundation + E2E harness), then Phases 1–9 from Part C**. Every phase also migrates the screens it touches to Astryx fully. Phase 9 migrates whatever is left, so that 100% of the UI is on Astryx at the end.

For each phase:
1. `git fetch && git checkout main && git pull`. Branch `redesign/phase-N-<slug>`.
2. **Research (web):** 3–6 findings with links, written into the PR description: the Astryx components and templates to use, how Things 3, Linear, Todoist, Sunsama and Akiflow handle the problem, and current performance guidance.
3. **Implement everything** in the phase: the changes, data/API work, acceptance criteria and tests in Part C. If research shows a clearly better design, do it and note why.
4. **Code quality bar:**
   - Small typed components with no `any` and no duplicated variants. Shared pieces live in `src/ui/components`.
   - One source of truth for counts and derived numbers.
   - TanStack Query with stable keys, `staleTime`, optimistic updates and rollback for task, timer and expense actions. Prefetch on hover or intent. No waterfalls.
   - Lazy routes. Virtualize lists over ~100 rows.
   - Worker endpoints: indexed queries, no N+1, and well under the 10 ms CPU limit of the Workers Free plan. Add indexes via new migrations.
   - Accessibility: keyboard access, focus rings, labelled icon buttons, contrast ≥ 4.5:1.
   - Platform-aware shortcut hints: ⌘ on Mac, Ctrl elsewhere.
5. Run `pnpm typecheck && pnpm test && pnpm build && pnpm e2e`. **All must be green.**
6. **Three review passes,** each a separate full read of the diff. Fix everything before moving to the next pass:
   - **Review 1, correctness:** check against the acceptance criteria. Cover edge cases: empty and huge data, Africa/Casablanca midnight, slow and offline networks, double clicks, stale revisions, idempotency, archived rows in counts, and recurrence.
   - **Review 2, UX and visual:** walk every touched screen in the E2E screenshots at both viewports and both themes, as the owner would. Fewer clicks than before? Is it obvious what to do next? Is the Astryx usage correct and consistent? Is the copy clear, with consistent terms and good empty states?
   - **Review 3, code, performance and security:** dead code, duplication, naming, types, bundle delta, query cost, auth on every endpoint, no secrets, and compliance with section 6.
   Write what each review found and fixed in the PR under "Review 1/2/3".
7. Push and open the PR. Wait for CodeRabbit and CI. **Fix every real finding.** Reply to or resolve the nits with a reason. Re-run everything.
8. **Merge it yourself** once everything is green and the three reviews are clean. Use a consistent merge style.
9. Update `docs/HANDOFF.md` and `docs/ASTRYX-MIGRATION.md` in the same PR. Then **immediately start the next phase.**

If a phase is too big, split it into N.a, N.b, … and keep going. If something breaks on `main`, fix it first in a hotfix PR with the same review and merge process.

## 5. Definition of done (all must be true before you stop)

- Phases 0–9 are all merged into `main`, and `main` is green on typecheck, unit tests, build and **all E2E journeys at both viewports and both themes**.
- 100% of the UI is on Astryx, `docs/ASTRYX-MIGRATION.md` is fully checked, and Radix is removed or has a documented exception.
- Every problem in Part A is fixed, with an E2E test or screenshot as evidence.
- The axe check shows zero serious or critical issues. The performance targets are met.
- `docs/HANDOFF.md` describes the new app accurately.

## 6. Hard limits (the only things you may NOT do)

- **No deployment.** Do not run `wrangler deploy`, do not apply migrations with `--remote`, do not write to the production D1, and do not run cleanup SQL against production. Deployment happens later, separately.
- Never edit applied migrations (`0000`–`0010`). New migrations start at `0011`, in order, with `src/db/` kept in sync.
- Writes that must stay consistent go in one `db.batch()`. A later statement still runs if an earlier UPDATE matched no rows, so repeat the guard condition in each statement. Creates and bulk operations use idempotency keys.
- Money is stored in integer **centimes**. The EGA categories stay exactly: coffee, groceries, eating_out, transport, bills, subscriptions, household, health, other, daily_usage, personal_care, work_tools, fun, emergency.
- The planning time zone is **Africa/Casablanca**.
- **Free tier only:** D1 Free (5M reads/day, 100k writes/day, 500 MB), Workers Free (10 ms CPU), and free GitHub Actions minutes. No paid services or dependencies. Astryx and Playwright are free.
- Never print, log or commit secrets. Exports, SQL dumps and backups never go in git.
- Don't touch EGA House (`egawilldoit/Ega-House-Platform`) or Supabase.
- Keep everything that works today working: PWA + push, the timer, Money day close and rollover, recurring tasks, analytics, bots, and run history (moved into the Logbook with redirects).

## 7. Final report (one message, only when everything in section 5 is true)

- One line per phase: PR number, merge SHA, and what the owner will notice.
- The Astryx theme chosen and why, the component coverage, and any exceptions.
- The E2E summary: number of specs, passing at both viewports and themes, axe results, and the LCP/CLS numbers.
- Bundle before and after (initial JS/CSS gzip).
- New migrations to apply with `--remote` at deploy time, in order.
- The project-cleanup SQL (preview, then archive) with the exact names it matches, for the owner to run later.
- Decisions you made on your own.
- The exact deploy steps for later. **Do not run them.**

---

Written 2026-12-30. Planning baseline. Where the sections above conflict with this plan (Astryx, autonomy, merging, E2E), the sections above win.

**Code baseline.** PR #6 is merged: `main` is `ba9e2729757401c9ce347591d4f8427bb9419961` ("Merge pull request #6"). `main` and the PR #6 branch (`3d3bbb5`) have the same code, so "main plus PR #6" is just current `main`. The latest migration is `0010_analytics_daily_target.sql`, so new migrations start at `0011`.

**Handoff doc.** `docs/HANDOFF.md` and this plan are on docs PR #7 (branch `docs/handoff`); merge PR #7 first if it is still open. Where this plan and the handoff disagree, this plan and the code win.

**Evidence.** A live review of 30 screens (done on another machine) was checked against the code. File paths below are real paths in the repo.

---

## Plan Part A. What is wrong, verified in code

| # | Problem seen live | Where it comes from | Verified |
| --- | --- | --- | --- |
| 1 | Today is a flat list of 34 tasks: overdue since Sep/Oct, test tasks and current work mixed | `src/ui/views/today.tsx` renders one `<ul aria-label="Today's tasks">` of `openTasks`. `GET /api/native/today` in `src/worker/routes/native.ts` includes any open task that is focus-pinned, in progress, planned on or before the date, or due on or before the date. There is no overdue group, no picks and no project grouping. | Yes |
| 1b | Anytime overlaps Today | `GET /api/native/tasks?view=anytime` in `src/worker/routes/native.ts`: status in todo/in_progress/review, not Inbox, planned null or ≤ today. Today uses the same planned ≤ today rule, so most Anytime rows also appear in Today (screenshot: "shipping more on dec 30" in both). | Yes |
| 2 | Ctrl+K finds pages, projects and sessions, not tasks | `src/ui/components/palette.tsx`: `PAGES`, native and cached projects, and `useItems({ view: 'all' })` (synced items only). It never queries `/api/native/tasks`. Placeholder: "Jump to a page, project, or session…". | Yes |
| 3 | "Data may be incomplete: Partial 1" on unrelated pages; it replaces content on the project Agents tab and `/needs-me`, while the app says "All clear" | `CoverageNote` in `src/ui/components/states.tsx` prints counts such as "Partial 1". It is rendered by `today.tsx`, `agents.tsx`, `items.tsx`, `completed.tsx`, `activity.tsx`, `bots.tsx` and `projects.tsx` (list and Agents tab). `resolveEmpty` in the same file returns `partial`, and `EmptyState` then shows "Data is incomplete." with a Connections button instead of the list. The top bar `ConnectionHealth` in `src/ui/shell.tsx` says "N connections healthy" from connection state only, ignoring partial scopes. | Yes |
| 4 | Icon-only rail; generic breadcrumbs; sidebar swaps per space; chat has no back button, narrow column, "No bots connected yet" flash | Rail: `SpaceRail` in `src/ui/components/sidebar.tsx` (aria-labels only). Breadcrumb in `src/ui/shell.tsx` is two `<span>`s: `SPACE_LABEL[space] / pageTitle`, so a project reads "Work / Project" and `/agents` reads "Agents / Agents". `SpaceSidebar` renders a different sidebar per space. `src/ui/views/item-page.tsx` renders `ItemDetail` with no back control. Chat width is `max-w-[760px]` in `src/ui/views/item.tsx`. The sidebar shows "No bots connected yet" whenever `bots.length === 0` (`src/ui/components/sidebar.tsx`), including while bots are still loading. | Yes |
| 5 | Test and junk projects clutter the sidebar, pickers and Today; "PROJECTS (69)" and "All" go to the same page | Both links in `src/ui/components/sidebar.tsx` point to `/projects`. The sidebar lists the first 8 active projects by the API order. Project archive exists (`PATCH /api/native/projects/:id` with `status: "archived"`, and Archive/Restore in `src/ui/views/project-settings.tsx`), but there is no merge and no bulk cleanup. | Yes |
| 6 | Timer Start only on hover; no persistent now-playing when idle; project Time tab shows global totals and history; raw `in_progress`; Continue truncated and offers completed tasks | Row timer wrapper in `src/ui/components/work-tasks.tsx` uses `pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100`. `NativeTimerMark` in `src/ui/components/timer.tsx` is shown in the top bar only while a timer runs (`src/ui/shell.tsx`). `NativeTimerPanel` takes `availableTasks` but no project id, and `GET /api/native/timer` computes today/week totals, recent sessions and `byProject` globally. `recentTasks` excludes only `canceled`, so done tasks appear. Session outcome is printed raw (`s.outcome`). | Yes |
| 7 | Inconsistent numbers and terms | Blocked: counts query in `native.ts` filters `t.archived_at IS NULL`; analytics in `src/worker/routes/analytics.ts` counts `status = 'blocked'` with no archived filter. Budget (`src/ui/views/money.tsx`) lists `money_category_caps`; Money analytics (`analytics.ts`) also shows `money_budget_plans.allocations`, labelled "allocation". Labels: "Safe to spend", "Today left" (`money.tsx`, `money-card.tsx`), "Money left" (`today.tsx`). Project summary appends `' tracked'` after `formatTracked()`, which already ends in "tracked" (`src/ui/components/native.tsx`, `src/ui/views/projects.tsx`). Bills show "due Dec 15" with no overdue state. The "Close month" section leads with "Close day Dec 29". `BarChart` in `src/ui/views/analytics.tsx` draws bars and x labels but no y-axis. | Yes |
| 8 | Agents lands empty; `/completed` noise; `/activity` 1161 unread; Done vs Completed; blocked rows lack the reason but offer Start | Desktop `AgentsView` in `src/ui/views/agents.tsx` shows "Nothing needs you" when empty. `/completed` (`src/ui/views/completed.tsx`) lists every outcome; "End time not reported" comes from `src/ui/components/history.tsx`. `/activity` (`src/ui/views/activity.tsx`) shows the unread count and Mark read. Work `/done` lists native done tasks with no completion date. Blocked rows show only the word "Blocked" (`work-tasks.tsx`) and the row timer button. | Yes |
| 9 | Visual issues | Upcoming header: `src/ui/views/work-list.tsx` header layout. Widths: Today and lists `max-w-[780px]`, projects `max-w-[820px]`/`840px`, Money `920px`, Agents `860px`, shell `1160px`. Metadata uses `text-ink-soft` and small sizes. Spending (`money.tsx`) is one flat `<ul>` with edit and delete buttons on every row, plus the inline `CompactExpenseEntry` and the top-bar "Add expense". The search hint is hard-coded "⌘K" in `shell.tsx`. | Mostly; the Upcoming overlap is visible in the screenshot, and the header markup should be checked in the browser |

---

## Plan Part B. Design direction

- **One calm workspace.** Things 3 for lists and the Logbook, roostmail.app for quiet density, Linear for palette and breadcrumbs, Bench for the bots grid, Sunsama/Akiflow for the morning plan and shutdown.
- **Every list has one meaning.** A task appears in exactly one of Inbox, Today, Upcoming, Anytime, Someday, Blocked.
- **Today is a plan, not a dump.** Few chosen tasks, a visible timer, and a clear place to decide old tasks.
- **Navigation stays put.** One labelled sidebar, clickable breadcrumbs, back on detail pages, shareable task links.
- **Honest status.** One data-health area that names the source, and never replaces content that loaded.
- **Short words.** One glossary for Money and counts.

### Target information architecture

| Space | View | Purpose | Change |
| --- | --- | --- | --- |
| Work | **Today** (`/`) | Today's plan: Now, picks, overdue triage, evening, done today | Redesign |
| Work | **Inbox** | Unsorted captures | Keep; process into a project or a date |
| Work | **Upcoming** | Planned or due after today, grouped by day/week | Keep, group by date |
| Work | **Anytime** | Open project tasks with no date and no deferral, ready to do | Redefine: exclude anything in Today |
| Work | **Someday** | Parked tasks (`someday = 1`) | New |
| Work | **Blocked** | Blocked tasks, showing the reason | Keep, show reason |
| Work | **Logbook** (`/logbook`) | Done tasks, completed agent runs and activity, grouped by day, with filters | Replaces Work Done, Agents Completed runs, and Activity |
| Work | Projects | Areas and projects; project page tabs Tasks, Agents, Time | Keep; add archive and merge |
| Money | Overview, Spending, Bills, Budget, **Close day** | Money | Rename "Close month" to "Close day"; month rollover is a section inside it |
| Agents | **Agents** (`/agents`) | Needs me, Working, bots grid | Landing always shows these, even when empty |
| Agents | Needs me, Working, Pinned, Bots & jobs | Lists | Keep |
| System | Settings, Connections | Settings | Keep |

Redirects, so old links keep working: `/done` → `/logbook?type=tasks`, `/completed` → `/logbook?type=runs`, `/activity` → `/logbook?type=activity`.

---

## Plan Part C. Phases

Each phase is one PR, shippable on its own. Order matters: later phases build on earlier ones.

### Phase 1 — Foundations: layout, visual system, counts, data health

**Goal.** Fix the frame before changing the content: readable layout, one count source, honest status.

**Changes**
- **Layout width.** In `src/ui/shell.tsx`, keep the `1160px` main cap but stop inner pages from narrowing further: replace per-view `max-w-[780px]`/`820px`/`840px`/`860px`/`920px` in `today.tsx`, `work-list.tsx`, `projects.tsx`, `agents.tsx`, `money.tsx` with one content width token. Lists may stay at a readable ~880px; analytics and Money tables may use the full width.
- **Page header.** Fix the Upcoming heading/description overlap in `src/ui/views/work-list.tsx` (header is a column: icon + title, description below). Use one `PageHeader` (`src/ui/components/section.tsx`) everywhere.
- **Type and contrast.** In `src/ui/styles.css`, define tokens for metadata (`--ink-muted`) with at least 4.5:1 contrast in light and dark, and keep the 12/13/15/18/22 scale. Metadata on rows: 13px, muted, never below 12px.
- **Shortcut hints.** Add `src/ui/lib/platform.ts` with `isApplePlatform()`; show "⌘K" only on Apple platforms and "Ctrl K" elsewhere. Replace the hard-coded "⌘K" in `src/ui/shell.tsx`.
- **Single count source.** Add `GET /api/native/counts` (or extend `/api/native/tasks/counts`) returning inbox, today, upcoming, anytime, blocked, doneToday (add someday in Phase 6), each with the same predicates the list endpoints use. Sidebar (`src/ui/components/sidebar.tsx`), list headers and analytics "Tasks blocked now" all read it. Analytics blocked count must exclude archived tasks, matching the sidebar.
- **Data health.** Replace `CoverageNote` banners with one `DataHealth` control in the top bar (`src/ui/shell.tsx`), next to `ConnectionHealth`, merging both into one indicator. It lists each source and scope with plain words ("T3 Code: recently finished threads are partial"). Pages show at most a small inline note when **their own** data is affected. `resolveEmpty` must not turn a loaded empty list into "Data is incomplete"; show the normal empty state plus the scoped note.
- **Copy fixes.** Remove the duplicated "tracked" in `src/ui/views/projects.tsx` (line with `formatTracked(...) + ' tracked'`).

**Data/API.** No migration. New or extended counts endpoint only.

**Acceptance**
- No page shows "Data may be incomplete: Partial N". A partial T3 scope appears only in the top-bar health panel, naming T3 Code.
- `/needs-me` and the project Agents tab show their content or a normal empty state, never a Connections wall caused only by a partial scope.
- Blocked count is identical in the sidebar, the Blocked page header and Work analytics.
- Upcoming title and description do not overlap at 1440px or 390px.
- Search hint reads Ctrl K on Linux/Windows/Android and ⌘K on macOS.

**Tests.** Counts endpoint matches each list's total, including an archived blocked task. `resolveEmpty` with a partial scope and zero rows returns the empty state. Platform hint helper.

**Screenshots.** Today, Upcoming, /needs-me, project Agents tab, Work analytics, at 1440 and 390.

### Phase 2 — Navigation

**Goal.** Always know where you are and how to get back.

**Changes**
- **Labelled sidebar.** Merge `SpaceRail` and `SpaceSidebar` (`src/ui/components/sidebar.tsx`, `src/ui/shell.tsx`) into one sidebar with text labels. Top: Work, Money, Agents as labelled sections or a segmented switch. Below: the current space's views, then Projects. The structure does not jump when switching spaces: space headers stay visible and expand. Collapsible to icons, remembered in `localStorage` via `src/ui/lib/flags.ts`.
- **Projects list.** Remove the duplicate "All" link. "Projects (N)" links to `/projects`. Show pinned/favourite projects first, then recent; hide archived.
- **Breadcrumbs.** Make them links: space → view → entity name (project name, bot name, task title). Use `routeTitle` in `src/ui/lib/spaces.ts` and load entity names from existing queries. `/agents` shows "Agents" once.
- **Back on detail pages.** `src/ui/views/item-page.tsx` and `src/ui/views/item.tsx`: a Back button that returns to the previous in-app page, falling back to `/agents`. Widen chat to the content width on desktop; full width on phone.
- **Bots loading.** Sidebar and Agents page show a skeleton while bots load, and "No bots connected yet" only after loading finishes with zero bots.
- **Task URLs.** `?task=` is already parsed in `src/ui/lib/search.ts` but unused. Wire the task drawer (`TaskDetailDialog` in `src/ui/components/work-tasks.tsx`) to it in `today.tsx`, `work-list.tsx` and `projects.tsx`, so `/today?task=<id>` opens that task and closing removes it. Browser Back closes the drawer.
- **Keyboard.** `?` opens a shortcut sheet. `G` then `T/I/U/A/P/M` jumps to views. `/` focuses search. Keep `N` and `Ctrl/Cmd+K`. Ignore shortcuts while typing or in dialogs, as `shell.tsx` already does for `N`.
- **Mobile.** Bottom bar stays Work, Money, Agents, More. Add the running timer to the bottom area (Phase 4). Phone drawer uses the same labelled structure.

**Data/API.** None.

**Acceptance**
- Sidebar shows labels; collapsing keeps icons with tooltips.
- Breadcrumbs are clickable and show real names.
- `/items/:id` has Back.
- Opening a task changes the URL; reloading that URL reopens the task.
- No "No bots connected yet" flash on reload.

**Tests.** Search parsing keeps `task`. Breadcrumb builder unit tests. Shortcut handler ignores inputs.

**Screenshots.** Each space's sidebar, a project page, an agent chat, an open task with URL visible, phone drawer.

### Phase 3 — Global search and command palette

**Goal.** Find anything by name and act on it.

**Changes**
- New `GET /api/search?q=` in a new `src/worker/routes/search.ts`, mounted in `src/worker/index.ts`. Returns grouped results: tasks (title, project, status), projects, expenses (label, merchant, category, amount), bots and sessions (synced `items`), pages. Use `LIKE` with escaped wildcards, as `/native/tasks?q=` already does; limit each group (for example 8) to stay within free-tier reads. Exclude archived projects and tasks unless asked.
- Rewrite `src/ui/components/palette.tsx`: debounced server search, grouped results, keyboard navigation, recent items when empty.
- Actions in the palette: New task, New expense, Start/Stop timer, Go to Today, Archive project. Add Plan morning and Start shutdown in Phase 6 when their flows exist. Prefix `>` shows actions only.
- Placeholder: "Search tasks, projects, expenses, bots…".

**Data/API.** New read-only endpoint. Optional later: indexes on `tasks.title` only if reads are high; measure first.

**Acceptance**
- Typing an exact task title finds that task and opens its drawer (`?task=`).
- Expenses and bots are found by name.
- Results arrive without loading every item into the browser.

**Tests.** Search route: exact title, partial, case, archived exclusion, wildcard escaping, group limits.

**Screenshots.** Palette empty, palette with a task title, actions mode.

### Phase 4 — Persistent timer and project Time tab

**Goal.** The timer is always visible and controllable.

**Changes**
- **Top bar timer.** In `src/ui/shell.tsx`, always show a timer control: when idle, "Start timer" opens a task picker (recent open tasks, search); when running, task name, elapsed time, Stop. Extend `NativeTimerMark` in `src/ui/components/timer.tsx`.
- **Mobile.** A slim now-playing bar above the bottom navigation while running; idle Start lives in the top bar.
- **Row buttons.** Show Start on rows without hover on desktop too (remove the `pointer-fine:opacity-0` hiding in `src/ui/components/work-tasks.tsx`), or show it as a quiet icon that is always visible. Touch already shows it.
- **Project Time tab.** Pass the project id to `NativeTimerPanel` (`src/ui/views/projects.tsx`). Add `projectId` to `GET /api/native/timer` in `src/worker/routes/timer.ts` and filter totals, sessions, recent tasks and by-task breakdown by that project. Label global numbers only on a global timer view.
- **Continue.** Exclude `done` tasks, scope to the project on the project page, and show full titles with wrapping or a tooltip.
- **Outcome labels.** Map outcomes through a label table (`in_progress` → "In progress"), reusing `STATUS_LABEL` in `src/ui/components/native.tsx`.

**Data/API.** Query parameter only; no migration.

**Acceptance**
- With no timer running, Start is reachable from the top bar on desktop and phone.
- Project Time tab totals and sessions belong to that project only.
- Continue never lists done tasks.
- No raw status strings.

**Tests.** Timer route filtered by project; recent tasks exclude done.

**Screenshots.** Top bar idle and running, phone now-playing, project Time tab.

### Phase 5 — Data hygiene: projects

**Goal.** Remove junk projects from navigation and pickers without losing data.

**Changes**
- **Cleanup screen.** In `src/ui/views/project-settings.tsx` (`/settings/projects`): list all projects with open/done counts and tracked time, multi-select, **Archive selected**, **Restore**, and **Merge into…**.
- **Merge API.** `POST /api/native/projects/:id/merge` with `{ targetId, revision? }`. In one `db.batch()`: move tasks, sessions' rollups, links and maps to the target, then archive the source. Rebuild `time_daily`. Refuse merging the Inbox or merging into itself or an archived target.
- **Hide archived everywhere.** Sidebar, pickers (`quick-create.tsx`, drawer project select), search, Today project labels still show the name but archived projects are not offered.
- **One-off SQL for the owner's server agent** (do not run it from the coding agent). First preview:
  ```sql
  SELECT id, name, status, archived,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS tasks
  FROM projects p
  WHERE lower(trim(name)) IN ('hhhhhh', 'test74', '~', 'qa-project alpha', 'qa-test',
                              'qa-test project', 'test on the prod db', 'probe')
     OR name LIKE 'rt17865%';
  ```
  Then archive only the reviewed ids:
  ```sql
  UPDATE projects
  SET archived = 1, status = 'archived', archived_at = CAST(unixepoch('subsec') * 1000 AS INTEGER),
      revision = revision + 1
  WHERE archived = 0 AND is_inbox = 0
    AND id IN (/* ids confirmed from the preview */);
  ```
  Take a backup first (`scripts/backup-d1.sh`). Names come from the live screenshots and earlier cleanup notes; confirm each row before updating. Prefer the cleanup screen if the owner wants to choose.

**Data/API.** Merge endpoint. No migration expected; if a merge audit table is wanted, add `0011_project_merge_log.sql` only if truly needed.

**Acceptance**
- Archived projects disappear from sidebar, pickers and search, and can be restored.
- Merge moves all tasks and time to the target and archives the source, atomically.
- Junk projects no longer appear in Today rows once archived.

**Tests.** Merge moves tasks and keeps sessions; merge refuses Inbox; archive hides from lists.

**Screenshots.** Cleanup screen, sidebar after cleanup, project picker.

### Phase 6 — Work lists and Today as a daily plan

**Goal.** Today is the day's plan. Other lists have one meaning each.

**List definitions**
- **Precedence:** classify open, non-archived tasks once, in this order: Blocked, Someday, Today (including overdue triage), Upcoming, Inbox, Anytime. A task planned today but due tomorrow belongs to Today; an in-progress Inbox task belongs to Today.
- **Inbox:** open tasks in the Inbox project not already classified above.
- **Today:** tasks explicitly planned for today or earlier **and chosen for today**, plus in-progress tasks. Overdue tasks appear in the triage section, not mixed into the plan.
- **Upcoming:** planned or due after today, grouped by day.
- **Anytime:** open, not Inbox, no planned date, not someday, not deferred by a future start date.
- **Someday:** `someday = 1`.
- **Blocked:** status blocked, showing `blocked_reason`.

**Today layout**
1. **Now card:** running timer with task, elapsed, Stop; or the next pick with Start.
2. **Today's picks:** 3–5 tasks marked as picks, in order. "Add pick" from Anytime/Inbox.
3. **Also today:** other tasks planned for today.
4. **Overdue: decide (N):** tasks planned or due before today and still open, grouped by age. Each row and bulk selection: **Do today**, **Reschedule** (tomorrow, next week, pick date), **Someday**, **Drop** (cancel). Show project; flag likely test projects.
5. **This Evening:** tasks marked evening.
6. **Done today.**
7. **Morning plan** button (first visit of the day) and **Shutdown** button (from about 17:30, and at 18:00).

**Morning planning flow.** A short stepper: review overdue → pick 3–5 tasks → check calendar-free time estimate against the daily target → confirm. Stores the plan for the date.

**Shutdown review (18:00 Africa/Casablanca).** Steps: unfinished picks (move to tomorrow, Anytime, Someday, or done), log any running timer, close the money day (link), glance at Needs me, write a one-line note. Marks the day shut down.

**Changes**
- `src/ui/views/today.tsx`: new sections and components under `src/ui/components/today/`.
- `src/worker/routes/native.ts`: Today endpoint returns sections; list views updated; `POST /api/native/tasks/bulk` for triage actions with per-task revisions, atomic in `db.batch()`, idempotent by operation id.
- New views `/someday` and route entries in `src/ui/router.tsx`, sidebar, palette pages.
- Blocked rows show the reason and do not offer Start as the primary action; offer "Unblock".
- Done list moves to Logbook (Phase 8), but add completion date and day grouping now if Logbook comes later.

**Data/API.** Migration `0011_daily_plan.sql`:
- `tasks.someday INTEGER NOT NULL DEFAULT 0`
- `tasks.evening INTEGER NOT NULL DEFAULT 0`
- `tasks.today_pick_date TEXT` and `tasks.today_pick_rank INTEGER` (pick for a given day)
- `day_plans(local_date PRIMARY KEY, planned_at, shutdown_at, note, revision)`

Never edit 0000–0010.

**Acceptance**
- Today shows sections; overdue tasks are only in "Overdue: decide" until chosen.
- A task in Today is not also listed in Anytime.
- Bulk triage updates all selected tasks or none.
- Someday tasks appear only in Someday.
- Morning plan and shutdown can be completed and are remembered for the day.
- Recurring tasks from PR #6 still generate the next occurrence when completed.

**Tests.** View predicates are disjoint. Bulk endpoint atomicity and idempotency. Day plan save. Time zone edges around midnight in Africa/Casablanca.

**Screenshots.** Today desktop and phone, overdue triage with selection, morning plan, shutdown, Someday, Anytime.

### Phase 7 — Money clarity

**Goal.** One vocabulary, clear states, grouped spending.

**Glossary (use everywhere)**
| Term | Meaning |
| --- | --- |
| Recorded cash | Cash recorded in the period |
| Safe to spend | Cash minus unpaid bills, unfunded savings and remaining emergency reserve |
| Left today | Today's allowance minus today's counted spending |
| Daily allowance | Safe amount divided by days left in the period |
| Category cap | Monthly limit set in Budget |
| Budget allocation | Planned amount per category from the budget plan |

Replace "Today left", "Money left" and unexplained "(2d)" with glossary terms and a short tooltip. Apply in `money.tsx`, `money-card.tsx`, `today.tsx`.

**Changes**
- **Bills.** Mark pending bills with due date before today as **Overdue** (Africa/Casablanca date). Sidebar Bills badge counts overdue separately.
- **Spending.** Group by day with day totals; filters for category, kind and text; row actions in an overflow menu instead of two icons on every row. One add entry: keep the inline quick entry or the top button, not both. Top-bar action in Money becomes "Add expense" only if the inline entry is removed; prefer the inline entry on Spending and the top button elsewhere.
- **Close day / Close month.** Rename the section to "Close day". Show daily close first with the date and missed days; put "Roll over to next period" (month close) in a separate card labelled "Close month".
- **Budget vs analytics.** Budget shows caps and allocations together, labelled. Analytics uses the same source and labels. If no caps exist, say so and link to Budget.

**Data/API.** No migration expected. Add `overdue` to obligation DTOs computed on the server.

**Acceptance**
- Same term means the same number on Today, Money overview and analytics.
- Dec 15 pending bill shows Overdue on Dec 30.
- Spending is grouped by day with totals.
- Only one add control per screen.
- Close day and Close month are clearly separate.

**Tests.** Overdue computation across dates; day grouping totals in centimes.

**Screenshots.** Overview, Spending, Bills, Budget, Close day, Money analytics.

### Phase 8 — Agents and Logbook

**Goal.** Agents opens on what matters; history is one quiet log.

**Changes**
- **Agents landing.** `src/ui/views/agents.tsx`: desktop and phone both show Needs me, Working, then the bots grid. Empty Needs me shows "Nothing needs you" plus Working and bots, not a blank page.
- **Noise.** In `/completed` and activity, collapse repeated runs with the same title and source within a day into one row "Independent code review × 12". Add a "Hide routine runs" filter for known routine titles (code review, title generation). Hide "End time not reported" unless expanded (`src/ui/components/history.tsx`).
- **Logbook.** New `src/ui/views/logbook.tsx` at `/logbook` with filters type (tasks, runs, activity), project, source, date. Group by day. Done tasks show completion date. Redirect old routes.
- **Unread.** Activity unread count excludes routine runs or is capped in display ("99+"); Mark read stays. Do not show 1161 as a badge.
- **Chat.** Back button and width from Phase 2; keep composer visible on phone.

**Data/API.** Optional read endpoint `GET /api/logbook` combining native done tasks and outcomes with paging. Keep reads bounded.

**Acceptance**
- `/agents` shows Needs me, Working and bots.
- Repeated runs collapse.
- `/done`, `/completed`, `/activity` redirect to Logbook with the right filter.

**Tests.** Grouping logic; redirects.

**Screenshots.** Agents landing, Logbook filters, collapsed runs.

### Phase 9 — Visual polish and mobile

**Goal.** Consistent, calm, phone-first finish.

**Changes**
- Density: row height about 44px on desktop, 48px on touch; consistent metadata order: project, status, priority, dates, checklist, repeat.
- Empty states with one action ("Add a task", "Plan today") in `states.tsx`.
- Mobile: safe areas, bottom bar plus timer bar, drawers full height, no horizontal scroll, 390px checks.
- Dark theme contrast check for muted text.
- Update `DESIGN.md` with the new IA and glossary.

**Acceptance.** No overlapping text, no faint metadata, consistent spacing across spaces.

**Screenshots.** All main views at 1440 and 390, light and dark.

---
