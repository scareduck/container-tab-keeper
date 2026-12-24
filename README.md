# Container Tab Keeper

A small Firefox extension that keeps your original tab when a container
extension swaps it out.

**Install:** [Container Tab Keeper on addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/container-tab-keeper/)

Container extensions such as Facebook Container, Multi-Account Containers
("Always open in" site assignments) and Google Container can't change a live
tab's container. When you click a link to an assigned site, they cancel the
navigation, open the URL in a **new tab** in the target container, and **close
your original tab**, so it looks like your back/forward history has been wiped
(see Mozilla bug 1610210, mozilla/multi-account-containers#1496 and bug
1381922).

This extension watches tab events for that close-and-reopen ("container swap")
and immediately restores the closed tab from Firefox's recently-closed list,
with its history intact, just left of the new container tab. The result looks
as if the link had opened in a new tab.

It works with any container extension because it never touches network
requests. It only watches `tabs.onCreated` and `tabs.onRemoved` and undoes the
close afterwards.

## How it works

1. The background script remembers each tab's window, index, container
   (`cookieStoreId`), URL and active state. `tabs.onRemoved` only gives a tab
   ID, so this cache is the only way to know what was closed. The cache is
   mirrored to `storage.session` so it survives the non-persistent background
   page being unloaded.
2. A **swap** is one tab removed and one tab created, in either order, that are:
   in the same window, within the detection window (500 ms by default), in
   different containers, and at the same or adjacent index. The matcher is the
   pure function `matchSwap()` in `swap.js`.
3. No restore happens when the closed tab was on `about:*` or `moz-extension:*`
   (for example a fresh new tab where you typed `facebook.com`), when the new
   tab is `about:newtab`/`about:home` (a tab from the "+" button), when the new
   tab was opened from some *other* tab that is still open (its `openerTabId`
   is neither the closed tab nor the closed tab's own opener, e.g. Ctrl+W
   followed quickly by a middle-click in the next tab), when the closed tab
   was less than 3 seconds old (a link opened in a new tab and swapped out at
   once, e.g. through Facebook's `l.facebook.com` redirector: it has no
   history, and restoring it would replay the link and leave a duplicate tab),
   or when more than one candidate matches.
4. The closed tab is found in `sessions.getRecentlyClosed()` by window, exact
   URL and close time (`pickClosedSession()`). The lookup is retried for up to
   1 s. If there isn't exactly one match, nothing happens.
5. `sessions.restore()` brings it back, `tabs.move()` puts it immediately left
   of the container tab, and focus is set according to your option. If the swap
   happened in a background tab, focus goes back to the tab you were on.
6. Loop guard: tabs created while a restore is in progress, and the restored
   tab's ID, are flagged as our own and never paired.

## Options

Open them from `about:addons` → Container Tab Keeper → Preferences, or click
the toolbar button.

| Option | Default |
|---|---|
| Focus after swap: new container tab / restored original tab | New container tab |
| Scope: all cross-container swaps / only swaps *into* selected containers (including no container) | All |
| Detection window (ms) | 500 |
| Show a toolbar badge ("↩", tooltip *"Kept your original tab. Link opened in Facebook container."*) on the window for 8 s | Off |

The toolbar button lives in the Extensions (puzzle piece) menu until you pin
it: gear next to Container Tab Keeper → *Pin to Toolbar*. Clicking it opens
the options. The badge is set per window, because Firefox clears per-tab badges
as soon as the tab loads a page.

Options are stored in `storage.local`.

## Permissions

| Permission | Why |
|---|---|
| `tabs` | Needed to read `url` on `tabs.Tab` (to skip `about:` pages and to match the closed session) and to get `url`/`title` on tabs returned by `sessions.getRecentlyClosed()`. Without it, closed-session entries have no URL and can't be matched safely. |
| `sessions` | `sessions.getRecentlyClosed()` and `sessions.restore()`. |
| `storage` | `storage.local` for options, `storage.session` for the in-memory tab cache. |
| `contextualIdentities` | Lists containers on the options page and gets the container name for the badge. |
| `cookies` | MDN: *"To use this API you need to include the "contextualIdentities" and "cookies" permissions."* It is **not** needed to read `tab.cookieStoreId`. Firefox 160's `ext-tabs-base.js` includes `cookieStoreId` in every converted tab with no permission check. |

No host permissions, no `webRequest`, no `notifications` (the optional notice
is a toolbar badge, which needs no permission).

## Diagnostics

Every decision is logged to the Browser Console (Ctrl+Shift+J), prefixed with
`container-tab-keeper:`. Type that into the console's filter box.

- `swap: … -> …`: a swap was detected (closed tab, then new tab).
- `restored tab N`: the restore succeeded.
- `no swap (window … ms, scope …): …`: a tab was opened or closed while an
  opposite event from the last 5 s was pending in the same window, but they
  didn't qualify. The fields (time `t`, index, container `store`, `opener`,
  `url`) show which rule failed.
- `no confident closed-tab match …`: a swap was detected, but the closed tab
  couldn't be found in recently-closed. The latest entries are listed.

If a swap isn't restored when it should be, copy these lines into an issue.

## Known limitations

- The restored page reloads. Scroll position and form contents come from
  Firefox's session restore and may not be perfect.
- Detection depends on timing. A container extension that takes longer than
  the detection window (500 ms by default) to close and reopen the tab is
  missed. You can widen the window in the options.
- If the swapped tab was the last tab in its window, Firefox records the whole
  window as closed, and nothing is restored.
- A swap in the first moment after Firefox starts may be missed while the
  extension is still learning which tabs are open.

## Development

```sh
npm install      # dev-only: web-ext
npm test         # unit tests for the matching logic in swap.js
npm run lint     # web-ext lint
```

To try a local copy, open `about:debugging#/runtime/this-firefox`, click
**Load Temporary Add-on…**, and choose `manifest.json`. It stays loaded until
Firefox restarts.

## License

MPL-2.0. See `LICENSE`.
