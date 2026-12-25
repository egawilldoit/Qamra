# Design

**World.** Qamra (قمرة) is a cabin with one small opening to the sky. The interface is a quiet, limewashed room with a deep night-teal rail.

**Signature move: the moon phase shows how old the evidence is.** A full disc is fresh, a waning disc is stale, an empty ring was never observed. It always sits beside the written age and is never the only signal. It is the only place the motif appears in lists; there are no status dots.

**Colour.** OKLCH tokens in `src/ui/styles.css`. Neutrals are tinted towards hue 200. Teal marks selection, links and primary buttons. Red is only failure. Amber is only required input or stale information. Every state colour has an icon and a word.

**Type.** System UI stack, tabular numerals for times and counts. Fixed scale 12, 13, 15, 18, 22 px. Hierarchy comes from weight.

**Layout.** Rail (216 px, or 64 px collapsed), one list column (max 760 px), detail panel (380 px, 480 px from 1360 px) from 1100 px. An open item is the `item` search parameter, so the list stays mounted behind it. Below 1100 px the detail replaces the list. Below 760 px: bottom navigation. Lists are rows on the ground surface divided by hairlines, not cards.

**Shape and depth.** Radius 10 px for controls and panels, 6 px for small chips. Panels use a border; only overlays use a shadow.

**Motion.** 160 ms ease-out for state changes only. Buttons press by 1 px. Nothing animates under reduced motion.
