// ---- what belongs to one person: space, devices, and the profile ----
async function spacePage(at) {
  const s = await api("space"), me = S.me;
  const parts = [["photos", s.photos], ["film", s.films], ["text", s.documents], ["file", s.other], ["versions", s.versions], ["trash", s.trash]];
  const names = ["space.photos", "space.films", "space.documents", "space.other", "space.versions", "space.trash"];
  const free = Math.max(0, Math.min(me.most - me.used, me.disk ?? Infinity));
  fill(at, title(t("space")),
    h("section.big", null, h("p.huge", null, bytes(free).split(" ").map((x, n) => n ? h("small", null, ` ${t("space.free", { unit: x })}`) : x)), h("span.meter.parts", { role: "img", "aria-label": t("space.used", { used: bytes(me.used), most: bytes(me.most) }) }, parts.map(([, n], k) => n > 0 && h(`i.p${k}`, { style: { width: 100 * n / me.most + "%" } }))), h("p.dim", null, t("space.used", { used: bytes(me.used), most: bytes(me.most) }), ". ", t(me.disk != null && me.disk < me.most - me.used ? "space.diskLow" : "space.more"))),
    h("div.two", null,
      h("section", null, h("h2", null, t("space.what")), h("ul.facts", null, parts.map(([sign, n], k) => h("li", null, h(`i.p${k}`), icon(sign, 19), h("span.grow", null, t(names[k])), h("b", null, bytes(n)))), ), s.trash > 0 && h("a.key", { href: "/trash" }, icon("trash", 18), h("span", null, t("space.toTrash")))),
      h("section", null, h("h2", null, t("space.large")), s.large.length ? collection(s.large, { way: true, lines: true, change: true, items: s.large }) : h("p.dim", null, t("files.none")))));
}

function deviceOf(agent) {
  const os = /iPad/.test(agent) ? "iPad" : /iPhone/.test(agent) ? "iPhone" : /Android/.test(agent) ? "Android" : /Mac OS X/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /CrOS/.test(agent) ? "Chromebook" : /Linux/.test(agent) ? "Linux" : null;
  const app = /BuludApp\//.test(agent) ? "Bulud" : /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /SamsungBrowser/.test(agent) ? "Samsung Internet" : /Firefox|FxiOS/.test(agent) ? "Firefox" : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : null;
  return { os, app, sign: /iPhone|Android/.test(os ?? "") ? "phone" : os === "iPad" ? "tablet" : os === "Mac" ? "laptop" : "pc" };
}
async function devicesPage(at) {
  const d = await api("devices");
  const end = tries(async (path, text) => { await api(path, { method: "DELETE" }); tell(text); page.refresh(); });
  fill(at, title(t("devices")),
    h("section.offer", null, h("div", null, h("h2", null, t("drive.title")), h("p.dim", null, t("drive.text")), button(t("drive.add"), driveDialog, { sign: "device", main: true })),
      d.drives.length > 0 && h("ul.facts", null, d.drives.map(k => h("li", null, icon("device", 21), h("span.grow", null, h("b.one", null, k.label), h("small.dim", null, k.seen ? ago(k.seen) : t("drive.unused"))), button(t("drive.end"), async () => { if (await sure(t("drive.endTitle", { name: k.label }), t("drive.endText"), t("drive.end"), { sign: "device" })) end(`drives/${k.id}`, t("drive.ended")); }, { quiet: true }))))),
    h("section", null, h("h2", null, t("sessions")), h("ul.facts", null, d.sessions.map(s => { const v = deviceOf(s.agent); return h("li", null, icon(v.sign, 21), h("span.grow", null, h("b.one", null, v.os ?? t("sessions.unknown")), h("small.dim", null, [v.app, s.this ? t("sessions.this") : ago(s.seen)].filter(Boolean).join(", "))), !s.this && button(t("signout"), () => end(`sessions/${s.id}`, t("sessions.ended")), { quiet: true })); }))));
}
const driveDialog = tries(async () => {
  const mine = deviceOf(navigator.userAgent), systems = ["Mac", "Windows", "Linux"];
  const label = await askText(t("drive.add"), t("drive.name"), mine.os ? `${mine.os}` : "Computer", t("next"));
  if (!label) return;
  const key = await post("drives", { label });
  let os = systems.includes(mine.os) ? mine.os : "Mac";
  await dialog(t("drive.add"), () => {
    const box = h("div.sharing");
    const copy = (name, value) => h("div.row", null, h("span.grow", null, h("small.dim", null, t(name)), h("b.one.code-text", null, value)), round("copy", t("copy.it"), e => copyText(value, e.currentTarget)));
    const paint = () => {
      const address = os === "Linux" ? `${location.protocol === "https:" ? "davs" : "dav"}://${location.host}/dav/` : `${location.origin}/dav/`;
      fill(box, h("div.tabs", { role: "group", "aria-label": t("drive.system") }, systems.map(s => h("button", { type: "button", "aria-pressed": String(s === os), onclick() { os = s; paint(); } }, s))), h("ol", null, t("drive.steps" + os).split("|").map(s => h("li", null, s))), h("div.panel", null, copy("drive.address", address), copy("username", key.username), copy("password", key.password)), h("p.dim", null, t("drive.once")));
    };
    paint();
    return [box, answers(button(t("done"), () => $("dialog[open]").close(), { main: true }))];
  }, { wide: true });
  page.refresh?.();
});

