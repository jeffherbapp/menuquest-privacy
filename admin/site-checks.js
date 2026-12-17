// The admin panel's Website check list (F0), on the Pre-loading tab. The menu search writes down
// the websites that may not be the restaurant's; here each one gets an answer: Theirs or Not theirs.
// That's all it does. No menu is hidden or held and no link changes, whatever the answer.
// Every read and change goes through admin-api (sign-in, admin list, authenticator code, audit
// log), with the page's own helpers (window.MQAdmin, from admin.js). Text from the server is
// always set with textContent.
(() => {
  "use strict";

  const A = window.MQAdmin;
  if (!A) return;
  const { callApi, el, button, badge, num, when, route, show } = A;
  const $ = (id) => document.getElementById(id);

  const KINDS = {
    spam: "Gambling spam", parked: "For sale or closed", placeholder: "Unfinished site", sample: "Sample menu text",
    not_theirs: "Not a restaurant's menu", other_place: "Another name", elsewhere: "Another city",
  };
  const TARGET = 200; // new websites to check before judging (Jeff's plan, 2026-12-17)
  const checks = { loaded: false, data: null, busy: new Set() };

  function say(text, isError) {
    $("wc-status").className = "status" + (isError ? " err" : "");
    $("wc-status").textContent = text || "";
  }

  async function load(quiet) {
    checks.loaded = true;
    if (!quiet) say("Loading…");
    try {
      const res = await callApi("website_checks", {});
      if (res.status === 401) return route();
      if (res.status === 403 && res.body && res.body.error && res.body.error.code !== "mfa_required") return show("denied");
      // Before the server has it, there's nothing to show.
      $("wc-section").hidden = res.status === 404;
      if (res.status !== 200) return say("Couldn't load the list (" + res.status + ").", true);
      checks.data = res.body;
      if (!quiet) say("");
      render();
    } catch (e) {
      console.error(e);
      say("Couldn't reach the server.", true);
    }
  }

  function open() {
    if (checks.loaded) render();
    else load(false);
  }

  async function answer(item, value) {
    if (checks.busy.has(item.place_id)) return;
    checks.busy.add(item.place_id);
    say("Saving…");
    try {
      const res = await callApi("website_check_answer", { placeId: item.place_id, answer: value });
      if (res.status === 401) return route();
      if (res.status !== 200) {
        const m = res.body && res.body.error && res.body.error.message;
        return say(m || "That didn't work (" + res.status + ").", true);
      }
      await load(true);
      say(item.name + ": " + (value === "theirs" ? "theirs." : value === "not_theirs" ? "not theirs." : "back on the list.") + " Nothing else changed.");
    } catch (e) {
      console.error(e);
      say("Couldn't reach the server. Nothing changed.", true);
    } finally {
      checks.busy.delete(item.place_id);
    }
  }

  /** Only a plain web address becomes a link: these sites may be anything. */
  function siteLink(url) {
    let u = null;
    try { u = new URL(url); } catch (_) { /* shown as text */ }
    if (!u || !/^https?:$/.test(u.protocol)) return el("span", null, url);
    const a = el("a", null, u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname : ""));
    a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer nofollow";
    return a;
  }

  function row(item) {
    const li = el("li");
    const head = el("p", "wc-head");
    const where = [item.town, (item.region || "").replace(/^US-/, "")].filter(Boolean).join(", ");
    head.append(el("strong", null, item.name), document.createTextNode(where ? " · " + where + " " : " "), badge(KINDS[item.kind] || item.kind, "off"));
    if (item.overdue) head.append(document.createTextNode(" "), badge("Over a week old", "off"));
    const why = el("p", "muted", "Why: " + item.why + ". ");
    why.append(siteLink(item.website));
    const dishes = (item.dishes || []).filter(Boolean);
    const menu = el("p", "muted", dishes.length
      ? "Menu (" + num(item.dish_count) + "): " + dishes.join(", ")
      : "No menu read from it yet.");
    li.append(head, why, menu);
    const actions = el("div", "button-row");
    if (item.answer) {
      actions.append(el("span", "muted", (item.answer === "theirs" ? "Theirs" : "Not theirs") + ", " + when(item.answered_at)),
        button("Undo", "link-button inline", () => answer(item, null)));
    } else {
      const yes = button("Theirs", "button small quiet", () => answer(item, "theirs"));
      const no = button("Not theirs", "button small quiet", () => answer(item, "not_theirs"));
      yes.setAttribute("aria-label", "Theirs: " + item.name);
      no.setAttribute("aria-label", "Not theirs: " + item.name);
      actions.append(yes, no);
    }
    li.append(actions);
    return li;
  }

  function list(items) {
    const ul = el("ul", "plain-list");
    ul.append(...items.map(row));
    return ul;
  }

  function render() {
    const d = checks.data;
    if (!d) return;
    const c = d.counts || {};
    const waiting = (d.items || []).filter((i) => !i.answer);
    const answered = (d.items || []).filter((i) => i.answer);
    const box = $("wc-body");
    const done = (c.theirs || 0) + (c.not_theirs || 0);
    box.replaceChildren(
      el("p", null, num(c.checked) + " new websites checked so far, of the " + TARGET + " needed to judge it. " + num(c.flagged) + " looked doubtful." +
        (done ? " Of the " + num(done) + " you've answered, " + num(c.not_theirs) + " really weren't theirs." : "")),
      el("p", "muted", "This only keeps a list. It hides no menu and changes no link, whatever you answer."),
    );
    if (c.waiting) {
      box.append(el("h3", null, num(c.waiting) + " waiting for you"), list(waiting));
      if (c.waiting > waiting.length) box.append(el("p", "muted", "Showing the oldest " + num(waiting.length) + "."));
    } else if (c.checked) box.append(el("p", null, "Nothing waiting."));
    if (answered.length) {
      const more = el("details");
      more.append(el("summary", null, "Latest answers"), list(answered));
      box.append(more);
    }
  }

  $("wc-refresh").addEventListener("click", () => load(false));
  window.MQSiteChecks = Object.freeze({ open });
})();
