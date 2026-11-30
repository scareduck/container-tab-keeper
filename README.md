# Container Tab Keeper

A small Firefox extension that keeps your original tab when a container
extension swaps it out.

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
   followed quickly by a middle-click in the next tab), or when more than one
   candidate matches.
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
| Scope: all cross-container swaps / only swaps *into* selected containers | All |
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

## Install temporarily (about:debugging)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and choose `manifest.json` in this
   directory.
3. It stays loaded until Firefox restarts. Use **Inspect** on its entry to see
   the background console.

Or with web-ext: `npm install`, then `npx web-ext run` (starts a fresh
profile, which won't have your container extensions installed).

## Development

```sh
npm install      # dev-only: web-ext
npm test         # unit tests for swap.js (node:test, Node 18+)
npm run lint     # web-ext lint
npm run build    # zip into web-ext-artifacts/
```

No build step and no runtime dependencies. `swap.js` and `background.js` are
loaded as plain scripts.

## Signing (unlisted)

Get API credentials from <https://addons.mozilla.org/developers/addon/api/key/>
and keep them out of the repo (for example in your shell environment):

```sh
export WEB_EXT_API_KEY=user:12345:67   # JWT issuer
export WEB_EXT_API_SECRET=...          # JWT secret
npx web-ext sign --channel=unlisted
```

`web-ext-config.mjs` keeps tests, `node_modules` and dev files out of the
package.

The signed `.xpi` lands in `web-ext-artifacts/`. Install it by dragging it onto
a Firefox window or via `about:addons` → gear → *Install Add-on From File*.
Bump `version` in `manifest.json` before each new signing. The add-on ID is
`container-tab-keeper@scareduck`.

## Manual test plan (Fedora, Facebook Container installed)

Load the extension temporarily (above). For timing logs, use about:debugging →
Inspect.

1. **Basic swap.** Search Google for "facebook" and click a `facebook.com`
   result.
   *Expect:* Facebook opens in a Facebook-container tab, the Google results tab
   reappears **immediately to its left**, and Back on that tab returns to the
   Google homepage/previous page. The container tab has focus.
2. **Typed URL in a new tab.** Ctrl+T, type `facebook.com`, Enter.
   *Expect:* Facebook opens in its container and **no** extra tab appears.
   (Firefox does save this closed new tab in recently-closed, because you typed
   into it, but its URL is `about:newtab`, so it is skipped.)
3. **Middle-click.** Middle-click a Facebook link on Google.
   *Expect:* the Google tab stays and the new background tab ends up in the
   Facebook container. Facebook Container may still swap the middle-clicked
   tab, but that tab is `about:blank`, so nothing is restored. You should never
   see a stray blank tab.
4. **Multi-Account Containers.** In MAC, set "Always open this site in…" for
   some site (e.g. `example.org` → Personal). Click a link to it from a
   non-container tab (e.g. a search result).
   *Expect:* same as test 1. Also try with MAC's *"Remember my decision"*
   confirmation page enabled: if MAC shows its confirm page in the original tab
   first, the swap happens later and is detected only if it's still within the
   detection window. Note the result.
5. **Manual close + "+" button.** Temporarily set the detection window to
   5000 ms so the timing is easy. Close a regular tab (Ctrl+W), then within a
   few seconds long-press "+" (or use the container menu) to open a container tab.
   *Expect:* nothing is restored, because "+" tabs start as `about:newtab`,
   which is never treated as the new side of a swap. Also try: close a
   container tab, then within the window middle-click a link in the tab that
   got focus. *Expect:* nothing is restored, because the new tab's opener is
   a different, still-open tab. Set the window back to 500 ms afterwards.
6. **Focus option.** Set *Focus after swap* to "Restored original tab", then
   repeat test 1. *Expect:* the Google tab is focused and Facebook loads to its
   right.
7. **Scope option.** Set Scope to "Only swaps into" and tick only *Personal*.
   Repeat test 1. *Expect:* **no** restore (target was the Facebook container).
   Repeat test 4 into Personal. *Expect:* restore.
8. **Badge.** Pin the button first: Extensions menu (puzzle piece) → gear next
   to Container Tab Keeper → *Pin to Toolbar*. Enable the badge and repeat
   test 1. *Expect:* "↩" on the button in that window, whichever tab is
   focused, with the tooltip naming the container, gone after about 8 s.
9. **Detection window.** Set 50 ms and repeat test 1 a few times to gauge how
   much headroom the default has on your machine.

## Known limitations

- **The restored page reloads.** Scroll position and form state come from
  Firefox's SessionStore and may not be perfect. The tab briefly flickers.
- **Detection is heuristic and timing-based.** A very slow container
  extension (or a confirmation page in between) can miss the window, and an
  unrelated close+open with all the right properties could in theory be treated
  as a swap.
- **Redirect wrappers are fine.** Links through t.co, Google's `/url?q=`, and
  similar still work, because detection uses tab events, not URLs.
- If the swapped tab was the **last tab in its window**, Firefox records the
  window, not the tab, as closed (and container extensions usually create
  first, so this is rare). No restore happens in that case.
- After a browser restart, `storage.session` is empty until the first tab
  event. A swap in the first second or so after startup may be missed.
- Matching the closed session uses exact URL equality. If a page rewrote its
  URL with `history.replaceState` in the instant before closing, the match
  fails and nothing is restored, which is the safe outcome.

## Firefox behaviour vs. the original design assumptions

Checked against Firefox 160 source (`ext-tabs-base.js`, `ext-browser.js`,
`ext-sessions.js`, `SessionStore.sys.mjs`) and a headless run of a test
harness:

- **Closed-session tabs have no `cookieStoreId`.**
  `Tab.convertFromSessionStoreClosedData` returns only `sessionId`, `index`,
  `windowId`, `url`, `title`, `favIconUrl` and a few flags. That's why the
  extension keeps its own tab cache, mirrored to `storage.session` because the
  MV3 background page can be unloaded between events. `strict_min_version` is
  115 because of `storage.session`.
- **`tabs.onRemoved` gives no URL or container**, only `windowId` and
  `isWindowClosing`. The cache covers this.
- **Recently-closed timing varies.** In headless runs the entry was sometimes
  present right after `tabs.remove()` resolved and sometimes not, so the
  lookup polls every 100 ms for up to 1 s.
- **A typed-into new tab *is* saved to recently-closed** (SessionStore keeps
  `about:newtab` tabs that have a `userTypedValue`). The `about:` URL check is
  what prevents restoring it.
- **`sessions.restore()` selects the restored tab** (`SessionStore` sets
  `selectedTab`), so focus is always set explicitly afterwards.
- `cookieStoreId` on live tabs needs no permission. `cookies` is required only
  because MDN says `contextualIdentities` requires it.
- MV3 with `background.scripts` worked fine; MV2 was not needed.

## License

MPL-2.0. See `LICENSE`.
