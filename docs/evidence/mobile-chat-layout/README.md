# Android PWA chat layout regression

Owner screenshots from the installed Android PWA, 2 January 2027. Only the relevant lower portion is included; the account-specific placeholder and unread badge are redacted. These are **before** screenshots, not a mock-up or proof of a fix.

| Problem | Original observation |
| --- | --- |
| Global quick-create + overlaps chat Send | ![Before: FAB overlaps the send button](before-overlap.png) |
| While scrolling, global + fully covers the composer action | ![Before: FAB covers composer action](before-scrolling.png) |
| At the bottom of a chat, unused FAB clearance separates composer from tabs | ![Before: excessive blank space at bottom](before-bottom-gap.png) |

The shell applies its global list/FAB padding and fixed new-thread button to every mobile route. The chat dock sticks at a different offset (previously hard-coded to tab height only), so its natural position at the end and its sticky position while reading disagree. The active timer can cause another overlap.

The change makes the mobile conversation a distinct layout: no global FAB, matching composer and page bottom clearance (tabs, active timer and safe inset), enough flex space for short conversations. The global quick-create action remains available on normal Work, Money and Agents pages. Desktop layout remains unchanged.

`e2e/mobile-chat-layout.spec.ts` captures synthetic Android-viewport screenshots in the CI `qamra-e2e` artifact and verifies action hit targets, bottom spacing, short/long conversations, detail mode, timer clearance, narrow viewport and nonzero inset. These are mobile Chromium layout checks; a physical installed PWA check remains separate.
