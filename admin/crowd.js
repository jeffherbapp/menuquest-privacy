// The admin panel's MQ recommended tab (C2). What the anonymous diner takes add up to: the badge
// at each place and dish, the numbers behind it, and why something has no badge. You can hide a
// dish, a place or one anonymous diner (shown only as a short code), and rebuild the badges now.
// The app itself only ever gets the badge, never these numbers.
// Every read and change goes through admin-api (sign-in, admin list, authenticator code, audit
// log), with the page's own helpers (window.MQAdmin, from admin.js). Text from the server is
// always set with textContent.
(() => {
  "use strict";

  const A = window.MQAdmin;
  if (!A) return;
  const { callApi, el, button, badge, num, when, route, show } = A;
  const $ = (id) => document.getElementById(id);

  const crowd = {
    loaded: false,
    data: null,       // { overview, places }
    filter: "all",
    search: "",
    place: null,      // the open place's data, or null
    busy: false,
  };

  const FILTERS = [
    ["all", "All"],
    ["recommended", "Recommended"],
    ["close", "Close"],
    ["flagged", "Flagged"],
    ["hidden", "Hidden"],
  ];
  const count = (n, one, many) => num(n) + " " + (n === 1 ? one : many);
  const score = (v) => (v === null || v === undefined ? "–" : Number(v).toFixed(2));

  function say(text, isError) {
    $("cw-status").className = "status" + (isError ? " err" : "");
    $("cw-status").textContent = text || "";
  }

  /** Runs an API call; on sign-in trouble hands back to the sign-in flow. Returns the body or null. */
  async function api(routeName, body, failText) {
    try {
      const res = await callApi(routeName, body);
      if (res.status === 401) { route(); return null; }
      if (res.status === 403 && res.body && res.body.error && res.body.error.code !== "mfa_required") { show("denied"); return null; }
      if (res.status !== 200) {
        const m = res.body && res.body.error && res.body.error.message;
        say(m || (failText || "That didn't work") + " (" + res.status + ").", true);
        return null;
      }
      return res.body;
    } catch (e) {
      console.error(e);
      say("Couldn't reach the server. Nothing changed.", true);
      return null;
    }
  }

  async function load(keepStatus) {
    crowd.loaded = true;
    if (!keepStatus) say("Loading…");
    const body = await api("crowd", { search: crowd.search || null, filter: crowd.filter, limit: 200 }, "Couldn't load MQ recommended");
    if (!body) return;
    crowd.data = body;
    if (!keepStatus) say("");
    renderOverview();
    renderList();
  }

  function open() {
    if (!crowd.loaded) { renderControls(); load(false); }
  }

  // MARK: Overview

  function tile(value, label) {
    const t = el("div", "tile");
    t.append(el("span", "tile-value", value), el("span", "tile-label", label));
    return t;
  }

  function renderOverview() {
    const o = (crowd.data && crowd.data.overview) || {};
    const c = el("section", "card dash-card");
    c.append(el("h2", null, "MQ recommended"));
    c.append(el("p", null, "Anonymous takes from diners who chose to share. The app only ever shows the badge; these numbers stay here."));
    const tiles = el("div", "tiles");
    tiles.append(
      tile(num(o.diners), "Diners sharing"),
      tile(num(o.takes), "Dish takes"),
      tile(num(o.favorites), "Restaurant favorites"),
      tile(num(o.places), "Places with takes"),
      tile(num(o.places_recommended), "Places recommended"),
      tile(num(o.dishes_recommended), "Dishes recommended"),
      tile(num(o.flagged), "Flagged"),
    );
    c.append(tiles);
    const h = o.hidden || {};
    const last = o.last_rebuild;
    c.append(el("p", "note", "Hidden: " + count(h.dish, "dish", "dishes") + ", " + count(h.place, "place", "places") + ", " +
      count(h.diner, "diner", "diners") + ". " +
      (last ? "Last rebuild " + when(last.at) + " (" + count(last.places, "place", "places") + " and " + count(last.dishes, "dish", "dishes") +
        " with the badge)." : "Not rebuilt yet.") +
      " It rebuilds every night at 9:30 UTC."));
    const rebuild = button("Rebuild now", "button small quiet", rebuildNow);
    rebuild.disabled = crowd.busy;
    c.append(rebuild);
    $("cw-overview").replaceChildren(c);
  }

  async function rebuildNow() {
    if (crowd.busy) return;
    crowd.busy = true;
    say("Rebuilding…");
    const body = await api("crowd_rebuild", {}, "Couldn't rebuild");
    crowd.busy = false;
    if (!body) { renderOverview(); return; }
    say("Rebuilt: " + count(body.places, "place", "places") + " and " + count(body.dishes, "dish", "dishes") + " have the badge.");
    await load(true);
    if (crowd.place) await openPlace(crowd.place.place.place_id, true);
  }

  // MARK: Places

  function renderControls() {
    const form = el("form", "cw-search");
    form.setAttribute("role", "search");
    const input = el("input");
    input.type = "search";
    input.placeholder = "Restaurant name or key";
    input.setAttribute("aria-label", "Search restaurants");
    input.maxLength = 100;
    input.value = crowd.search;
    form.append(input, button("Search", "button small quiet", () => form.requestSubmit()));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      crowd.search = input.value.trim();
      load(false);
    });

    const chips = el("div", "chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Show");
    for (const [key, label] of FILTERS) {
      const b = button(label, "chip", () => { crowd.filter = key; renderControls(); load(false); });
      b.setAttribute("aria-pressed", String(crowd.filter === key));
      chips.append(b);
    }
    $("cw-controls").replaceChildren(form, chips,
      el("p", "muted", "Close: 5 or more diners, a score from 0.55 to just under 0.65, no badge yet. Flagged: most takes come from diners new this month."));
  }

  function renderList() {
    const places = (crowd.data && crowd.data.places) || [];
    const box = $("cw-list");
    if (!places.length) {
      box.replaceChildren(el("p", "muted", crowd.filter === "all" && !crowd.search
        ? "No takes yet. They start once the app can share them (C3 and C4)."
        : "Nothing matches."));
      return;
    }
    const table = el("table", "periods cw-table");
    const head = el("tr");
    for (const h of ["Restaurant", "Badge", "Diners", "Mostly Not for me", "Score", "Dishes with the badge"]) head.append(el("th", null, h));
    const thead = el("thead");
    thead.append(head);
    const tbody = el("tbody");
    for (const p of places) {
      const tr = el("tr");
      const name = el("th");
      const link = button(p.name || p.place_id, "link-button inline cw-name", () => openPlace(p.place_id, false));
      name.append(link, el("span", "muted cw-key", p.place_id));
      const tags = el("span", "cw-tags");
      if (p.flagged) tags.append(badge("Flagged", "off"));
      if (p.hidden) tags.append(badge("Hidden", "off"));
      if (tags.childElementCount) name.append(tags);
      const b = el("td");
      b.append(p.recommended ? badge("Yes", "on") : el("span", "muted", p.reason || "No"));
      tr.append(name, b, el("td", null, num(p.diners)), el("td", null, num(p.mostly_not_for_me)), el("td", null, score(p.score)),
        el("td", null, num(p.dishes_recommended)));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    const scroll = el("div", "table-scroll");
    scroll.append(table);
    const card = el("section", "card");
    card.append(scroll);
    box.replaceChildren(card);
  }

  // MARK: One place

  async function openPlace(placeId, keepStatus) {
    if (!keepStatus) say("Loading…");
    const body = await api("crowd_place", { placeId }, "Couldn't load that restaurant");
    if (!body) return;
    if (!keepStatus) say("");
    crowd.place = body;
    renderPlace();
    $("cw-list").hidden = true;
    $("cw-controls").hidden = true;
    $("cw-detail").hidden = false;
    $("cw-detail").scrollIntoView({ block: "start" });
  }

  function closePlace() {
    crowd.place = null;
    $("cw-detail").hidden = true;
    $("cw-list").hidden = false;
    $("cw-controls").hidden = false;
  }

  async function hide(kind, ref, hidden, label) {
    if (crowd.busy || !crowd.place) return;
    let why = null;
    if (hidden) {
      why = window.prompt("Hide " + label + "? It stops counting toward the badge at once. A note for the log (optional):", "");
      if (why === null) return;
      why = why.trim().slice(0, 300) || null;
    }
    crowd.busy = true;
    say(hidden ? "Hiding…" : "Unhiding…");
    const placeId = crowd.place.place.place_id;
    const body = await api("crowd_hide", { kind, ref, placeId: kind === "diner" ? placeId : undefined, hidden, why },
      hidden ? "Couldn't hide it" : "Couldn't unhide it");
    crowd.busy = false;
    if (!body) return;
    say((hidden ? "Hidden: " : "Unhidden: ") + label + ". The badges are rebuilt.");
    await load(true);
    await openPlace(placeId, true);
  }

  function renderPlace() {
    const d = crowd.place;
    const p = d.place;
    const card = el("section", "card cw-place");
    card.append(button("‹ All restaurants", "link-button", closePlace));
    const title = el("h2", null, p.name || p.place_id);
    card.append(title, el("p", "muted", p.place_id));

    const line = el("p", "cw-verdict");
    line.append(p.recommended ? badge("MQ recommended", "on") : badge("No badge", "off"));
    if (p.reason) line.append(el("span", null, " " + p.reason));
    if (p.flagged) line.append(" ", badge("Flagged: mostly new diners this month", "off"));
    card.append(line);
    if (p.hidden && p.why_hidden) card.append(el("p", "muted", "Why hidden: " + p.why_hidden));

    const tiles = el("div", "tiles");
    tiles.append(tile(num(p.diners), "Diners"), tile(num(p.mostly_not_for_me), "Mostly Not for me"), tile(score(p.score), "Score (bar 0.65)"),
      tile(num(p.dishes_recommended), "Dishes with the badge"));
    card.append(tiles);
    card.append(p.hidden
      ? button("Unhide this restaurant", "button small quiet", () => hide("place", p.place_id, false, p.name || p.place_id))
      : button("Hide this restaurant", "button small quiet", () => hide("place", p.place_id, true, p.name || p.place_id)));

    // Dishes.
    card.append(el("h3", null, "Dishes"));
    if (!d.dishes.length) card.append(el("p", "muted", "No dish takes here."));
    else {
      const table = el("table", "periods cw-table");
      const head = el("tr");
      for (const h of ["Dish", "Diners", "Not for me", "Score", "Badge", ""]) head.append(el("th", null, h));
      const thead = el("thead");
      thead.append(head);
      const tbody = el("tbody");
      for (const x of d.dishes) {
        const tr = el("tr");
        const b = el("td");
        b.append(x.recommended ? badge("Yes", "on") : el("span", "muted", x.reason || "No"));
        const act = el("td");
        act.append(x.hidden
          ? button("Unhide", "link-button inline", () => hide("dish", x.dish_id, false, x.name))
          : button("Hide", "link-button inline", () => hide("dish", x.dish_id, true, x.name)));
        tr.append(el("th", null, x.name), el("td", null, num(x.diners)), el("td", null, num(x.not_for_me)), el("td", null, score(x.score)), b, act);
        tbody.append(tr);
      }
      table.append(thead, tbody);
      const scroll = el("div", "table-scroll");
      scroll.append(table);
      card.append(scroll);
    }

    // Diners, as short codes only.
    card.append(el("h3", null, "Diners"));
    card.append(el("p", "muted", "Each is an anonymous code, never who they are. Hiding a diner hides all their takes, everywhere."));
    if (!d.diners.length) card.append(el("p", "muted", "None."));
    else {
      const table = el("table", "periods cw-table");
      const head = el("tr");
      for (const h of ["Code", "Dishes", "Their takes", "First seen", "Favorite", ""]) head.append(el("th", null, h));
      const thead = el("thead");
      thead.append(head);
      const tbody = el("tbody");
      for (const x of d.diners) {
        const tr = el("tr");
        const code = el("th");
        code.append(el("code", null, x.code + "…"));
        if (x.hidden) code.append(" ", badge("Hidden", "off"));
        const pattern = el("td", null, x.pattern);
        if (x.counts_half) pattern.append(el("span", "muted", " · counts half"));
        const act = el("td");
        act.append(x.hidden
          ? button("Unhide", "link-button inline", () => hide("diner", x.code, false, "diner " + x.code))
          : button("Hide", "link-button inline", () => hide("diner", x.code, true, "diner " + x.code)));
        tr.append(code, el("td", null, num(x.dishes)), pattern, el("td", null, x.first_month || "–"), el("td", null, x.favorite ? "Yes" : "No"), act);
        tbody.append(tr);
      }
      table.append(thead, tbody);
      const scroll = el("div", "table-scroll");
      scroll.append(table);
      card.append(scroll);
    }
    $("cw-detail").replaceChildren(card);
  }

  window.MQCrowd = Object.freeze({ open });
})();
