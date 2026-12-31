// ---- a field with a list: choose what is known, or type something new ----
let choices = 0;

/// `known` gives a Map of name to number of movies. With `many`, commas stand between several names.
function choice(label, input, known, { many = false, what }) {
  const id = `choice${++choices}`, list = h("ul.options", { id: id + "-list", role: "listbox", "aria-label": label, hidden: true });
  let at = -1, typed = false;
  input.id = id;
  for (const [k, v] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": list.id, autocomplete: "off", autocapitalize: "words", spellcheck: "false" })) input.setAttribute(k, v);
  const names = () => input.value.split(many ? "," : "\n").map(s => s.trim()).filter(Boolean);
  // the name that is being typed: the one after the last comma
  const word = () => (many ? input.value.split(",").pop() : input.value).trim();
  const open = () => !list.hidden;

  function show() {
    const all = [...known()].sort(([a], [b]) => a.localeCompare(b)), w = typed ? fold(word()) : "", have = names();
    const fits = all.filter(([n]) => !w || (" " + fold(n)).includes(" " + w));
    const fresh = typed && word() && !all.some(([n]) => sameName(n, word()));
    const option = (name, text, more, on) => h("li.option", { role: "option", "aria-selected": String(on), "data-name": name, onclick: () => pick(name) }, on ? icon("check") : h("span.i"), h("span.name-of", {}, text), more && h("span.count", {}, more));
    fillWith(list,
      fits.map(([n, count]) => option(n, n, count && tr("{n} film // {n} films", { n: count }), have.some(o => sameName(o, n)))),
      fresh && option(word(), tr("Add “{name}”", { name: word() }), tr("new"), false),
      !fits.length && !fresh && h("li.none-yet", {}, tr(what === "director" ? "No director yet. Type a name to add one." : "No series yet. Type a name to add one.")));
    at = -1;
    const closed = list.hidden;
    list.hidden = false;
    if (closed) reach();
    input.setAttribute("aria-expanded", "true");
    input.removeAttribute("aria-activedescendant");
  }
  /// The whole list has to be in sight, also above the keyboard of a phone.
  function reach() {
    const seen = visualViewport?.height || innerHeight, r = list.getBoundingClientRect(), top = input.getBoundingClientRect().top;
    const by = Math.min(r.bottom + 14 - seen, top - 84);
    if (by > 0) scrollBy({ top: by, behavior: calm.matches ? "auto" : "smooth" });
  }
  visualViewport?.addEventListener("resize", () => { if (open()) reach(); });
  function close() {
    list.hidden = true;
    typed = false;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  function pick(name) {
    if (many) {
      const all = names();
      if (typed && word()) all.pop();
      const old = all.findIndex(n => sameName(n, name));
      old < 0 ? all.push(name) : all.splice(old, 1);
      input.value = all.join(", ");
    } else input.value = !typed && sameName(input.value, name) ? "" : name;
    close();
    input.dispatchEvent(new CustomEvent("input", { bubbles: true, detail: "picked" }));
    input.setSelectionRange(input.value.length, input.value.length);
  }
  function move(by) {
    const all = $$(".option", list);
    if (!all.length) return;
    all[at]?.classList.remove("at");
    at = at < 0 && by < 0 ? all.length - 1 : (at + by + all.length) % all.length;
    all[at].classList.add("at");
    all[at].id = `${id}-${at}`;
    all[at].scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", all[at].id);
  }
  input.addEventListener("input", e => { if (e.detail === "picked") return; typed = true; show(); });
  input.addEventListener("click", () => { if (!open()) show(); });
  input.addEventListener("blur", close);
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!open()) show(); move(e.key === "ArrowDown" ? 1 : -1); }
    else if (e.key === "Enter" && open()) { e.preventDefault(); const o = $$(".option", list)[at]; if (o) pick(o.dataset.name); else close(); }
    else if (e.key === "Escape" && open()) close();
  });
  // a press on the list must not take the focus out of the field
  list.addEventListener("mousedown", e => e.preventDefault());
  const arrow = h("button.unfold", { type: "button", tabindex: -1, "aria-label": tr(what === "director" ? "Show every director" : "Show every series"), onmousedown: e => e.preventDefault(), onclick: () => { if (open()) close(); else { input.focus(); show(); } } }, icon("down"));
  return h("div.f", {}, h("label", { for: id }, label), h("div.combo", {}, input, arrow, list));
}

/// Directors or series with the number of their movies, also from uploads that aren't saved yet.
function knownNames(what) {
  const all = new Map(), spelled = new Map();
  const note = (name, n) => { const k = name.trim().toLowerCase(); if (!k) return; if (!spelled.has(k)) spelled.set(k, name.trim()); all.set(spelled.get(k), (all.get(spelled.get(k)) || 0) + n); };
  for (const m of movies) for (const n of what === "director" ? m.directors || [] : [m.series || ""]) note(n, 1);
  for (const j of jobs) if (!j.movie) for (const n of j.says[what]()) note(n, 0);
  return all;
}
