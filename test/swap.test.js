"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { matchSwap, pickClosedSession, isRestorableUrl } = require("../swap.js");

const OPTS = { windowMs: 500, containers: null };
const removed = (over = {}) => ({
  type: "removed", time: 1000, tabId: 1, windowId: 7, index: 3,
  cookieStoreId: "firefox-default", url: "https://www.google.com/search?q=fb", ...over,
});
const created = (over = {}) => ({
  type: "created", time: 1010, tabId: 2, windowId: 7, index: 4,
  cookieStoreId: "firefox-container-5", url: "about:blank", ...over,
});

test("created then removed is a swap", () => {
  const c = created({ time: 1000 }), r = removed({ time: 1005 });
  assert.deepEqual(matchSwap(r, [c], OPTS), { removed: r, created: c });
});

test("removed then created is a swap", () => {
  const r = removed(), c = created();
  assert.deepEqual(matchSwap(c, [r], OPTS), { removed: r, created: c });
});

test("same index and index - 1 also match", () => {
  assert.ok(matchSwap(created({ index: 3 }), [removed()], OPTS));
  assert.ok(matchSwap(created({ index: 2 }), [removed()], OPTS));
  assert.equal(matchSwap(created({ index: 6 }), [removed()], OPTS), null);
});

test("different windows do not match", () => {
  assert.equal(matchSwap(created({ windowId: 8 }), [removed()], OPTS), null);
});

test("same container does not match", () => {
  assert.equal(matchSwap(created({ cookieStoreId: "firefox-default" }), [removed()], OPTS), null);
});

test("unknown container does not match", () => {
  assert.equal(matchSwap(created(), [removed({ cookieStoreId: undefined })], OPTS), null);
});

test("outside the time window does not match", () => {
  assert.equal(matchSwap(created({ time: 1501 }), [removed()], OPTS), null);
  assert.ok(matchSwap(created({ time: 1500 }), [removed()], OPTS));
  assert.equal(matchSwap(removed({ time: 2000 }), [created()], OPTS), null);
});

test("closed tab on about:newtab and similar is not restored", () => {
  for (const url of ["about:newtab", "about:home", "about:blank", "about:config",
    "moz-extension://abc/page.html", "", undefined]) {
    assert.equal(matchSwap(created(), [removed({ url })], OPTS), null, String(url));
  }
});

test("a new-tab-page tab ('+' button) is never the created side", () => {
  assert.equal(matchSwap(created({ url: "about:newtab" }), [removed()], OPTS), null);
});

test("our own restore events are ignored", () => {
  assert.equal(matchSwap(created({ ours: true }), [removed()], OPTS), null);
  assert.equal(matchSwap(removed(), [created({ ours: true })], OPTS), null);
});

test("new tab opened from an unrelated tab is not a swap", () => {
  assert.equal(matchSwap(created({ openerTabId: 42 }), [removed()], OPTS), null);
});

test("opener equal to the closed tab, or to its opener, still matches", () => {
  assert.ok(matchSwap(created({ openerTabId: 1 }), [removed()], OPTS));
  assert.ok(matchSwap(created({ openerTabId: 42 }), [removed({ openerTabId: 42 })], OPTS));
});

test("a closed tab only seconds old is not restored (redirector tabs)", () => {
  // Facebook link -> new tab in the FB container at l.facebook.com -> swapped out.
  const young = removed({ born: 600, cookieStoreId: "firefox-container-5",
    url: "https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com" });
  const c = created({ cookieStoreId: "firefox-default" });
  assert.equal(matchSwap(c, [young], OPTS), null);
  assert.ok(matchSwap(c, [{ ...young, born: 1000 - 3000 }], OPTS));
  assert.ok(matchSwap(c, [{ ...young, born: undefined }], OPTS), "unknown age counts as old");
  assert.ok(matchSwap(c, [young], { ...OPTS, minAgeMs: 100 }));
});

test("two events of the same type never pair", () => {
  assert.equal(matchSwap(removed({ tabId: 9 }), [removed()], OPTS), null);
});

test("ambiguous candidates are rejected", () => {
  const r1 = removed(), r2 = removed({ tabId: 3, index: 4 });
  assert.equal(matchSwap(created(), [r1, r2], OPTS), null);
});

test("scope limits swaps to selected target containers", () => {
  const scoped = { windowMs: 500, containers: ["firefox-container-9"] };
  assert.equal(matchSwap(created(), [removed()], scoped), null);
  assert.ok(matchSwap(created({ cookieStoreId: "firefox-container-9" }), [removed()], scoped));
});

test("isRestorableUrl", () => {
  assert.ok(isRestorableUrl("https://example.com/"));
  assert.ok(isRestorableUrl("file:///tmp/x.html"));
  assert.ok(!isRestorableUrl("about:privatebrowsing"));
});

test("pickClosedSession finds the one matching entry", () => {
  const r = removed();
  const tab = (over) => ({ sessionId: "s", windowId: 7, url: r.url, ...over });
  const sessions = [
    { lastModified: 1003, tab: tab({ sessionId: "hit" }) },
    { lastModified: 1002, tab: tab({ sessionId: "other-window", windowId: 8 }) },
    { lastModified: 1001, tab: tab({ sessionId: "other-url", url: "https://x/" }) },
    { lastModified: -5000, tab: tab({ sessionId: "too-old" }) },
    { lastModified: 1004, window: { sessionId: "a-window" } },
  ];
  assert.equal(pickClosedSession(sessions, r), "hit");
});

test("pickClosedSession returns null when missing or ambiguous", () => {
  const r = removed();
  assert.equal(pickClosedSession([], r), null);
  const dup = { lastModified: 1003, tab: { sessionId: "a", windowId: 7, url: r.url } };
  assert.equal(pickClosedSession([dup, { ...dup, tab: { ...dup.tab, sessionId: "b" } }], r), null);
});

test("selected scope can include swaps out to the default container", () => {
  const from = removed({ cookieStoreId: "firefox-container-1" });
  const to = created({ cookieStoreId: "firefox-default" });
  const opts = { ...OPTS, containers: ["firefox-default"] };
  assert.ok(matchSwap(to, [from], opts));
});
