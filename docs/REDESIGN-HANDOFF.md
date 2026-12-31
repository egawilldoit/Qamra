# Qamra redesign handoff

This is the non-sensitive redesign-specific handoff. The legacy operational
handoff remains unchanged; see the [migration inventory](ASTRYX-MIGRATION.md)
for evidence and remaining UI work.

## Phase 0 (merged)

Static Astryx Neutral-derived teal theme, shared button adapters, synthetic
local D1 browser harness, and CI with no deployment step.

## Phase 1

Native task views/counts and Work analytics use the same archived-aware
predicates. An empty loaded list is not replaced by a partial-source error.
The health popover names sources and affected scopes; the phone overlay is
bounded to the viewport. Today and work-list headers use Astryx; other legacy
view components remain tracked in the inventory. No schema migration or
production change. All four viewport/theme combinations pass the layout
checks. Initial-load performance remains a Phase 9 target.

### Phase 1 design inventory delta

| UI | Astryx components | Status |
|---|---|---|
| Shared page and section headers | Heading, Text, Badge | Migrated |
| Shared empty and loading states | EmptyState, Skeleton | Migrated |
| Health panel | Popover, Heading, Text | Migrated |
| Today and work list | PageHeader, TextInput | Partial; rows and task editing remain |
| Other screens | Shared states and headers where used | Partial |

