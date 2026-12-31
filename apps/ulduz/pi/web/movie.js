// ---- the page of one movie, open over the home page ----
let shown = null;

function similar(m, most = 6) {
  const mine = new Set(m.genres.map(g => g.toLowerCase()));
  const near = o => o.genres.filter(g => mine.has(g.toLowerCase())).length * 10 - Math.min(9, Math.abs((o.year || 0) - (m.year || 0)) / 8) - (progress.of(o) ? 1 : 0);
  return movies.filter(o => o.id !== m.id && !(m.series && sameName(o.series, m.series)) && o.genres.some(g => mine.has(g.toLowerCase()))).sort((a, b) => near(b) - near(a)).slice(0, most);
}

function drawSheet(m) {
  const p = progress.of(m), no = trouble(m), more = similar(m), line = parts(m.series), directors = m.directors || [];
  const fact = (name, value) => value && h("div", {}, h("dt", {}, name), h("dd", {}, ...[value].flat()));
  const sound = [...new Set(m.sound.filter(l => l !== "und"))].map(language).join(", ");
  const words = [...new Set(m.subtitles.map(s => language(s.lang)))].join(", ");
  const kind = m.codecs ? m.codecs.split(",").map(c => CODECS[c.split(".")[0]] || (c.startsWith("mp4a") ? "AAC" : c)).join(" + ") : m.kind.split("/")[1].replace("x-", "").toUpperCase();
  return h("div.panel", { role: "dialog", "aria-modal": "true", "aria-label": m.title },
    iconButton("close", tr("Close"), () => leave("/"), ".shut"),
    h("div.scene", {}, art(m, "(min-width:960px) 920px, 100vw", "wide", true)),
    h("div.inner", {},
      h("h1", { class: m.title.length > 22 ? "long" : null }, m.title),
      p && h("div.far", {}, h("span.bar", {}, h("i", { style: { width: `${(p.t / p.d) * 100}%` } })), h("span", {}, tr("{time} left", { time: length(p.d - p.t) }))),
      h("div.acts", {},
        h("a.button.white", { href: `/watch/${m.id}`, "data-first": true }, icon("play"), p ? tr("Resume") : tr("Play")),
        p && h("button.button.glass", { type: "button", onclick: () => { progress.drop(m); go(`/watch/${m.id}`); } }, icon("again"), tr("From the start")),
        p && h("button.button.bare", { type: "button", onclick: () => { progress.drop(m); drawHome(); showSheet(m, null, true); say(tr("Removed from Continue watching")); } }, tr("Forget my place")),
        memory.get("in", false) && h("a.button.glass", { href: `/edit/${m.id}` }, icon("pen"), tr("Edit"))),
      no && h("p.warning", {}, icon("info"), h("span", {}, tr("{trouble} Another browser may play it. To play it everywhere, convert it to MP4 with H.264 and AAC.", { trouble: no }))),
      h("div.split", {},
        h("div", {}, facts(m), h("p.story", {}, m.story || tr("There is no story for this film yet."))),
        h("dl", {}, directors.length > 0 && fact(directors.length > 1 ? tr("Directors") : tr("Director"), directors.flatMap((d, i) => [i > 0 && ", ", h("a", { href: `/search?q=${encodeURIComponent(d)}` }, d)])), line.length === 1 && fact(tr("Series"), m.series), fact(tr("Genres"), m.genres.map(genre).join(", ")), fact(tr("Sound"), sound), fact(tr("Subtitles"), words), fact(tr("File"), `${weight(m.size)}, ${kind}`))),
      line.length > 1 && h("section.alike.series", {}, h("h2", {}, m.series), h("div.grid", {}, line.map(p => { const c = card(p.m, { part: p.n }); if (p.m.id === m.id) c.setAttribute("aria-current", "true"); return c; }))),
      more.length > 0 && h("section.alike", {}, h("h2", {}, tr("Similar films")), h("div.grid", {}, more.map(o => card(o))))));
}

/// The cover grows into the page where the browser can do that. `from` is the card it comes from.
function morph(change, before, after) {
  if (!document.startViewTransition || calm.matches || document.hidden) { change(); return; }
  if (before) before.style.viewTransitionName = "cover";
  const t = document.startViewTransition(() => {
    if (before) before.style.viewTransitionName = "";
    change();
    const el = after();
    if (el) { el.style.viewTransitionName = "cover"; t.finished.finally(() => (el.style.viewTransitionName = "")); }
  });
  t.ready.catch(() => {});
}

function showSheet(m, from, still = false) {
  const sheet = $("#sheet"), was = shown;
  const change = () => {
    shown = m;
    sheet.replaceChildren(drawSheet(m));
    sheet.hidden = false;
    sheet.scrollTop = 0;
    document.documentElement.classList.add("held");
    $("#app").inert = true;
    peek.close();
  };
  if (still) change(); else morph(change, from && $(".art", from), () => from || !was ? $(".scene .art", sheet) : null);
  if (keys.used) setTimeout(() => $("[data-first]", sheet)?.focus({ preventScroll: true }), 60);
}

function hideSheet() {
  const sheet = $("#sheet");
  if (!shown) return;
  const id = shown.id;
  const home = [...$$(`#home .card[data-id="${id}"]`), ...$$(`#results .card[data-id="${id}"]`)].find(c => { const r = c.getBoundingClientRect(); return r.width && r.top > -40 && r.bottom < innerHeight + 40 && r.left > -20 && r.right < innerWidth + 20; });
  const change = () => {
    shown = null;
    sheet.hidden = true;
    sheet.replaceChildren();
    document.documentElement.classList.remove("held");
    $("#app").inert = false;
    if (keys.used) home?.focus({ preventScroll: true });
  };
  morph(change, home && $(".scene .art", sheet), () => home && $(".art", home));
}
