// ---- the parts that every page is made of ----
const mark = size => h("img.mark", { src: $("link[rel=icon]").href, width: size, height: size, alt: "" });
const button = (label, onclick, { sign, main, quiet, bad, type = "button", ...more } = {}) => h(`button.key${main ? ".main" : ""}${quiet ? ".quiet" : ""}${bad ? ".bad" : ""}`, { type, onclick, ...more }, sign && icon(sign, 18, main ? 2 : 1.7), label && h("span", null, label));
const round = (sign, label, onclick, more) => h("button.round", { type: "button", "aria-label": label, title: label, onclick, ...more }, icon(sign));
const initials = p => ((p.name?.[0] ?? "") + (p.surname?.[0] ?? "") || p.username.slice(0, 2)).toLocaleUpperCase(lang);
const face = (p, size = 36) => h("span.face", { style: { width: size + "px", height: size + "px", "font-size": size * 0.36 + "px" }, title: fullName(p) }, p.photo ? h("img", { src: `/api/photo/${p.id}?v=${p.photo}`, alt: "", loading: "lazy" }) : initials(p));
const meter = (part, label, plain) => h("span.meter", { role: "img", "aria-label": label }, h(`i${part > 0.9 && !plain ? ".high" : ""}`, { style: { width: clamp(part * 100, part > 0 ? 1 : 0, 100) + "%" } }));
function field(label, { value = "", type = "text", after, hint, ...more } = {}) {
  const input = h("input", { type, value, autocapitalize: "off", spellcheck: "false", ...more });
  const el = h("label.field", null, h("span", null, h("small", null, label), input), after);
  el.input = input;
  if (type === "password") el.append(round("eye", t("password.show"), e => { const on = input.type === "password"; input.type = on ? "text" : "password"; e.currentTarget.setAttribute("aria-pressed", on); e.preventDefault(); }, { class: "round see" }));
  return hint ? Object.assign(h("div.hinted", null, el, h("small.dim", null, hint)), { input }) : el;
}
const toggle = (on, label, onchange) => h("button.switch", { type: "button", role: "switch", "aria-checked": String(on), "aria-label": label, async onclick(e) { const b = e.currentTarget, to = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", to); try { if (await onchange(to) === false) throw 0; } catch (x) { b.setAttribute("aria-checked", !to); if (x) tell(x.message, { bad: true }); } } }, h("i"));
const empty = (sign, title, text, ...more) => h("div.empty", null, h("span.sign", null, icon(sign, 30, 1.5)), h("h2", null, title), text && h("p.dim", null, text), more);
const spinner = () => h("i.spinner", { role: "status", "aria-label": t("loading") });
const fail = (e, again) => empty("warn", t("error.title"), e.message, again && button(t("again"), again));

/// A short message at the bottom.
function tell(text, { bad, label, run } = {}) {
  let box = $("#tell") ?? document.body.appendChild(h("div", { id: "tell", "aria-live": "polite" }));
  const one = h(`div.note${bad ? ".bad" : ""}`, null, h("span", null, text), label && h("button", { type: "button", onclick() { one.remove(); run(); } }, label));
  box.append(one);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => one.remove(), label ? 9000 : 5000);
}
const tries = run => async (...a) => { try { return await run(...a); } catch (e) { if (e.name !== "AbortError") { console.error(e); tell(e.message, { bad: true }); } } };
async function copyText(text, el) {
  try { await navigator.clipboard.writeText(text); }
  catch { const a = h("textarea", { style: { position: "fixed", opacity: 0 } }); a.value = text; (el?.closest("dialog") ?? document.body).append(a); a.select(); document.execCommand("copy"); a.remove(); } // plain http has no clipboard
  tell(t("copied"));
}

/// A dialog gives what `close` was called with, or null.
function dialog(title, make, { wide, sign, bad } = {}) {
  return new Promise(done => {
    let answer = null;
    const close = v => { answer = v; el.close(); };
    const el = h(`dialog${wide ? ".wide" : ""}`, { "aria-label": title, onclose() { el.remove(); done(answer); }, onclick(e) { if (e.target === el) el.close(); } });
    const form = h("form", { method: "dialog", onsubmit: e => e.preventDefault() }, h("header", null, sign && h(`span.sign${bad ? ".bad" : ""}`, null, icon(sign, 22)), h("h2", null, title), round("x", t("close"), () => el.close(), { class: "round shut" })));
    form.append(...[make(close, form)].flat(3).filter(c => c != null && c !== false));
    el.append(form);
    document.body.append(el);
    el.showModal();
    const first = $("[autofocus], input:not([type=checkbox]):not([type=radio])", form);
    if (first && !(narrow.matches && !first.hasAttribute("autofocus"))) { first.focus(); first.select?.(); }
  });
}
const answers = (...b) => h("footer", null, b);
const sure = (title, text, yes, { bad = true, sign = "trash", other } = {}) => dialog(title, close => [h("p", null, text), answers(button(t("cancel"), () => close(false), { quiet: true }), other && button(other, () => close("other")), h(`button.key.main${bad ? ".danger" : ""}`, { type: "button", autofocus: true, onclick: () => close(true) }, yes))], { sign, bad });
function askText(title, label, value, yes, { select } = {}) {
  return dialog(title, (close, form) => {
    const f = field(label, { value, maxlength: 250, autofocus: true });
    form.onsubmit = e => { e.preventDefault(); if (f.input.value.trim()) close(f.input.value.trim()); };
    setTimeout(() => f.input.setSelectionRange(0, select ?? value.length));
    return [f, answers(button(t("cancel"), () => close(null), { quiet: true }), button(yes, null, { main: true, type: "submit" }))];
  });
}

/// A menu at a button or at the mouse. On a phone it comes from below.
function menu(items, at) {
  $("#menu")?.remove();
  items = items.filter(Boolean);
  const before = document.activeElement;
  const close = () => { el.remove(); removeEventListener("keydown", keys, true); removeEventListener("resize", close); before?.focus?.({ preventScroll: true }); };
  const list = h("div.list", { role: "menu" }, items.map(i => i === "-" ? h("hr") : h(`button${i.bad ? ".bad" : ""}`, { type: "button", role: "menuitem", onclick() { close(); i.run(); } }, i.sign ? icon(i.sign, 18) : h("span.nosign"), h("span", null, i.label), i.on && icon("check", 17, 2.2))));
  const el = h("div", { id: "menu", onpointerdown(e) { if (e.target === el) { e.preventDefault(); close(); } }, oncontextmenu(e) { e.preventDefault(); } }, list);
  const keys = e => {
    const all = $$("button", list), n = all.indexOf(document.activeElement);
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); all[(n + (e.key === "ArrowDown" ? 1 : all.length - 1) + (n < 0 && e.key === "ArrowUp" ? 1 : 0)) % all.length].focus(); }
  };
  // a dialog lies over everything else
  ($("dialog[open]") ?? document.body).append(el);
  if (!narrow.matches) {
    const r = at instanceof Event ? { left: at.clientX, bottom: at.clientY, top: at.clientY, right: at.clientX } : at.getBoundingClientRect();
    const w = list.offsetWidth, tall = list.offsetHeight;
    list.style.left = clamp(r.left + w > innerWidth - 8 ? r.right - w : r.left, 8, innerWidth - w - 8) + "px";
    list.style.top = (r.bottom + 6 + tall > innerHeight - 8 && r.top - tall - 6 > 8 ? r.top - tall - 6 : Math.min(r.bottom + 6, innerHeight - tall - 8)) + "px";
  }
  addEventListener("keydown", keys, true);
  addEventListener("resize", close);
  $("button", list)?.focus({ preventScroll: true });
}

