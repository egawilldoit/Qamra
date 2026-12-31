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
