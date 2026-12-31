// ---- pictures and cards ----
const pic = (m, role, w) => `/picture/${m.id}/${role}/${w}?v=${m[role].v}`;

// colours for movies without a cover: paper, ink
const PAIRS = [["#1d3b4f", "#f2d5a0"], ["#5a1f2b", "#f6c7b0"], ["#20443a", "#e9e3b4"], ["#3b2a5c", "#f3c0d4"], ["#6b3a16", "#fbe3b5"], ["#243056", "#b9dcf5"], ["#4d1c47", "#ffd0a6"], ["#2f3a1c", "#f0e2c4"]];
const pair = m => PAIRS[[...m.title].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % PAIRS.length];

/// The picture of a movie, in the shape of a cinema screen. role "wide" is for large places.
function art(m, sizes, role = "cover", eager = false) {
  const have = m[role] ? role : m.cover ? "cover" : m.wide ? "wide" : null;
  if (!have) {
    const [paper, ink] = pair(m), longest = Math.max(...m.title.split(/\s+/).map(w => w.length));
    // long words need smaller letters, long titles too
    const size = clamp(Math.min(118 / longest, 46 / Math.sqrt(m.title.length)), 5, 17);
    return h("div.art.made", { style: { "--paper": paper, "--ink": ink, "--size": size } }, mark("wheel"), h("b", {}, m.title), m.year && h("small", {}, String(m.year)));
  }
  const p = m[have], [a, b] = have === "cover" ? [360, 720] : [900, 1800];
  const img = (cls, s) => {
    const i = h("img" + cls, { alt: "", decoding: "async", loading: eager ? "eager" : "lazy", sizes: s, srcset: `${pic(m, have, a)} ${Math.min(a, p.w)}w, ${pic(m, have, b)} ${Math.min(b, p.w)}w`, draggable: "false" });
    if (eager) i.fetchPriority = "high";
    i.onload = () => i.classList.add("on");
    i.src = pic(m, have, a);
    return i;
  };
  const tall = p.h > p.w * 1.1;
  return h(tall ? "div.art.tall" : "div.art", { style: { "--tone": "#" + p.tone } }, tall && img(".haze", "10vw"), img("", tall ? "20vw" : sizes));
}

const SIZES = "(min-width:1700px) 16vw, (min-width:1200px) 19vw, (min-width:900px) 24vw, (min-width:600px) 31vw, 45vw";

function card(m, { resume = false, part = 0 } = {}) {
  const p = progress.of(m), named = !m.cover && !m.wide;
  const label = [part && tr("Part {n}", { n: part }), m.title, m.year, resume && p && tr("{time} left", { time: length(p.d - p.t) })].filter(Boolean).join(", ");
  const el = h("a.card", { href: resume ? `/watch/${m.id}` : `/movie/${m.id}`, "data-id": m.id, "aria-label": label, draggable: "false" },
    art(m, SIZES),
    !named && h("span.name", {}, m.title),
    part > 0 && h("span.part", { "aria-hidden": "true" }, String(part)),
    resume && h("span.go", {}, icon("play")),
    p && h("span.bar", {}, h("i", { style: { width: `${(p.t / p.d) * 100}%` } })));
  el.addEventListener("pointerenter", e => { if (e.pointerType === "mouse" && mouse.matches) peek.soon(el, m); });
  el.addEventListener("pointerleave", () => peek.cancel());
  return el;
}

function row(title, list, options = {}) {
  const track = h("div.track", {}, list.map(m => card(m, options)));
  const page = way => track.scrollBy({ left: way * track.clientWidth * .86, behavior: calm.matches ? "auto" : "smooth" });
  const left = h("button.turn.left", { type: "button", tabindex: -1, "aria-hidden": "true", onclick: () => page(-1) }, icon("left"));
  const right = h("button.turn.right", { type: "button", tabindex: -1, "aria-hidden": "true", onclick: () => page(1) }, icon("right"));
  const ends = () => { left.disabled = track.scrollLeft < 8; right.disabled = track.scrollLeft + track.clientWidth > track.scrollWidth - 8; };
  track.addEventListener("scroll", () => { peek.close(); ends(); }, { passive: true });
  new ResizeObserver(ends).observe(track);
  return h("section.row", { "data-row": title }, h("h2", {}, title), h("div.reach", {}, left, track, right));
}

// ---- the card that grows when the mouse rests on it ----
const peek = {
  timer: 0, el: null, from: null,
  soon(from, m) {
    clearTimeout(this.timer);
    if (this.from === from) return;
    this.timer = setTimeout(() => this.open(from, m), 420);
  },
  cancel() { clearTimeout(this.timer); },
  open(from, m) {
    this.close();
    const r = from.getBoundingClientRect();
    if (!from.isConnected || !r.width) return;
    const w = Math.max(r.width * 1.28, 290), left = clamp(r.left + r.width / 2 - w / 2, 12, innerWidth - w - 12);
    const p = progress.of(m);
    const el = h("div.peek", { style: { width: `${w}px`, left: `${left + scrollX}px` } },
      h("a", { href: `/movie/${m.id}`, "data-id": m.id, tabindex: -1, "aria-hidden": "true" }, art(m, `${Math.round(w)}px`), (m.cover || m.wide) && h("span.name", {}, m.title), p && h("span.bar", {}, h("i", { style: { width: `${(p.t / p.d) * 100}%` } }))),
      h("div.about", {},
        h("div.acts", {},
          h("a.round.white", { href: `/watch/${m.id}`, "aria-label": p ? tr("Resume") : tr("Play"), title: p ? tr("Resume") : tr("Play") }, icon("play")),
          h("a.round", { href: `/movie/${m.id}`, "data-id": m.id, "aria-label": tr("More info"), title: tr("More info") }, icon("info")),
          p && h("span.left", {}, tr("{time} left", { time: length(p.d - p.t) }))),
        facts(m),
        m.genres.length > 0 && h("p.genres", {}, m.genres.slice(0, 3).map(genre).join(" · "))));
    el.addEventListener("pointerleave", () => this.close());
    document.body.append(el);
    // it grows out of the card, around the middle of the picture
    const pictureHeight = w * 9 / 16, top = clamp(r.top + r.height / 2 - pictureHeight / 2, 8, Math.max(8, innerHeight - el.offsetHeight - 8));
    el.style.top = `${top + scrollY}px`;
    el.style.transformOrigin = `${r.left + r.width / 2 - left}px ${r.top + r.height / 2 - top}px`;
    el.style.setProperty("--from", r.width / w);
    this.el = el;
    this.from = from;
    requestAnimationFrame(() => el.classList.add("on"));
  },
  close() {
    clearTimeout(this.timer);
    const el = this.el;
    this.el = this.from = null;
    if (!el) return;
    el.classList.remove("on");
    setTimeout(() => el.remove(), calm.matches ? 0 : 180);
  },
};
addEventListener("scroll", () => peek.close(), { passive: true });