/// A small picture, or the sign of the kind if there is none.
function thumb(i, width = 400) {
  const kind = kindOf(i), el = h(`span.thumb.k-${kind}`, null);
  const sign = () => fill(el, icon(SIGN[kind], 20, 1.6));
  if ((kind === "image" || kind === "video") && endingOf(i.name) !== "svg") el.append(h("img", { src: small(i, width), alt: "", loading: "lazy", decoding: "async", draggable: "false", onerror: sign }));
  else if (i.cover && width) { const [id, changed] = i.cover.split("-"); el.append(h("img", { src: small({ id, changed: +changed }), alt: "", loading: "lazy", decoding: "async", draggable: "false", onerror: sign }), h("span.fold", null, icon("folder", 15, 2))); }
  else sign();
  return el;
}
async function code(text) { const { qr } = await load("qr"); const rows = qr(text); if (!rows) return null; const n = rows.length + 4; const el = document.createElementNS("http://www.w3.org/2000/svg", "svg"); el.setAttribute("viewBox", `0 0 ${n} ${n}`); el.setAttribute("class", "code"); el.setAttribute("role", "img"); el.setAttribute("aria-label", t("code")); el.innerHTML = `<path d="${rows.map((r, y) => r.map((on, x) => on ? `M${x + 2} ${y + 2}h1v1h-1z` : "").join("")).join("")}"/>`; return el; }
