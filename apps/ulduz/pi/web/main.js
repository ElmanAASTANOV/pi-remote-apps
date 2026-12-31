// ---- addresses, keys, start ----
const keys = { used: false };
/// How many pages of Ulduz lie behind this one, so that closing goes back to where it was.
const depth = () => history.state?.depth || 0;

function go(to, from) {
  if (location.pathname + location.search === to) return;
  // from one movie to a similar one: closing still leads home, not through all of them
  if (shown && to.startsWith("/movie/")) history.replaceState(history.state, "", to);
  else history.pushState({ depth: depth() + 1 }, "", to);
  render(from);
}
function leave(to) { if (depth() > 0) history.back(); else { history.replaceState({ depth: 0 }, "", to); render(); } }

function render(from) {
  const [, page, id] = location.pathname.split("/");
  const m = byId.get(+id);
  if (page === "watch" && m) { hold(true); play(m); document.title = `${m.title} – Ulduz`; return; }
  stopPlayer();
  // the form of a movie that was just saved must not show behind it
  if (page === "movie" && deskFor && !$("#desk").hidden) hideDesk();
  if (page === "movie" && m) { if (shown !== m) showSheet(m, from); document.title = `${m.title} – Ulduz`; return; }
  hold(false);
  hideSheet();
  if (page === "upload" || (page === "edit" && m)) {
    hideSearch();
    if ($("#desk").hidden || deskFor !== (m?.id || 0)) showDesk(m);
    document.title = `${m ? tr("Edit {title}", { title: m.title }) : tr("Upload")} – Ulduz`;
    return;
  }
  hideDesk();
  if (page === "search") { const fresh = !document.body.classList.contains("finding"); if (fresh) scrollTo(0, 0); showSearch(new URLSearchParams(location.search).get("q") || ""); document.title = `${tr("Search")} – Ulduz`; return; }
  hideSearch();
  document.title = "Ulduz";
  if (["movie", "watch", "edit"].includes(page) && !unreachable) { history.replaceState(history.state, "", "/"); if (movies.length) say(tr("This film is no longer here")); }
}
function hold(on) { if (!shown) document.documentElement.classList.toggle("held", on); }

/// Asks for news, and draws again only if there are any and nobody would be disturbed.
async function refresh() {
  if (!$("#player").hidden) { clearTimeout(waiting); waiting = setTimeout(refresh, 10000); return; }
  if (!(await load())) return;
  drawHome();
  drawMine();
  if (document.body.classList.contains("finding")) showSearch($("#find input").value.trim());
  if (shown) { const m = byId.get(shown.id); if (m) { const at = $("#sheet").scrollTop; showSheet(m, null, true); $("#sheet").scrollTop = at; } }
}

addEventListener("popstate", () => render());
document.addEventListener("click", e => {
  const a = e.target.closest("a[href^='/']");
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const to = a.getAttribute("href");
  if (to === "/") { if (location.pathname !== "/") go("/"); scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" }); return; }
  go(to, a.closest(".peek, .card, .hero"));
});
$("#sheet").addEventListener("click", e => { if (e.target.id === "sheet") leave("/"); });

// arrow keys walk over everything that can be opened, so a remote control works too
const AWAY = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function walk(e) {
  const [x, y] = AWAY[e.key], layer = shown ? $("#sheet") : $("#app"), here = document.activeElement;
  if (here?.matches("textarea") || (here?.matches("input") && x)) return;
  const all = $$("a[href], button:not(.turn), input", layer).filter(el => el.offsetParent && el.getClientRects().length);
  if (!layer.contains(here) || here === document.body) { const first = shown ? $("[data-first]", layer) : $$(".hero .button, .card, .drop", layer).find(el => el.offsetParent); if (first) { e.preventDefault(); first.focus(); } return; }
  const a = here.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, least = Infinity;
  for (const el of all) {
    if (el === here) continue;
    const b = el.getBoundingClientRect(), dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
    const along = x ? dx * x : dy * y, aside = x ? Math.abs(dy) : Math.max(0, Math.max(b.left - a.right, a.left - b.right)) + Math.abs(dx) * .2;
    // sideways stays in its line
    if (along < 6 || (x && aside > Math.max(a.height, b.height) * .6)) continue;
    const d = along + aside * 2;
    if (d < least) { least = d; best = el; }
  }
  if (!best) return;
  e.preventDefault();
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: best.closest(".hero") ? "end" : "center", inline: "nearest", behavior: calm.matches ? "auto" : "smooth" });
}
addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (!keys.used) { keys.used = true; document.documentElement.classList.add("keys"); }
  if (!$("#player").hidden) return;
  // a field with a list uses these keys itself
  if (e.target.matches("[role=combobox]") && (e.key === "ArrowUp" || e.key === "ArrowDown" || (e.key === "Escape" && e.target.getAttribute("aria-expanded") === "true"))) return;
  // the first Escape only leaves the field, so that nothing typed gets lost
  if (e.key === "Escape" && e.target.closest("#desk") && e.target.matches("input, textarea")) e.target.blur();
  else if (AWAY[e.key]) walk(e);
  else if (e.key === "Escape" && (shown || !$("#desk").hidden || document.body.classList.contains("finding"))) leave("/");
  else if (e.key === "/" && !shown && !e.target.matches("input, textarea")) { e.preventDefault(); $("#find button").click(); }
}, true);
addEventListener("pointerdown", () => { keys.used = false; document.documentElement.classList.remove("keys"); }, true);

addEventListener("scroll", () => $("#top").classList.toggle("solid", scrollY > 24), { passive: true });
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - loadedAt > 20000) refresh(); });

// what stands in the page itself
for (const el of $$("#top, #top *")) for (const name of ["aria-label", "placeholder"]) if (el.hasAttribute(name)) el.setAttribute(name, tr(el.getAttribute(name)));
$("#up span").textContent = tr("Upload");

(async () => {
  startSearch();
  startUpload();
  if (!history.state) history.replaceState({ depth: 0 }, "");
  const slow = setTimeout(() => { waiting ||= 1; $("#home").replaceChildren(empty()); }, 700);
  await load();
  clearTimeout(slow);
  drawHome();
  render();
})();
