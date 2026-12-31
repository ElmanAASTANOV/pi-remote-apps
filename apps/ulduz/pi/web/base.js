// ---- small helpers that every other file uses ----
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const mouse = matchMedia("(hover: hover) and (pointer: fine)");

// h("button.big", {onclick}, "Play"): text always goes in as text, so a file name can't bring code with it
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
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

/// Like replaceChildren, but leaves out what is false or missing.
const fillWith = (el, ...children) => el.replaceChildren(...children.flat().filter(c => c != null && c !== false));

/// The star of Ulduz, and the way that something takes round it.
const STAR = '<path d="M16 3.500l3.900 8 8.700 1.200-6.300 6.100 1.500 8.700L16 23.400l-7.800 4.100 1.500-8.700-6.300-6.100 8.700-1.200z"/><ellipse cx="16" cy="17" rx="14.500" ry="5" transform="rotate(-20 16 17)"/>';

const ICONS = {
  play: '<path d="M7 4.3v15.4a1 1 0 0 0 1.5.86l12.9-7.7a1 1 0 0 0 0-1.72L8.5 3.44A1 1 0 0 0 7 4.3z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" stroke="none"/>',
  back10: '<path d="M4.6 8.2A8.6 8.6 0 1 1 3.4 13"/><path d="M4 3.6v4.8h4.8"/><text x="12.2" y="15.6">10</text>',
  on10: '<path d="M19.4 8.2A8.6 8.6 0 1 0 20.6 13"/><path d="M20 3.6v4.8h-4.8"/><text x="11.8" y="15.6">10</text>',
  sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>',
  quiet: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  words: '<rect x="3" y="4.5" width="18" height="13" rx="2"/><path d="M8 21l3.5-3.5M6.5 10h4M13 10h4.5M6.5 13.5h7M16 13.5h1.5"/>',
  speed: '<path d="M4.2 17.5a9 9 0 1 1 15.6 0"/><path d="M12 13.5l4-5"/><circle cx="12" cy="13.5" r="1.3" fill="currentColor"/>',
  small: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11.5" width="6.5" height="5" rx=".8" fill="currentColor" stroke="none"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  unfull: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  back: '<path d="M20 12H4.5M11 5l-7 7 7 7"/>',
  pen: '<path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.5 19z"/><path d="M14.5 6l3.5 3.5"/>',
  down: '<path d="M5.5 9l6.5 6.5L18.5 9"/>',
  trash: '<path d="M4 6.5h16M9 6V4h6v2M6 6.5l1 13.5h10l1-13.5M10 10.5v6M14 10.5v6"/>',
  up: '<path d="M12 15.5V4M7 8.5L12 3.5l5 5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/>',
  find: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  close: '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r=".6" fill="currentColor"/>',
  left: '<path d="M15 4.5L7.5 12l7.5 7.5"/>',
  right: '<path d="M9 4.5l7.5 7.5L9 19.5"/>',
  check: '<path d="M4.5 12.5l5 5 10-11"/>',
  again: '<path d="M5 12a7.5 7.5 0 1 0 2.4-5.5"/><path d="M7.5 2.8v4h4"/>',
};
function icon(name) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}
function mark(cls) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 32 32" aria-hidden="true">${STAR}</svg>`;
  return t.content.firstChild;
}
const iconButton = (name, label, onclick, cls = "") => h(`button.icon${cls}`, { type: "button", "aria-label": label, title: label, onclick }, icon(name));

// ---- things this browser remembers ----
const memory = {
  get(key, other) { try { return JSON.parse(localStorage.getItem("ulduz." + key)) ?? other; } catch { return other; } },
  set(key, value) { try { localStorage.setItem("ulduz." + key, JSON.stringify(value)); } catch { /* private window: works, but forgets */ } },
};
const progress = {
  all: () => memory.get("progress", {}),
  // the size tells a movie from another one that got its number later
  of(m) { const p = this.all()[m.id]; return p && p.size === m.size ? p : null; },
  set(m, t, d) {
    const all = this.all();
    if (t < Math.min(15, d * .1)) return;
    if (d - t < Math.max(10, d * .04)) delete all[m.id]; else all[m.id] = { t: Math.floor(t), d: Math.floor(d), at: Date.now(), size: m.size };
    memory.set("progress", all);
  },
  drop(m) { const all = this.all(); delete all[m.id]; memory.set("progress", all); },
};

// ---- the list of movies ----
let movies = [], byId = new Map(), tag = null, loadedAt = 0, waiting = 0, unreachable = false;

