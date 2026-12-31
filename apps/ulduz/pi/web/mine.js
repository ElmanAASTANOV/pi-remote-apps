// ---- all movies as a list, to edit and delete them ----
let asking = 0, wanted = "", placeInList = 0;

/// Deletes after a second press. `done` says what happens then.
async function remove(m, button, done) {
  button.disabled = true;
  try { const r = await ask("DELETE", `/api/movies/${m.id}`); if (r.free != null) who.free = r.free; }
  catch (e) {
    if (e.status === 401) { who.in = false; memory.set("in", false); drawGate(tr("Your login has ended.")); return; }
    if (e.status !== 404) { button.disabled = false; say(e.message); return; }
  }
  progress.drop(m);
  jobs = jobs.filter(j => { if (j.movie === m.id) j.el.remove(); return j.movie !== m.id; });
  asking = 0;
  await load();
  drawHome();
  say(tr("“{title}” is deleted", { title: m.title }));
  done();
}
/// The question that takes the place of the buttons.
const sure = (m, no, done) => h("div.sure", { role: "group" }, h("span", {}, tr("Delete it for good? This frees {size}.", { size: weight(m.size) })),
  h("button.button.danger", { type: "button", onclick: e => remove(m, e.currentTarget, done) }, tr("Delete")), h("button.button.bare", { type: "button", onclick: no }, tr("Keep it")));

function line(m) {
  const ask = asking === m.id, name = h("a.entry-name", { href: `/movie/${m.id}` }, h("b", {}, m.title),
    h("span.soft", {}, [m.year, m.series, weight(m.size).replace(" ", "\u00a0")].filter(Boolean).join(" · ")));
  const again = to => { asking = to; drawMine(); $(`.entry[data-id="${m.id}"] ${to ? ".sure .bare" : ".trash"}`)?.focus({ preventScroll: true }); };
  return h("li.entry", { "data-id": m.id }, h("a.small", { href: `/movie/${m.id}`, tabindex: -1, "aria-hidden": "true" }, art(m, "120px")), name,
    ask ? sure(m, () => again(0), drawMine) : h("div.entry-tools", {},
      h("a.button.glass", { href: `/edit/${m.id}`, "aria-label": tr("Edit {title}", { title: m.title }) }, icon("pen"), h("span", {}, tr("Edit"))),
      h("button.button.glass.trash", { type: "button", "aria-label": tr("Delete {title}", { title: m.title }), onclick: () => again(m.id) }, icon("trash"), h("span", {}, tr("Delete")))));
}

function drawMine() {
  const box = $("#desk .mine");
  if (!box) return;
  const free = $("#desk .free");
  if (free && who.free != null) free.textContent = tr("{size} free", { size: weight(who.free) });
  box.hidden = !movies.length;
  $("h2", box).textContent = tr("Your films ({n})", { n: movies.length });
  const list = wanted ? search(wanted) : movies;
  $("ul", box).replaceChildren(...list.map(line), ...(list.length ? [] : [h("li.soft", {}, tr("Nothing found for “{q}”", { q: wanted }))]));
}
function mine() {
  const find = h("input.field", { type: "search", placeholder: tr("Find a film"), "aria-label": tr("Find a film in the list"), value: wanted, autocomplete: "off", oninput: () => { wanted = find.value.trim(); drawMine(); } });
  return h("section.mine", {}, h("div.over-list", {}, h("h2", {}), movies.length > 8 && find), h("ul", {}));
}