async function profilePage(at) {
  const me = S.me;
  const name = field(t("name.first"), { value: me.name, autocomplete: "given-name", maxlength: 60, autocapitalize: "words" }), surname = field(t("name.last"), { value: me.surname, autocomplete: "family-name", maxlength: 60, autocapitalize: "words" });
  const form = h("form", null, h("div.pair", null, name, surname), h("div.field.fixed", null, h("span", null, h("small", null, t("username")), h("b", null, me.username)), icon("lock", 18)), h("small.dim", null, t("profile.seen")), button(t("save"), null, { main: true, type: "submit" }));
  busy(form, async () => { S.me = { ...S.me, ...await post("me", { name: name.input.value, surname: surname.input.value }) }; tell(t("saved")); shell(); page.refresh(); });
  const put = async b => { S.me.photo = (await api("me/photo", b ? { method: "PUT", body: b } : { method: "DELETE" })).photo; shell(); page.refresh?.(); };
  const photo = () => chooseFiles({ accept: "image/*" }, tries(async ([file]) => { const b = await square(file); if (!b) throw new Trouble("invalid", t("photo.bad")); await put(b); }));
  const remove = tries(async () => { const old = await (await fetch(`/api/photo/${me.id}?v=${me.photo}`)).blob(); await put(); tell(t("photo.removed"), { sign: "camera", label: t("undo"), run: tries(() => put(old)) }); });
  const line = (sign, name, text, what) => h("li", null, icon(sign, 21), h("span.grow", null, h("b", null, name), h("small.dim", null, text)), what);
  fill(at, h("section.who", null, h("span.photo", null, h("button.pic", { type: "button", tabindex: "-1", "aria-hidden": "true", onclick: photo }, face(me, 132)), me.photo > 0 && round("trash", t("photo.remove"), remove, { class: "round off" }), round("camera", t("photo.change"), photo)), h("div.grow", null, h("h1", null, fullName(me)), h("p.dim", null, me.username))),
    h("div.two", null, h("section", null, h("h2", null, t("profile.about")), form),
      h("section", null, h("h2", null, t("profile.safe")), h("ul.facts", null,
        line("key", t("password"), t("password.text"), button(t("change"), passwordDialog)),
        line("shield", t("code.title"), t(me.code ? "code.on" : "code.text"), toggle(me.code, t("code.title"), codeDialog)),
        line("globe", t("language"), t("language.text"), h("button.key", { type: "button", onclick: e => menu(["", "en", "de", "az"].map(l => ({ label: l ? LANGUAGES[l] : t("language.browser"), on: me.language === l, run: tries(async () => { await post("me/language", { language: l }); S.me.language = l; speak(l); shell(); render(); }) })), e.currentTarget) }, h("span", null, me.language ? LANGUAGES[me.language] : t("language.browser")), icon("down", 16))),
        !APP && line("phone", t("app.title"), t("app.short"), h("a.key", { href: "/app" }, t("app.show"))),
        !APP && line("moon", t("theme"), t("signout.text"), h("button.key", { type: "button", onclick: e => menu(["", "light", "dark"].map(k => ({ label: t(k ? `theme.${k}` : "language.browser"), on: theme() === k, run() { memory.set("theme", k); dress(); render(); } })), e.currentTarget) }, h("span", null, t(theme() ? `theme.${theme()}` : "language.browser")), icon("down", 16))),
        !APP && line("out", t("signout"), t("signout.text"), button(t("signout"), signOut))))));
}
const signOut = tries(async () => { await post("logout"); S.me = null; history.replaceState(null, "", "/"); render(); });
async function square(file) { try { const im = await createImageBitmap(file), s = Math.min(im.width, im.height), c = h("canvas"); c.width = c.height = Math.min(512, s); c.getContext("2d").drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, c.width, c.height); return await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.86)); } catch { return null; } }
const passwordDialog = () => dialog(t("password.change"), (close, form) => {
  const old = field(t("password.old"), { type: "password", autocomplete: "current-password", required: true }), w = newPassword(t("password.new"));
  const all = [h("input", { type: "text", autocomplete: "username", value: S.me.username, hidden: true }), old, w.parts, h("small.dim", null, t("password.others")), answers(button(t("cancel"), () => close(), { quiet: true }), button(t("save"), null, { main: true, type: "submit" }))];
  setTimeout(() => busy(form, async () => { await post("me/password", { old: old.input.value, new: w.check() }); close(); tell(t("password.changed"), { sign: "key" }); }));
  return all;
}, { sign: "key" });
async function codeDialog(on) {
  const made = on ? await post("me/code") : null, picture = made && await code(made.address);
  const ok = await dialog(t("code.title"), (close, form) => {
    const f = field(t("code.field"), { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7, required: true });
    setTimeout(() => busy(form, async () => { await post("me/code", { on, code: f.input.value }); S.me.code = on; close(true); }));
    return [h("p", null, t(on ? "code.scan" : "code.stop")), picture, made && h("p.dim.mid", null, t("code.type"), h("br"), h("b.code-text", null, made.secret.replace(/(.{4})/g, "$1 "))), f, answers(button(t("cancel"), () => close(false), { quiet: true }), button(t(on ? "turn.on" : "turn.off"), null, { main: true, type: "submit" }))];
  }, { sign: "shield" });
  if (ok) page.refresh();
  return !!ok;
}
