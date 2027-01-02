// ---- small helpers that every other file uses ----
const FILES = {{files}};
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 800px)");
const wait = ms => new Promise(r => setTimeout(r, ms));

// h("button.big", {onclick}, "Open"): text always goes in as text, so a file name can't bring code with it
function h(what, props, ...children) {
  const [tag, ...classes] = what.split(".");
  const el = document.createElement(tag || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(3).filter(c => c != null && c !== false));
  return el;
}
const fill = (el, ...children) => { el.replaceChildren(...children.flat(3).filter(c => c != null && c !== false)); return el; };

// ---- the app for Android ----
const ANDROID = /Android/.test(navigator.userAgent);
/// Inside of the app, which shows some of these pages. It has menus, a theme and downloads of its own, see WebScreen.kt there.
const APP = /BuludApp\//.test(navigator.userAgent) && window.BuludApp || null;
if (APP) document.documentElement.classList.add("app");
const APK = "https://github.com/ElmanAASTANOV/pi-remote-apps/releases/download/bulud-android/Bulud.apk";

// ---- things this browser remembers ----
const memory = {
  get(key, other) { try { return JSON.parse(localStorage.getItem("bulud." + key)) ?? other; } catch { return other; } },
  set(key, value) { try { localStorage.setItem("bulud." + key, JSON.stringify(value)); } catch { /* private window: works, but forgets */ } },
};

// ---- light or dark: as the browser says, or as somebody chose in this browser ----
const NIGHT = "(prefers-color-scheme: dark)", system = matchMedia(NIGHT);
const theme = () => APP ? APP.theme() : memory.get("theme", "");
const night = { get matches() { return theme() ? theme() === "dark" : system.matches; } };
const nightly = () => theme() ? night.matches ? "all" : "not all" : NIGHT;
const nights = new Set();
/// Points every rule for the dark at what was chosen. Style sheets that come later call it again.
function dress() {
  for (const s of document.styleSheets) for (const r of s.cssRules) if (r.media?.mediaText.replace(/\s/g, "") === NIGHT.replace(/\s/g, "")) nights.add(r);
  for (const r of nights) r.media.mediaText = nightly();
  document.documentElement.style.colorScheme = theme() || "";
  for (const m of $$("meta[name=theme-color]")) m.content = theme() ? night.matches ? "#0a0d14" : "#ffffff" : m.media === NIGHT ? "#0a0d14" : "#ffffff";
}
dress();
addEventListener("storage", e => { if (e.key === "bulud.theme") { dress(); render(); } });

// ---- the server ----
class Trouble extends Error { constructor(word, text, status) { super(text); this.word = word; this.status = status; } }
const S = { me: null };
async function api(path, { method = "GET", json, body, signal, ...more } = {}) {
  let r;
  try { r = await fetch("/api/" + path, { method, signal, headers: { "X-Bulud": "1", ...(json && { "Content-Type": "application/json" }) }, body: json ? JSON.stringify(json) : body, ...more }); }
  catch (e) { if (e.name === "AbortError") throw e; throw new Trouble("offline", t("error.offline")); }
  const answer = await r.json().catch(() => ({}));
  if (r.ok) return answer;
  if (r.status === 401 && S.me) { S.me = null; render(); }
  if (answer.error === "must") { S.me && (S.me.must = true); render(); }
  throw new Trouble(answer.error ?? "other", wrong(answer), r.status);
}
const post = (path, json = {}) => api(path, { method: "POST", json });
const act = (what, more) => post("items", { do: what, ...more });
const content = (i, save) => `${S.link ? `/api/s/${S.link.token}/content/${i.id}?key=${S.link.key}&` : `/api/items/${i.id}/content?`}v=${i.changed.toString(36)}${save ? "&save=1" : ""}`;
const small = (i, w = 400) => `${S.link ? `/api/s/${S.link.token}/small/${i.id}?key=${S.link.key}&` : `/api/small/${i.id}?`}w=${w}&v=${i.changed.toString(36)}`;
const zipOf = ids => S.link ? `/api/s/${S.link.token}/zip?key=${S.link.key}&ids=${ids}` : `/api/zip?ids=${ids}`;
/// The whole file. `step` hears how much of it is here.
async function bytesOf(i, step) {
  try {
    const r = await fetch(content(i)), parts = [];
    if (!r.ok) throw 0;
    let have = 0;
    for (const from = r.body.getReader();;) { const { done, value } = await from.read(); if (done) break; parts.push(value); step?.(have += value.length, i.size); }
    return await new Blob(parts).arrayBuffer();
  } catch { throw new Trouble("offline", t("error.offline")); }
}

