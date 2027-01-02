// ---- coming in: signing in, choosing a password, and links for people without an account ----
const gate = (...inside) => h("main.gate", null, h("div.side-form", null, h("div.box", null, inside)), h("div.view", { "aria-hidden": "true" }, h("picture", null, h("source", { media: nightly(), srcset: FILES["sky-night"] }), h("img", { src: FILES["sky-day"], alt: "" }))));
const head = (title, text) => h("header", null, mark(52), h("h1", null, title), text && h("p.dim", null, text));
function busy(form, run) {
  const say = h("p.wrong", { role: "alert", hidden: true });
  form.append(say);
  form.onsubmit = async e => {
    e.preventDefault();
    const b = $("button.main", form);
    b.disabled = true; say.hidden = true; form.classList.add("busy");
    try { await run(); } catch (x) { say.textContent = x.message; say.hidden = false; $("input", form)?.focus(); } finally { b.disabled = false; form.classList.remove("busy"); }
  };
}
function signIn() {
  const name = field(t("username"), { autocomplete: "username", required: true, name: "username" }), word = field(t("password"), { type: "password", autocomplete: "current-password", required: true, name: "password" });
  const digits = field(t("code.field"), { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7 });
  digits.hidden = true;
  const stay = h("input", { type: "checkbox", checked: true });
  const form = h("form", { method: "post" }, name, word, digits, h("label.check", null, stay, h("span", null, t("signin.stay"))), button(t("signin"), null, { main: true, type: "submit" }));
  busy(form, async () => {
    try { await post("login", { username: name.input.value, password: word.input.value, code: digits.input.value, stay: stay.checked }); }
    catch (e) { if (e.word === "code") { digits.hidden = false; setTimeout(() => digits.input.focus()); } throw e; }
    if (location.pathname.startsWith("/start")) history.replaceState(null, "", "/");
    await begin();
  });
  setTimeout(() => name.input.focus());
  return gate(head(t("signin.title"), t("signin.text")), form);
}
/// How hard a password is to guess, from 0 to 4. Long ones of several words count most.
function strength(w) { const kinds = [/[a-zəğıöşüç]/, /[A-ZƏĞİÖŞÜÇ]/, /\d/, /[^\p{L}\d]/u].filter(r => r.test(w)).length, n = new Set(w).size; return w.length < 8 ? 0 : clamp(Math.round((w.length - 6) / 5 + kinds / 2 + (n > 9 ? 1 : n < 5 ? -2 : 0)), 1, 4); }
function newPassword(label) {
  const a = field(label, { type: "password", autocomplete: "new-password", maxlength: 200, required: true }), b = field(t("password.again"), { type: "password", autocomplete: "new-password", maxlength: 200, required: true });
  const bars = h("span.bars", { "aria-hidden": "true" }, [1, 2, 3, 4].map(() => h("i"))), says = h("small.dim", { "aria-live": "polite" }, t("password.hint"));
  a.input.addEventListener("input", () => { const s = strength(a.input.value); [...bars.children].forEach((i, n) => i.classList.toggle("on", n < s)); says.textContent = !a.input.value ? t("password.hint") : t(["password.short", "password.weak", "password.fair", "password.good", "password.best"][s]); });
  return { parts: [a, h("div.strength", null, bars, says), b], check() { if (a.input.value.length < 8) throw new Trouble("invalid", t("password.short")); if (a.input.value !== b.input.value) throw new Trouble("invalid", t("password.differ")); return a.input.value; }, first: a };
}
function startPage(token) {
  const at = gate(h("div.center", null, spinner()));
  api(`start/${encodeURIComponent(token)}`).then(p => {
    const w = newPassword(t("password"));
    const form = h("form", { method: "post" }, h("input", { type: "text", autocomplete: "username", value: p.username, hidden: true }), w.parts, button(t("start.go"), null, { main: true, type: "submit" }), h("small.dim.mid", null, t("start.next", { name: p.username })));
    busy(form, async () => { await post(`start/${encodeURIComponent(token)}`, { password: w.check() }); history.replaceState(null, "", "/"); await begin(); });
    fill($(".box", at), head(t("start.title", { name: p.name || p.username }), t("start.text", { size: bytes(p.most) })), form);
    w.first.input.focus();
  }, e => fill($(".box", at), head(t("start.used"), e.message), h("a.key.main", { href: "/" }, t("signin"))));
  return at;
}
/// Somebody came in with a first password, and needs an own one now.
function mustPage() {
  const old = field(t("password.first"), { type: "password", autocomplete: "current-password", required: true }), w = newPassword(t("password.new"));
  const form = h("form", { method: "post" }, old, w.parts, button(t("start.go"), null, { main: true, type: "submit" }));
  busy(form, async () => { await post("me/password", { old: old.input.value, new: w.check() }); await begin(); });
  return gate(head(t("start.title", { name: S.me.name || S.me.username }), t("must.text")), form);
}

