// ---- the home page ----
const NEWEST = 20;

/// The large movie on top: another one each day, and one with a picture that can fill the screen.
let starred = 0;
function star() {
  // it stays the same while this page is open, also when somebody starts to watch it
  if (byId.has(starred)) return byId.get(starred);
  const wide = movies.filter(m => m.wide), good = wide.length ? wide : movies.filter(m => m.cover && m.cover.w > m.cover.h * 1.2 && m.cover.w >= 800);
  const from = good.length ? good : movies, fresh = from.filter(m => !progress.of(m)), pick = fresh.length ? fresh : from;
  const m = pick[Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5) % pick.length];
  starred = m.id;
  return m;
}

function hero(m) {
  const p = progress.of(m);
  return h("section.hero", { "data-id": m.id },
    h("div.scene", {}, art(m, "100vw", "wide", true)),
    h("div.words", {},
      h("h1", { class: m.title.length > 22 ? "long" : null }, m.title),
      facts(m),
      m.story && h("p.story", {}, m.story),
      h("div.acts", {},
        h("a.button.white", { href: `/watch/${m.id}` }, icon("play"), p ? tr("Resume") : tr("Play")),
        h("a.button.glass", { href: `/movie/${m.id}`, "data-id": m.id }, icon("info"), tr("More info")))));
}

function genreRows() {
  const found = new Map();
  for (const m of movies) for (const g of m.genres) { const k = g.toLowerCase(); if (!found.has(k)) found.set(k, { name: g, list: [] }); found.get(k).list.push(m); }
  return [...found.values()].filter(g => g.list.length > 1).sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name));
}

function drawHome() {
  peek.close();
  const home = $("#home");
  const where = new Map($$(".row", home).map(r => [r.dataset.row, $(".track", r).scrollLeft]));
  if (!movies.length) { home.replaceChildren(empty()); return; }
  const now = progress.all();
  const going = movies.filter(m => progress.of(m)).sort((a, b) => now[b.id].at - now[a.id].at);
  home.replaceChildren(...[
    hero(star()),
    h("div.rows", {},
      going.length > 0 && row(tr("Continue watching"), going, { resume: true }),
      row(tr("Recently added"), movies.slice(0, NEWEST)),
      allSeries().map(s => row(s.name, s.list)),
      genreRows().map(g => row(genre(g.name), g.list)),
      // whoever has many movies can find each of them here
      movies.length > NEWEST && h("section.every", {}, h("h2", {}, tr("All films")), h("div.grid", {}, [...movies].sort((a, b) => a.title.localeCompare(b.title)).map(m => card(m))))),
  ]);
  for (const r of $$(".row", home)) { const x = where.get(r.dataset.row); if (x) $(".track", r).scrollLeft = x; }
}

function empty() {
  if (unreachable) return h("section.empty", {}, mark("spin"), h("h1", {}, tr("Ulduz doesn’t answer")), h("p", {}, tr("Check that the device with your films is on and that you are on the same Wi-Fi. This page tries again by itself.")));
  if (waiting) return h("section.empty", {}, mark("spin"), h("h1", {}, tr("Looking for your films")), h("p", {}, tr("They appear here as Ulduz finds them.")));
  return h("section.empty", {}, mark("wheel"), h("h1", {}, tr("No films yet")), h("p", {}, tr("Upload one here, or copy it into the folder that you chose in Pi Remote. MP4 files with H.264 video and AAC sound play in every browser.")),
    h("a.button.white", { href: "/upload" }, icon("up"), tr("Upload a film")));
}