See upstream [Astryx](https://github.com/meta/astryx), [Things 3](https://culturedcode.com/things/support/articles/4001304/),
and [Core Web Vitals](https://web.dev/articles/vitals). Use semantic headings,
a readable list width, scope-aware empty states, and lab measurements.

The visual review caught a cropped adaptive sheet on Android. The anchored
popover and block-level copy keep the scope heading visible. Tests wait for
loaded content before capturing screenshots.

65 unit tests passed, typecheck and build passed, 8 browser cases passed in the
full matrix and the final four layout cases passed again with screenshot
readiness checks. All 24 screen audits reported zero serious/critical axe
findings. Astryx doctor: 15 passes, zero warnings/failures.

| Local lab | LCP ms | CLS | Longest task ms |
|---|---:|---:|---:|
| Desktop light | 2616 | .0046 | 76 |
| Desktop dark | 1344 | .0046 | 85 |
| Android light | 5552 | .0048 | 1607 |
| Android dark | 3644 | 0 | 732 |

Initial JS gzip 313.80 kB; CSS 69.89 kB. Local lab Android CPU throttled 4×.
The performance milestone is still open; these values are not production RUM.

### CodeRabbit follow-up

All nine inline review threads addressed: preserve cached source details during
refresh errors, announce changes when the popover is open, order scope reports
by observation time (ties retain the problem), show newly observed project
errors, use named size tokens and Astryx Stack/Text, and use the theme's
secondary text token for row metadata. Today now keys reads by the effective
planning date, independently of the selected historical date; counts report
the planning zone and refresh when the day changes. The added historical-date
test delays settings. Regression: 66 unit tests, typecheck and build, 8/8
browser cases and 24 axe checks with zero serious/critical issues. Final local
lab LCP 2352/1588 ms (desktop light/dark) and 2812/3444 ms (Android); CLS
approximately zero; longest tasks 167/167/428/278 ms. Initial JS/CSS gzip
316.49/69.94 kB. Android local CPU/LCP targets remain a later optimization.

## Phase 2 — navigation

A single labelled workspace sidebar keeps Work, Money and Agents visible,
expands the current space, and shows a persistent Projects section. Collapsed
mode is remembered in this browser; project pins and recents also use
browser-local identifiers only. Archived projects are not offered. The phone
navigation uses the same structure in an Astryx Drawer. Breadcrumbs use
Astryx Breadcrumbs with real entity names; item routes have Back in the sticky shell header and the chat
can use the available content width. The task drawer also shows a breadcrumb
with its real title and originating view. Bots distinguish loading/error/empty.

Native task details are now managed by the validated `task` URL parameter
with an Astryx Drawer. Selecting a task pushes history; Back closes it;
direct links and reloads read the task from its own API. Closing a directly
opened link replaces its URL rather than navigating away. Keyboard sequences
and help ignore editable targets and dialogs.

Research: [TanStack search parameters](https://tanstack.com/router/latest/docs/guide/search-params)
for URL state; [Linear search](https://linear.app/docs/search) for the /
shortcut; [Linear favorites](https://linear.app/docs/favorites) for personal
sidebar shortcuts; [Astryx](https://github.com/meta/astryx) CLI reference for
Drawer, Breadcrumbs, Tooltip, Dialog and Stack. The native phone More menu
and some older navigation row primitives remain documented migration work.

Phase 2 final verification: 68 unit tests, typecheck, build, 12/12 real
browser matrix cases, and 30 axe audits with zero serious/critical findings.
New phase-specific screenshots capture every navigation surface in both themes;
previous phase screenshots remain historical evidence. Bot conversation
shows the synthetic environment's honest no-source state; no live message
was sent. Back remains visible in the shell after chat scroll; task breadcrumb
shows the originating view and actual title, and all three task entry points
were tested with links/history. Local lab (desktop light/dark LCP 5188/3716 ms,
Android 7732/4908 ms, CLS approximately zero; longest tasks 778/542/1441/1215
ms). Initial JS/CSS gzip 370.26/69.93 kB. The local speed targets are not met;
the final performance work remains open.

Phase 2 review follow-up: shared reactive project IDs keep both mounted
responsive sidebars synchronized, including breakpoint changes and persisted
pins. A saved task URL can reference a different parent after the task moves;
its breadcrumb uses the parent route's project query, not the task's current
project. Stop timer now uses a native Astryx Dialog on top of the native
task Drawer. The static centered layout compensates for the reset without
weakening CSP. The synthetic local browser tests start and stop through both
the task drawer and the global header, verify Escape closes only the nested
dialog, check breakpoint pin updates, and verify mismatched parent links.

Final review-fix verification: 68 unit tests, typecheck, build, 12/12 full
matrix browser cases, 34 accessibility audits with zero serious/critical
findings. Sixteen synthetic local timer requests succeeded (eight starts
and eight stops across the four environments); no real bot or production
interaction. Nested modal screenshots show centered, usable control on
desktop and Android. Local LCP desktop light/dark 1468/1360 ms, Android
4744/5236 ms, CLS 0, longest tasks 223/114/938/1215 ms. Initial JS/CSS gzip
370.56/69.99 kB. Final performance targets still require optimization.

## Phase 3 — global search and commands

The native Astryx CommandPalette replaces the browser's bulk-loaded work
list. It is lazy-loaded and keeps recent entities only in this browser
session. A bounded authenticated GET search groups tasks, projects, expenses,
bots, sessions and pages; literal substring matching preserves wildcard characters, bindings are
parameterized, and archived/deleted/retired data is excluded. An exact
visible label is prioritized before project/status matches. Recent IDs are
reprojected by the server (maximum five) to respect archive and source-title
policy changes, rather than reusing stale labels. No schema migration.

Search results open actual task drawers, project or item routes, and the
selected expense with its period. The palette's action mode uses `>`:
New task/expense, Start or Switch timer, Stop timer, Today, Archive current
project (confirmation) and `>archive <project name>` for targeted archive.
Morning plan and shutdown belong to Phase 6. Existing timer and project
mutations retain their guards; the start picker uses an idempotent retry
key. The centered static styles preserve CSP and 44/48px search controls.

Research: [Astryx](https://github.com/meta/astryx) CommandPalette/SearchSource
native grouping and keyboard behavior; [Linear Search](https://linear.app/docs/search)
recent/command workflow; [TanStack Query cancellation](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation)
abort stale requests; [Cloudflare D1 indexes](https://developers.cloudflare.com/d1/best-practices/use-indexes/)
for query cost. Search returns at most eight results per group and debounces
requests; literal substring matching may scan matching tables, so a result limit is not
a guaranteed row-read bound. No new index until measurements justify it.
The synthetic workload is small; no claim about production D1 CPU or reads.

Phase 3 exact local proof: 70 unit tests, typecheck/build, 16/16 real browser
matrix cases and 38 accessibility audits with zero serious/critical issues.
Each viewport/theme found and opened an exact task, expense, bot and project;
keyboard selection, recent revalidation, modal actions and confirmed
disposable project archive were exercised. The search test also verified no
old all-items bulk preload. The final exact-command regression confirms
`>archive current project` remains an action rather than a project-name query.
Initial JS/CSS gzip 369.34/70.11 kB, palette separate 13.00 kB. Local LCP
desktop 1500/1396 ms, Android 3096/7860 ms; CLS near zero; longest tasks
226/227/683/1225 ms. The final speed target remains open. New phase-specific
screenshots preserve prior phase evidence; no production data or live bot send.

Phase 3 review follow-up: eight CodeRabbit findings addressed (command-only
short archive, bounded timer input, eligible/non-archived task search and
start guard, retry lifecycle, stale Stop state, canonical source visibility
and expense ranking). The real local D1 regression exposed its shorter LIKE
pattern limit; literal INSTR/LOWER matching now handles 120-character
queries including literal wildcards. A synthetic lost start response
followed by close/stop/reopen proves a fresh timer session is created.
Final local validation: typecheck, 73/73 unit tests, build, 16/16 browser
cases and 38 axe audits (zero serious/critical). Initial bundle gzip
369.37/70.11 kB and lazy search 13.00 kB. Local LCP desktop light/dark
1292/1340 ms, Android 4120/5748 ms; CLS 0.000001 or lower. Longest tasks
233/204/888/1157 ms respectively. Phase 9 performance target still open.
