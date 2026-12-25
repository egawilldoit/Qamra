# Design

**World.** Qamra (قمرة) is a cabin with one small opening to the sky. The interface is a quiet, limewashed room with a deep night-teal rail.

**Signature move: the moon phase shows how old the evidence is.** A full disc is fresh, a waning disc is stale, an empty ring was never observed. It always sits beside the written age and is never the only signal. It is the only place the motif appears in lists; there are no status dots.

**Bots have faces.** Each bot keeps one shape and colour (`face.tsx`). Its eyes show its state: awake, asleep when paused, strained when something is wrong. A word always says the same. Only bots get faces, and only faces get these colours.

**Colour.** OKLCH tokens in `src/ui/styles.css`. Neutrals are tinted towards hue 200. Teal marks selection, links and primary buttons. Red is only failure. Amber is only required input or stale information. Every state colour has an icon and a word.

**Type.** System UI stack, tabular numerals for times and counts. Fixed scale 12, 13, 15, 18, 22 px. Hierarchy comes from weight.

**Layout.** The rail (264 px, or 64 px with only icons and faces) shows live work, not only page names: needs me, bots, working, pinned, projects. The phone menu holds the same content. One centred column (max 760 px), detail panel (400 px, 520 px from 1360 px) from 1100 px. A bot's steps show one at a time while it works and fold into one line after. A bot's page is its chat: its face and name float over it and open the list of chats, and its jobs and details open from one button. Everything is a bubble, also what the bot says while it works and what its jobs report. Bubbles that belong together stand close, a pause shows the time in the middle, and Copy and the exact time appear beside a message that is pointed at. An older long report shows its beginning, and older reports load on their own so they never push the talk away. The list of chats has the main chat first, then the other talks, and single requests closed. Another chat opens beside the main one, or in its place where there is no room, and each message box says which chat it writes to. A dot means new messages: on a bot in the rail, on the Chats button and on the chat. Threads and bots are conversations with the message box docked at the bottom, on their own page or in the panel. An open item is the `item` search parameter, so the list stays mounted behind it. Below 1100 px the detail replaces the list. Below 760 px: bottom navigation. Lists are rows on the ground surface, led by one state tile, not cards. Needs me is grouped by what the owner has to do.

**Shape and depth.** Radius 10 px for controls and panels, 6 px for small chips. Panels use a border; only overlays use a shadow.

**Motion.** 160 ms ease-out for state changes only. Buttons press by 1 px. A running thread's icon turns slowly and a bot blinks when pointed at. A bot that is answering looks from side to side. Its text appears as it is written, without a typing effect. Nothing animates under reduced motion.
