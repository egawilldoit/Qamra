# Design

**World.** Qamra (قمرة) is a cabin with one small opening to the sky. The interface is a quiet, organized workspace split into three clear spaces — **Work**, **Money**, and **Agents** — switched from the top of the sidebar.

**Three spaces.**
- **Work** answers one question on opening: *what do I do now?* It borrows from Things 3 (Today holds only what you will work on) and Sunsama (choosing the day is a short, guided act).
  - **The window** is the one strong surface on Today, dark in both themes. It shows the running task with its clock, or the next pick, or the question "What will you work on today?" with ranked suggestions and the reason for each. Everything else on the page stays quiet.
  - **Rows are one line**: circle, title, a few facts, start, and a single "…" menu for the rest. The menu is a bottom sheet on a phone. No row carries a strip of buttons.
  - **Reversible actions do not ask first.** They happen and offer Undo. Only bulk changes and shutdown ask for confirmation.
  - **Each task appears once.** The panel, the picks, Also today, This evening and Overdue never repeat a task. Old unfinished work and finished work wait in folded sections.
  - **The day rail** holds the facts around the work: time tracked, money left, agents, what is coming up, and the way to shut down the day.
  - Longer lists are grouped by project. The sidebar shows only projects with open work; the rest are one search away.
- **Agents** takes inspiration from Bench: a compact bots grid at the top of the sidebar using each bot's face, followed by collapsible Needs me, Pinned, and Working lists with live elapsed times.
  - **Needs me and Working now share the page.** Neither hides the other. While something works, the page shows five items that need the owner, with the total and a link to the rest.
  - **Helpers sit under the job that started them**, on the page and in the sidebar, from the links the source reports and nothing else. A job that ended stays as the head of its helpers and says it ended. A helper whose job is not known stands alone and says so.
  - **No guessed progress.** T3 Code does not list finished helpers, so the summary counts what works and waits, never "3 of 4 done".
  - Only a run seen just now spins or counts as running. Older ones say "Last known".
- **Money** keeps Overview, Spending, Bills, Budget, Close month, and Money analytics one click apart in its own sidebar.

**Space-aware creation.** Pressing `N` (when not typing) or clicking `+` creates whatever belongs to the current space: a task in Work (defaulting to the current project or Inbox, with a day, start and end that are already filled in: today or the day on screen, the next half hour, one hour long), an expense or movement in Money, or an agent thread in Agents.

**Signature move: the moon phase shows how old the evidence is.** A full disc is fresh, a waning disc is stale, an empty ring was never observed. It always sits beside the written age and is never the only signal.

**Bots have faces.** Each bot keeps one shape and colour (`face.tsx`). Its eyes show its state: awake, asleep when paused, strained when something is wrong. A word always says the same. Only bots get faces, and only faces get these colours.

**Colour.** Graphite neutrals and one blue. OKLCH tokens live in `src/ui/styles.css`, with their sRGB forms in the Astryx theme, for light and dark, meeting WCAG 2.2 AA. Blue marks selection, links, progress and the primary action. It has two forms: `accent` for text, icons and lines, and `accent-fill` behind white text. Red is only failure or blocked work. Amber is only required input, Today highlights, or stale information. Green is only a healthy or live state, never decoration. Surfaces are solid: no tinted greys, glows or gradients. Every state colour has an icon and a word.

**Type & Motion.** The real San Francisco on Apple devices, and Inter (self-hosted, with optical sizes) everywhere else, through one `--font-ui` stack. Tabular numerals for times, counts, and MAD amounts. One scale: 13 for details, 14 for controls and navigation, 16 for the work itself, 19 for sections, 24 for the task in focus, 28 for the page title. Nothing is smaller than 13. Motion stays subtle (150 ms transitions, soft live pulse, crisp dialog entrance) and respects `prefers-reduced-motion`.
