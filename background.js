/* Container Tab Keeper: restore the tab a container extension closed. */
"use strict";
/* global matchSwap, pickClosedSession */

const DEFAULTS = { focus: "container", scope: "all", containers: [], windowMs: 500, notify: false };
let opts = { ...DEFAULTS };

// tabId -> { windowId, index, cookieStoreId, url, active, openerTabId, born }. onRemoved only gives
// us an id, and closed-session entries carry no cookieStoreId, so we remember
// each tab's last known state. Kept in storage.session so it survives the
// event page being unloaded between events.
const cache = new Map();
const recent = [];             // tab events inside the detection window
const ourTabIds = new Set();   // tabs we restored (loop guard)
let restoring = 0;             // restores in flight (loop guard)

// born: when we saw the tab created (undefined for tabs that predate us).
function remember(tab, born = cache.get(tab.id)?.born) {
  cache.set(tab.id, {
    windowId: tab.windowId, index: tab.index, cookieStoreId: tab.cookieStoreId,
    url: tab.url, active: tab.active, openerTabId: tab.openerTabId, born,
  });
  schedulePersist();
}

let persistTimer;
function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => browser.storage.session.set({ cache: [...cache] }), 100);
}

let refreshTimer;
function scheduleRefresh() {   // indices shift after moves, closes and opens
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    for (const tab of await browser.tabs.query({})) remember(tab);
  }, 150);
}

async function loadOptions() {
  opts = { ...DEFAULTS, ...(await browser.storage.local.get(DEFAULTS)) };
}

const ready = (async () => {
  const { cache: saved = [] } = await browser.storage.session.get("cache");
  for (const [id, info] of saved) cache.set(id, info);
  await loadOptions();
  scheduleRefresh();
})();

// Diagnostics go to the Browser Console (Ctrl+Shift+J, Multiprocess mode) and
// the add-on's Inspect console in about:debugging, prefixed for filtering.
const log = (...args) => console.info("container-tab-keeper:", ...args);
const brief = (e) => `${e.type} t=${e.time} tab=${e.tabId} idx=${e.index} ` +
  `store=${e.cookieStoreId} opener=${e.openerTabId}` +
  `${e.born !== undefined ? ` age=${e.time - e.born}` : ""} url=${e.url}${e.ours ? " (ours)" : ""}`;

function handle(ev) {
  // Keep 5 s of history (more than the window) so near misses can be logged.
  const cutoff = ev.time - Math.max(opts.windowMs * 2, 5000);
  while (recent.length && recent[0].time < cutoff) recent.shift();
  for (const e of recent) if (e.type === "created" && ourTabIds.has(e.tabId)) e.ours = true;
  const match = matchSwap(ev, recent, {
    windowMs: opts.windowMs,
    containers: opts.scope === "selected" ? opts.containers : null,
  });
  if (!match) {
    const near = recent.filter((o) => o.type !== ev.type && o.windowId === ev.windowId);
    if (near.length) {
      log(`no swap (window ${opts.windowMs} ms, scope ${opts.scope}):`,
        [ev, ...near].map(brief).join(" | "));
    }
    recent.push(ev);
    return;
  }
  log("swap:", brief(match.removed), "->", brief(match.created));
  recent.splice(recent.indexOf(ev.type === "removed" ? match.created : match.removed), 1);
  restoreOriginal(match).catch((e) => console.error("container-tab-keeper:", e));
}

// The closed tab may not be in the recently-closed list yet; poll briefly.
async function findClosedSession(removed) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = pickClosedSession(await browser.sessions.getRecentlyClosed(), removed);
    if (id) return id;
    await new Promise((r) => setTimeout(r, 100));
  }
  const seen = (await browser.sessions.getRecentlyClosed()).filter((s) => s.tab).slice(0, 3)
    .map((s) => `win=${s.tab.windowId} t=${s.lastModified} url=${s.tab.url}`);
  log(`no confident closed-tab match for ${brief(removed)}; latest:`, seen.join(" | "));
  return null;
}

async function restoreOriginal({ removed, created }) {
  const sessionId = await findClosedSession(removed);
  if (!sessionId) return;   // no confident match: do nothing
  const [prevActive] = await browser.tabs.query({ active: true, windowId: created.windowId });

  restoring++;
  let restored;
  try {
    restored = (await browser.sessions.restore(sessionId)).tab;
    ourTabIds.add(restored.id);
    setTimeout(() => ourTabIds.delete(restored.id), 10000);
  } finally {
    restoring--;
  }

  // Put the restored tab immediately left of the new container tab.
  const target = await browser.tabs.get(created.tabId).catch(() => null);
  if (target) {
    const now = await browser.tabs.get(restored.id);
    const index = now.index < target.index ? target.index - 1 : target.index;
    if (now.windowId !== target.windowId || now.index !== index) {
      await browser.tabs.move(restored.id, { windowId: target.windowId, index });
    }
  }

  // sessions.restore selects the restored tab. Pick focus per the option, but
  // only if the swap happened in the tab the user was looking at.
  let focusId = prevActive && prevActive.id;
  if (removed.active || created.active) {
    focusId = opts.focus === "original" || !target ? restored.id : created.tabId;
  }
  if (focusId !== undefined) await browser.tabs.update(focusId, { active: true }).catch(() => {});

  log("restored tab", restored.id);
  if (opts.notify && target) await notify(created);
}

// Window-scoped badge: Firefox clears tab-scoped badges when the tab loads a
// page, which both tabs do right after a swap.
async function notify(created) {
  const ident = await browser.contextualIdentities.get(created.cookieStoreId).catch(() => null);
  const where = ident ? `${ident.name} container` : "another container";
  const windowId = created.windowId;
  await browser.action.setBadgeText({ text: "↩", windowId });
  await browser.action.setTitle({ title: `Kept your original tab. Link opened in ${where}.`, windowId });
  setTimeout(() => {
    browser.action.setBadgeText({ text: null, windowId }).catch(() => {});
    browser.action.setTitle({ title: null, windowId }).catch(() => {});
  }, 8000);
}

browser.tabs.onCreated.addListener(async (tab) => {
  const time = Date.now();
  const ours = restoring > 0 || ourTabIds.has(tab.id);
  await ready;
  remember(tab, time);
  scheduleRefresh();
  handle({
    type: "created", time, tabId: tab.id, windowId: tab.windowId, index: tab.index,
    cookieStoreId: tab.cookieStoreId, url: tab.url, active: tab.active,
    openerTabId: tab.openerTabId, ours,
  });
});

browser.tabs.onRemoved.addListener(async (tabId, { windowId, isWindowClosing }) => {
  const time = Date.now();
  await ready;
  const info = cache.get(tabId);
  cache.delete(tabId);
  schedulePersist();
  scheduleRefresh();
  if (isWindowClosing || !info) return;
  handle({ type: "removed", time, tabId, ...info, windowId, ours: ourTabIds.has(tabId) });
});

browser.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  await ready;
  remember(tab);
});

for (const ev of ["onMoved", "onActivated", "onAttached", "onDetached"]) {
  browser.tabs[ev].addListener(() => ready.then(scheduleRefresh));
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local") loadOptions();
});

browser.action.onClicked.addListener(() => browser.runtime.openOptionsPage());