/// True when something changed.
async function load() {
  clearTimeout(waiting);
  waiting = 0;
  loadedAt = Date.now();
  let answer;
  try {
    answer = await fetch("/api/movies", { cache: "no-cache" });
    if (!answer.ok) throw new Error(answer.status);
    if (answer.headers.get("x-busy") === "1") waiting = setTimeout(refresh, 2500);
    const now = answer.headers.get("etag");
    const same = now === tag && !unreachable;
    unreachable = false;
    if (same) return false;
    movies = await answer.json();
    tag = now;
    byId = new Map(movies.map(m => [m.id, m]));
    return true;
  } catch {
    waiting = setTimeout(refresh, 5000);
    const news = !unreachable;
    unreachable = true;
    return news;
  }
}

// ---- words and numbers ----
function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const p = n => String(n).padStart(2, "0"), H = Math.floor(s / 3600), M = Math.floor(s / 60) % 60;
  return H ? `${H}:${p(M)}:${p(s % 60)}` : `${M}:${p(s % 60)}`;
}
function length(s) {
  if (!s) return "";
  const m = Math.max(1, Math.round(s / 60));
  const of = { h: Math.floor(m / 60), m: m % 60 };
  return m < 60 ? tr("{m} min", { m }) : tr(of.m ? "{h} h {m} min" : "{h} h", of);
}
// by width, because wide films are cut in height
const quality = m => !m.width ? "" : m.width >= 3000 ? "4K" : m.width >= 1800 ? "Full HD" : m.width >= 1200 ? "HD" : "SD";
const weight = b => b >= 1e9 ? `${decimal(b / 1e9)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
// a browser that lacks the names in Azerbaijani would give them in a language of its own, so the usual ones stand here
const AZ = { az: "Azərbaycan dili", en: "İngilis dili", de: "Alman dili", tr: "Türk dili", ru: "Rus dili", uk: "Ukrayna dili", fr: "Fransız dili", es: "İspan dili", it: "İtalyan dili", pt: "Portuqal dili", pl: "Polyak dili", nl: "Niderland dili", ka: "Gürcü dili", fa: "Fars dili", ar: "Ərəb dili", hi: "Hind dili", ja: "Yapon dili", ko: "Koreya dili", zh: "Çin dili", sv: "İsveç dili", da: "Danimarka dili", no: "Norveç dili", fi: "Fin dili", el: "Yunan dili", he: "İvrit dili" };
const names = (() => { try { return new Intl.DisplayNames([LANGUAGE === "de" ? "de" : "en"], { type: "language" }); } catch { return null; } })();
function language(code) {
  if (!code || code === "und") return tr("Unknown language");
  if (LANGUAGE === "az" && AZ[code.split("-")[0]]) return AZ[code.split("-")[0]];
  try { const n = names.of(code); return n === code ? code.toUpperCase() : n[0].toUpperCase() + n.slice(1); } catch { return code[0].toUpperCase() + code.slice(1); }
}
const facts = m => h("p.facts", {}, m.year && h("span", {}, String(m.year)), m.seconds && h("span", {}, length(m.seconds)), quality(m) && h("span.badge", {}, quality(m)));

let quietAt = 0;
function say(text) { const s = $("#say"); s.textContent = text; s.classList.add("on"); clearTimeout(quietAt); quietAt = setTimeout(() => s.classList.remove("on"), 3500); }

// ---- can this browser play it? null: yes or maybe, otherwise the reason why not ----
const probe = document.createElement("video");
const CODECS = { hvc1: "H.265", hev1: "H.265", av01: "AV1", "ac-3": "Dolby Digital", "ec-3": "Dolby Digital Plus", dtsc: "DTS", dtsh: "DTS", dtsl: "DTS", mp4v: "MPEG-4 Part 2", avc1: "H.264", avc3: "H.264", vp09: "VP9", "ap4h": "ProRes", apcn: "ProRes", alac: "Apple Lossless" };
function trouble(m) {
  if (!m.codecs || m.kind !== "video/mp4") return null;
  const list = m.codecs.split(",");
  const bad = list.find(c => !probe.canPlayType(`video/mp4; codecs="${c}"`));
  if (!bad) return null;
  const name = CODECS[bad.split(".")[0]] || bad;
  return bad === list[0] ? tr("This browser can’t show the picture of this film ({codec}).", { codec: name }) : tr("This browser can’t play the sound of this film ({codec}).", { codec: name });
}
