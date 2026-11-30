# Mandate: Firefox extension to keep the original tab when a container swap happens

## Problem

Firefox container extensions (Facebook Container, Multi-Account Containers with
"Always open in" site assignments, Google Container, etc.) cannot change a live
tab's container. When I click a link to an assigned site (e.g. a Facebook link
on a Google results page), the extension cancels the navigation, opens the URL
in a **new tab** in the target container, and **closes the original tab**. The
result looks like the current tab's back/forward history was wiped. Ctrl+Shift+T
recovers it, which proves the history still exists in the recently-closed list.

Background:
- Mozilla bug 1610210 ("Don't replace original tab when opening a new container")
- mozilla/multi-account-containers issue #1496
- Mozilla bug 1381922 (copying/moving history between tabs; the real fix, not available)

## Goal

Build a small, standalone Firefox WebExtension that detects this
close-and-reopen ("container swap") and automatically restores the closed
original tab, with its history intact, next to the new container tab. To the
user it should look as if the link had been opened in a new tab.

It must work with **any** container extension. Do not intercept requests or
compete with the container extensions in `webRequest`. Watch tab events and
undo the close afterwards.

## Core design

1. Listen to `tabs.onCreated` and `tabs.onRemoved`. Record recent events in
   memory with timestamps, `windowId`, `index`, and `cookieStoreId`.
2. A **container swap** is a pair of events, in either order (do not assume an
   order), that meets all of these conditions:
   - one tab removed and one tab created in the **same window**,
   - within a configurable time window (default 500 ms),
   - the created tab's `cookieStoreId` differs from the removed tab's,
   - the created tab's index is the same as or next to the removed tab's.
3. **Do not restore** when the closed tab had nothing worth keeping, meaning its
   last URL was `about:newtab`, `about:home`, `about:blank`, or another
   `about:`/`moz-extension:` page. Typing `facebook.com` into a fresh tab
   triggers a swap that should be left alone.
4. On a qualifying swap:
   - Find the closed tab with `sessions.getRecentlyClosed()`. The entry may not
     be there yet when `onRemoved` fires, so retry briefly or use
     `sessions.onChanged`. Match by `windowId`, URL/title, and recency. Never
     restore the wrong tab: if there is no confident match, do nothing.
   - Call `sessions.restore(sessionId)`.
   - Use `tabs.move` to put the restored tab immediately **left** of the new
     container tab.
   - Set focus according to the preference below.
5. **Loop guard:** ignore tab events caused by our own restore and move.
6. Optional, off by default: a brief notification or toolbar badge such as
   "Kept your original tab. Link opened in Facebook container."

The closed tab never actually navigated (the container extension cancelled the
request), so the restored tab comes back on the referring page with its history.
A reload or flicker of that page is expected and acceptable.

## Options page (stored in `storage.local`)

- **Focus after swap:** new container tab (default) / restored original tab.
- **Scope:** all cross-container swaps (default), or only swaps *into* the
  containers I select. List containers via `contextualIdentities.query()`.
- **Detection window (ms):** default 500.
- **Notify on restore:** off by default.

## Technical constraints

- Firefox only. Use Manifest V3 with a non-persistent background script
  (`background.scripts`). MV2 is acceptable if MV3 gets in the way; explain why.
  In-memory state only needs to last for the detection window.
- Include `browser_specific_settings.gecko.id` so it can be signed.
- Request only the permissions you need. Probably `tabs`, `sessions`, `storage`,
  and `contextualIdentities` (plus `cookies` if that turns out to be required to
  read `tab.cookieStoreId`). Check each against current MDN docs instead of
  guessing, and justify every permission in the README.
- Plain JavaScript, no build step, no frameworks, no dependencies at runtime.
  `web-ext` as a dev tool is fine.
- Keep it small and readable. Expect about 150–250 lines total. Put the swap
  matching logic in a pure function so it can be unit-tested without a browser.

## Deliverables

1. Repository layout: `manifest.json`, `background.js`, `options.html`/`options.js`,
   icons (simple placeholder is fine), `README.md`, `LICENSE` (MPL-2.0 unless I
   say otherwise).
2. Unit tests for the swap-matching function covering: both event orders,
   different windows, same container, outside the time window, closed tab was
   `about:newtab`, and our own restore events.
3. `web-ext lint` passes with no errors.
4. README covering what it does, how to load it temporarily via
   `about:debugging`, how to sign it as unlisted with
   `web-ext sign --channel=unlisted` (I'll supply AMO API keys myself; don't
   ask for them or commit them), and known limitations.
5. A **manual test plan** in the README that I can run on Fedora with Facebook
   Container installed:
   - Google search → click a facebook.com result → original tab restored to the
     left with working Back, Facebook open in its container.
   - New tab → type facebook.com → no restore.
   - Middle-click a Facebook link → no swap happens, extension does nothing.
   - Multi-Account Containers "Always open in" assignment → same result as the
     Facebook Container case.
   - Close a tab manually, then quickly open a container tab from the "+"
     button → document what happens; avoid restoring if possible.
   - Focus and scope options behave as configured.

## Known limitations to document (not fix)

- The restored page reloads; scroll position and form state come from
  SessionStore and may not be perfect.
- Detection is heuristic and timing-based.
- Navigation through a redirect service (t.co, Google's `/url?q=` wrapper) still
  works, because detection is on tab events, not URLs.

## Ground rules

- Work in a new directory or repo. Don't commit or push unless I ask. If I ask
  for a GitHub repo, it goes under `scareduck`.
- If a Firefox API behaves differently from what this document assumes (event
  order, recently-closed timing, permission needed for `cookieStoreId`), check
  it, adapt, and note it in the README instead of working around it silently.
- When you're done, give me a short summary: what was built, test results, and
  anything you couldn't verify without a real browser.
