"use strict";

const DEFAULTS = { focus: "container", scope: "all", containers: [], windowMs: 500, notify: false };
const $ = (sel) => document.querySelector(sel);

function save(patch) {
  browser.storage.local.set(patch);
}

async function init() {
  const opts = { ...DEFAULTS, ...(await browser.storage.local.get(DEFAULTS)) };

  for (const name of ["focus", "scope"]) {
    for (const radio of document.querySelectorAll(`input[name=${name}]`)) {
      radio.checked = radio.value === opts[name];
      radio.addEventListener("change", () => save({ [name]: radio.value }));
    }
  }

  const windowMs = $("#windowMs");
  windowMs.value = opts.windowMs;
  windowMs.addEventListener("change", () => {
    const ms = Math.min(5000, Math.max(50, Number(windowMs.value) || DEFAULTS.windowMs));
    windowMs.value = ms;
    save({ windowMs: ms });
  });

  const notify = $("#notify");
  notify.checked = opts.notify;
  notify.addEventListener("change", () => save({ notify: notify.checked }));

  // Rejects if the user has disabled containers; leave the list empty then.
  const idents = await browser.contextualIdentities.query({}).catch(() => []);
  const box = $("#containers");
  // query() lists only real containers, but leaving one (e.g. with "Limit to
  // Designated Sites") swaps into the default, so offer that too.
  const choices = idents.length
    ? [{ cookieStoreId: "firefox-default", name: "No container (default)" }, ...idents]
    : [];
  for (const ident of choices) {
    const label = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = ident.cookieStoreId;
    cb.checked = opts.containers.includes(ident.cookieStoreId);
    cb.addEventListener("change", () => {
      const picked = [...box.querySelectorAll("input:checked")].map((c) => c.value);
      save({ containers: picked });
    });
    label.append(cb, " ", ident.name);
    box.append(label);
  }
}

init();