// ---- sizes and days ----
const region = () => navigator.languages.find(l => l.startsWith(lang)) ?? lang;
const units = ["B", "kB", "MB", "GB", "TB"];
function bytes(n) { let u = 0; while (n >= 999.5 && u < 4) { n /= 1000; u++; } return `${num(n, u > 1 && n < 99.5 ? 1 : 0)} ${units[u]}`; }
const num = (n, most = 0) => new Intl.NumberFormat(region(), { maximumFractionDigits: most }).format(n);
const fixed = {};
const dated = (o, ms) => (fixed[lang + JSON.stringify(o)] ??= new Intl.DateTimeFormat(region(), o)).format(ms);
const dayOf = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const daysAgo = ms => Math.round((dayOf(Date.now()) - dayOf(ms)) / 864e5);
const clock = ms => dated({ hour: "2-digit", minute: "2-digit" }, ms);
const thisYear = ms => new Date(ms).getFullYear() === new Date().getFullYear();
const day = ms => { const n = daysAgo(ms); return n === 0 ? t("today") : n === 1 ? t("yesterday") : dated(thisYear(ms) ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" }, ms); };
const when = ms => { const n = daysAgo(ms); return n === 0 ? t("today.at", { time: clock(ms) }) : n === 1 ? t("yesterday") : dated(thisYear(ms) ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" }, ms); };
const ago = ms => { if (!ms) return t("never"); const m = Math.round((Date.now() - ms) / 6e4); return m < 12 ? t("ago.now") : m < 60 ? t("ago.minutes", { n: m }) : daysAgo(ms) === 0 ? t("today.at", { time: clock(ms) }) : day(ms); };

// ---- what a file is ----
const endingOf = name => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(i + 1).toLowerCase() : ""; };
const KIND = {};
for (const [kind, all] of Object.entries({
  image: "jpg jpeg png webp gif avif bmp svg heic heif", video: "mp4 m4v mov webm mkv", audio: "mp3 m4a aac ogg opus wav flac", pdf: "pdf", word: "docx", sheet: "xlsx",
  csv: "csv tsv", json: "json geojson webmanifest", text: "txt md log jsonl xml html htm css js ts tsx jsx py rs go java c h cpp sh yml yaml toml ini conf sql svg", zip: "zip rar 7z gz tar", oldword: "doc odt rtf", oldsheet: "xls ods", slides: "ppt pptx odp key",
})) for (const e of all.split(" ")) KIND[e] ??= kind;
const kindOf = i => i.dir ? "folder" : KIND[endingOf(i.name)] ?? "file";
const SIGN = { folder: "folder", image: "photos", video: "film", audio: "music", pdf: "text", word: "text", sheet: "sheet", text: "code", csv: "sheet", json: "braces", zip: "zip", oldword: "text", oldsheet: "sheet", slides: "file", file: "file" };
const opens = new Set(["image", "video", "audio", "pdf", "word", "sheet", "text", "csv", "json"]);
const fullName = p => [p.name, p.surname].filter(Boolean).join(" ") || p.username;

// ---- where we are ----
const go = (path, instead) => { history[instead ? "replaceState" : "pushState"]({ n: (history.state?.n ?? 0) + (instead ? 0 : 1) }, "", path); render(); };
const goBack = other => (history.state?.n > 0 ? history.back() : APP ? APP.close() : go(other, true));
addEventListener("popstate", () => render());
document.addEventListener("click", e => {
  const a = e.target.closest?.("a[href^='/']");
  if (!a || a.hasAttribute("download") || a.target || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  go(a.getAttribute("href"));
});
const once = {};
const load = async name => (once[name] ??= import(FILES[name]).catch(e => { delete once[name]; throw new Trouble("offline", t("error.offline"), e); }));
function style(name) { if (!$(`link[href="${FILES[name]}"]`)) document.head.append(h("link", { rel: "stylesheet", href: FILES[name], onload: dress })); }
