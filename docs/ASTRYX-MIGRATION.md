# Astryx migration inventory

Phase 0 foundation. Neutral is the maintained, true-neutral palette closest to the desired quiet, content-first look; Stone is warmer and more decorative, Matcha is more organic/wellness-oriented. Qamra extends Neutral with its teal accent, with both light and dark variants. The CLI-generated static theme and CSS preserve the existing strict CSP; no runtime style injection is necessary. The existing preference still controls both systems. Use the CLI component reference for actual supported names and props before implementing each replacement.

## Shared infrastructure

- [x] Install compatible Astryx Core, CLI, Neutral and StyleX.
- [x] Generate agent guide and theme; import at app root. Compile theme static for CSP.
- [x] Replace shared button and icon-button implementations with Astryx adapters, preserving native event/ref/submit contracts.
- [ ] Replace selectable/field/chip adapters following their form semantics. Astryx calls its single selector **Selector**, not Select.
- [ ] Replace Radix dialogs and remaining Radix use, keep only documented gaps.
- [ ] Migrate remaining page compositions and remove legacy color aliases when all consumers move.

| Existing file | Intended Astryx replacement | Status |
|---|---|---|
| `src/ui/components/actions.tsx` | Button, DropdownMenu, Dialog | Pending |
| `src/ui/components/bot-chat.tsx` | AI Chat template, TextArea, IconButton, Button, List | Pending |
| `src/ui/components/button.tsx` | Button, IconButton (done); TextInput, TextArea, Selector, Field, Chip (pending adaptation) | Partial: buttons migrated |
| `src/ui/components/chat-jobs.tsx` | List, Badge, Button | Pending |
| `src/ui/components/chat-queue.tsx` | List, Button, IconButton | Pending |
| `src/ui/components/chat-search.tsx` | TextInput, List, Dialog | Pending |
| `src/ui/components/chat.tsx` | AI Chat template, List, Markdown | Pending |
| `src/ui/components/confirm.tsx` | AlertDialog / Dialog | Pending |
| `src/ui/components/create.tsx` | Dialog, TextInput, Selector, Button | Pending |
| `src/ui/components/face.tsx` | Avatar | Pending |
| `src/ui/components/filters.tsx` | Selector, SegmentedControl, Checkbox | Pending |
| `src/ui/components/history.tsx` | List, Disclosure, Badge | Pending |
| `src/ui/components/item-row.tsx` | List, ListItem, Badge | Pending |
| `src/ui/components/live-region.tsx` | VisuallyHidden / live region (semantic) | Pending |
| `src/ui/components/loader.tsx` | Skeleton, Spinner, EmptyState | Pending |
| `src/ui/components/markdown.tsx` | Markdown semantic content / Text | Pending |
| `src/ui/components/money-card.tsx` | Card, Text, Heading, Link | Pending |
| `src/ui/components/moon-phase.tsx` | Icon, Text (semantic date/time) | Pending |
| `src/ui/components/native.tsx` | TextInput, Selector, Badge, List, Tabs, TextArea | Pending |
| `src/ui/components/new-dot.tsx` | Indicator | Pending |
| `src/ui/components/palette.tsx` | Dialog, TextInput, List, IconButton | Pending |
| `src/ui/components/quick-create.tsx` | Dialog, TextInput, TextArea, Selector | Pending |
| `src/ui/components/section.tsx` | Heading, Text, Layout | Pending |
| `src/ui/components/sidebar.tsx` | Navigation/Sidebar, Link, Badge, Tooltip | Pending |
| `src/ui/components/state-mark.tsx` | Badge, Indicator, Icon | Pending |
| `src/ui/components/states.tsx` | EmptyState, Banner, Skeleton, Button | Pending |
| `src/ui/components/timer.tsx` | Button, IconButton, Dialog, Selector, TextInput, List | Pending |
| `src/ui/components/work-tasks.tsx` | List, Checkbox, Button, Dialog, TextInput, Selector | Pending |
| `src/ui/views/activity.tsx` | Logbook; Table/List, Badge, Selector | Pending |
| `src/ui/views/agents.tsx` | Dashboard and library template, List, Card, Badge | Pending |
| `src/ui/views/analytics.tsx` | Dashboard template; Cards, Chart/Table, Heading | Pending |
| `src/ui/views/bots.tsx` | Card grid/library, Card, Badge | Pending |
| `src/ui/views/completed.tsx` | Logbook; List, Disclosure | Pending |
| `src/ui/views/connections.tsx` | Settings template; List, Banner, Button | Pending |
| `src/ui/views/item-page.tsx` | Detail page, Breadcrumbs, Button | Pending |
| `src/ui/views/item.tsx` | Chat/detail template, Card/List, TextArea | Pending |
| `src/ui/views/items.tsx` | List, EmptyState, Badge | Pending |
| `src/ui/views/money.tsx` | Dashboard and table templates; Card, Table, Menu, Input, Selector | Pending |
| `src/ui/views/overview.tsx` | Dashboard template, Cards, List | Pending |
| `src/ui/views/project-settings.tsx` | Settings, Table, Checkbox, Menu, Dialog | Pending |
| `src/ui/views/projects.tsx` | List/detail, Tabs, Table, Heading | Pending |
| `src/ui/views/settings.tsx` | Settings, Selector, Switch, Button | Pending |
| `src/ui/views/today.tsx` | Dashboard/list-detail, Card, Heading, List, Button | Pending |
| `src/ui/views/work-list.tsx` | List, Heading, Checkbox, Dialog | Pending |
| `src/ui/shell.tsx` | Navigation, Breadcrumbs, Menu, IconButton, Layout | Pending |
| `src/ui/detail-panel.tsx` | Responsive Drawer/Dialog, Button, Heading | Pending |
| `src/ui/router.tsx` | Route layouts, Error/Empty state | Pending |

## Template selections

- Today: dashboard/list-detail template adapted to a small daily plan; do not use tiles for long task lists.
- Money: analytics dashboard/table for summary and spending, settings/checkout-style form for period close.
- Agents: library grid for bots, list/detail for work and AI Chat Conversation for threads.

Visual snapshots are synthetic. Every remaining entry needs the relevant phase's functional and visual proof before it can be marked complete.

## Phase 0 verification (local synthetic D1)

- Unit: 62/62, including production-access denial and local-only bypass.
- Typecheck, real Vite build, Astryx doctor built check (15 passing, 0 warnings/failures).
- Playwright: 4/4 Today smoke cases at desktop 1440×900 and Android 390×844, both themes. Screenshots in `e2e/__screenshots__/`; reviewed all four after task data loaded.
- Gzip initial JS: 206.69 kB → 254.24 kB; CSS: 11.22 kB → 69.91 kB. Astryx ships its core compiled CSS as required; item detail is lazy-loaded. Further initial-load work belongs in phases 1 and 9.
- Local lab readings (Chrome headless, Android CPU throttle 4×, no simulated network throttling; not production RUM):

| Case | LCP | CLS | Longest task | Serious axe nodes |
|---|---:|---:|---:|---:|
| desktop light | 2,540 ms | 0.0192 | 158 ms | 7 |
| desktop dark | 1,904 ms | 0.0149 | 119 ms | 7 |
| Android light | 2,872 ms | 0.0686 | 382 ms | 1 |
| Android dark | 4,384 ms | 0.0500 | 639 ms | 1 |

The existing label-content-name mismatch and performance targets are **not yet
met**; this is the baseline for subsequent navigation/layout and final polish.
No production metrics, data, or migrations were accessed.
