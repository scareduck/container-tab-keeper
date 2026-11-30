/* Pure swap-detection logic. No browser APIs here, so Node can unit-test it.
 * Loaded as a plain script in the background page, and via require() in tests. */
"use strict";

// Pages not worth bringing back: new tab, home, blank, other about: and extension pages.
function isRestorableUrl(url) {
  return typeof url === "string" && url !== "" &&
    !url.startsWith("about:") && !url.startsWith("moz-extension:");
}

// A tab opened from the "+" button or Ctrl+T, which is never a container swap.
function isNewTabPage(url) {
  return url === "about:newtab" || url === "about:home";
}

/**
 * Look for a container swap that pairs `ev` with an earlier event in `recent`.
 * Events: { type: "created"|"removed", time, tabId, windowId, index,
 *           cookieStoreId, url, openerTabId, ours }
 * opts:   { windowMs, containers }  (containers: null = all, else array of
 *           cookieStoreIds a swap must go *into})
 * Returns { removed, created } or null. Ambiguous matches return null.
 */
function matchSwap(ev, recent, opts) {
  if (ev.ours) return null;
  const hits = recent.filter((other) => {
    if (other.ours || other.type === ev.type) return false;
    const removed = ev.type === "removed" ? ev : other;
    const created = ev.type === "created" ? ev : other;
    return removed.windowId === created.windowId &&
      Math.abs(removed.time - created.time) <= opts.windowMs &&
      removed.cookieStoreId !== undefined && created.cookieStoreId !== undefined &&
      removed.cookieStoreId !== created.cookieStoreId &&
      Math.abs(removed.index - created.index) <= 1 &&
      // A tab opened from some other, still-open tab (e.g. a middle-click right
      // after closing a tab) is not a replacement for the closed one.
      (created.openerTabId === undefined || created.openerTabId === removed.tabId ||
        created.openerTabId === removed.openerTabId) &&
      !isNewTabPage(created.url) &&
      isRestorableUrl(removed.url) &&
      (!opts.containers || opts.containers.includes(created.cookieStoreId));
  });
  if (hits.length !== 1) return null;
  return ev.type === "removed"
    ? { removed: ev, created: hits[0] }
    : { removed: hits[0], created: ev };
}

/**
 * Pick the sessions.getRecentlyClosed() entry for the removed tab.
 * Must be a tab in the same window, with the same URL, closed at or after the
 * removal (allowing `slackMs` of clock skew). Exactly one candidate or null.
 */
function pickClosedSession(sessions, removed, slackMs = 2000) {
  const hits = sessions.filter((s) => s.tab &&
    s.tab.windowId === removed.windowId &&
    s.tab.url === removed.url &&
    s.lastModified >= removed.time - slackMs);
  return hits.length === 1 ? hits[0].tab.sessionId : null;
}

if (typeof module !== "undefined") {
  module.exports = { isRestorableUrl, isNewTabPage, matchSwap, pickClosedSession };
}