/// The way to the app for Android. On a computer it shows a code that opens this page on the phone.
function appPage() {
  const back = S.me && h("a.key.quiet", { href: "/" }, t("back"));
  if (!ANDROID) {
    const at = gate(head(t("app.title"), t("app.text")), h("div.qr", null, spinner()), h("p.dim.mid", null, t("app.scan")), back);
    code(`${location.origin}/app`).then(c => c && fill($(".qr", at), c));
    return at;
  }
  // without the app, the browser comes back here
  const open = `intent://connect?server=${encodeURIComponent(location.origin)}#Intent;scheme=bulud;package=dev.piremote.bulud;S.browser_fallback_url=${encodeURIComponent(`${location.origin}/app`)};end`;
  return gate(head(t("app.title"), t("app.text")), h("ol.steps", null,
    h("li", null, h("p", null, t("app.get")), h("a.key.main", { href: APK }, icon("download", 18, 2), t("download"))),
    h("li", null, h("p", null, t("app.install"))),
    h("li", null, h("p", null, t("app.open")), h("a.key", { href: open }, icon("phone", 18, 2), t("app.openIt")))), back);
}

/// What a link shows. There is no account, and nothing to change.
function linkPage(token) {
  const at = h("main.public", null, h("div.center", null, spinner()));
  const key = () => S.link?.token === token ? S.link.key : memory.get("link." + token, "");
  S.link = { token, key: key() };
  const open = async id => {
    const f = await api(`s/${token}/folder/${id}?key=${S.link.key}`);
    f.items = arrange(f.items);
    fill($(".inside", at), f.path.length > 1 && h("nav.way", { "aria-label": t("way") }, f.path.map((p, n) => [n > 0 && icon("right", 15), h("button", { type: "button", onclick: tries(() => open(p.id)) }, p.name)])),
      f.items.length ? h("div.cards", null, f.items.map(i => h("button.card", { type: "button", onclick: tries(() => i.dir ? open(i.id) : show(i, f.items)) }, thumb(i), h("b.one", null, i.name), h("small.dim.one", null, i.dir ? t("folder") : bytes(i.size))))) : empty("folder", t("folder.empty")));
  };
  const show = (i, all) => viewer(i, { items: all.filter(x => !x.dir), guest: true });
  const look = async () => {
    const top = await api(`s/${token}?key=${S.link.key}`);
    if (top.locked) {
      const w = field(t("password"), { type: "password", required: true });
      const form = h("form", null, w, button(t("link.open"), null, { main: true, type: "submit" }));
      busy(form, async () => { const { key } = await post(`s/${token}`, { password: w.input.value }); S.link.key = key; memory.set("link." + token, key); at.className = "public"; await look(); });
      at.className = "";
      fill(at, gate(head(t("link.locked"), t("link.lockedText")), form));
      return w.input.focus();
    }
    fill(at, h("header.bar", null, mark(38), h("span.grow", null, h("h1.one", null, top.name), h("small.dim", null, top.dir ? t("link.by", { name: top.by }) : `${bytes(top.size)}, ${t("link.by", { name: top.by })}`)), h("a.key.main", { href: top.dir ? zipOf("") : content(top, true), download: "" }, icon("download", 18, 2), h("span", null, t("download")))), h("div.inside", null));
    if (top.dir) await open(top.id); else fill($(".inside", at), h("button.single", { type: "button", onclick: () => show(top, [top]) }, thumb(top, 1600), h("span.key", null, t("open"))));
  };
  look().catch(e => fill(at, h("div.center", null, empty("link", t("link.gone"), e.message))));
  return at;
}
