# Design

**World.** Qamra (قمرة) is a cabin with one small opening to the sky. The interface is a quiet, organized workspace split into three clear spaces — **Work**, **Money**, and **Agents** — linked by a deep obsidian-teal icon rail on the far left.

**Three spaces.**
- **Work** takes inspiration from Things 3 and Roost: calm single-line task rows (round checkbox, title, subtle project & schedule metadata, and a timer action that appears on hover/focus and stays reachable on touch), a focused **Today** home screen with a compact daily summary strip (hours tracked, money left today, agents needing you), inline quick-add, smart lists (Inbox, Today, Upcoming, Anytime, Blocked, Done), searchable active projects, and Work analytics.
- **Agents** takes inspiration from Bench: a compact bots grid at the top of the sidebar using each bot's face, followed by collapsible Needs me, Pinned, and Working lists with live elapsed times.
- **Money** keeps Overview, Spending, Bills, Budget, Close month, and Money analytics one click apart in its own sidebar.

**Space-aware creation.** Pressing `N` (when not typing) or clicking `+` creates whatever belongs to the current space: a task in Work (defaulting to the current project or Inbox, and planned for today when opened from Today), an expense or movement in Money, or an agent thread in Agents.

**Signature move: the moon phase shows how old the evidence is.** A full disc is fresh, a waning disc is stale, an empty ring was never observed. It always sits beside the written age and is never the only signal.

**Bots have faces.** Each bot keeps one shape and colour (`face.tsx`). Its eyes show its state: awake, asleep when paused, strained when something is wrong. A word always says the same. Only bots get faces, and only faces get these colours.

**Colour.** OKLCH tokens in `src/ui/styles.css` for both light and dark themes, meeting WCAG 2.2 AA contrast. Neutrals are tinted towards hue 200–205. Teal marks selection, links, and primary actions. Red is only failure or blocked work. Amber is only required input, Today highlights, or stale information. Green marks completion and healthy financial states. Every state colour has an icon and a word.

**Type & Motion.** System UI stack, tight heading tracking, tabular numerals for times, counts, and MAD amounts. Fixed scale 12, 13, 15, 18, 22 px. Motion stays subtle (150 ms transitions, soft live pulse, crisp dialog entrance) and respects `prefers-reduced-motion`.
