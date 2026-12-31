// ---- search, new results with every letter ----
const fold = s => s.toLowerCase().replace(/[ıəßøæœłđ]/g, c => ({ ı: "i", ə: "e", ß: "ss", ø: "o", æ: "ae", œ: "oe", ł: "l", đ: "d" })[c]).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function search(q) {
  const words = fold(q).split(" ").filter(Boolean);
  if (!words.length) return [];
  const rank = m => {
    const title = fold(m.title), rest = fold([m.year, ...m.genres, ...m.genres.map(genre), ...(m.directors || []), m.series].filter(Boolean).join(" ")), story = fold(m.story || "");
    let sum = title.startsWith(words.join(" ")) ? 50 : 0;
    for (const w of words) {
      const s = (" " + title).includes(" " + w) ? 20 : (" " + rest).includes(" " + w) ? 12 : w.length > 1 && title.includes(w) ? 8 : w.length > 3 && (" " + story).includes(" " + w) ? 2 : 0;
      if (!s) return 0;
      sum += s;
    }
    return sum;
  };
  return movies.map(m => [rank(m), m]).filter(([r]) => r).sort((a, b) => b[0] - a[0] || a[1].title.localeCompare(b[1].title)).map(([, m]) => m);
}

function drawResults(q) {
  const found = search(q), box = $("#results");
  peek.close();
  const old = $$(".card", box).map(c => +c.dataset.id);
  // the same movies again: leave them alone, so nothing flickers while typing
  if (box.dataset.q && old.length && old.join() === found.map(m => m.id).join()) { box.dataset.q = q; $("h1", box).textContent = headline(q, found); return; }
  box.dataset.q = q;
  box.replaceChildren(h("h1", {}, headline(q, found)), found.length ? h("div.grid", {}, found.map(m => card(m))) : h("p.none", {}, tr("Try fewer letters, a director, a genre such as “comedy”, or a year.")));
}
const headline = (q, found) => found.length ? tr("{n} film for “{q}” // {n} films for “{q}”", { n: found.length, q }) : tr("Nothing found for “{q}”", { q });

function showSearch(q) {
  $("#home").hidden = true;
  $("#results").hidden = false;
  document.body.classList.add("finding");
  const input = $("#find input");
  if (input.value !== q && document.activeElement !== input) input.value = q;
  if (q) drawResults(q); else { $("#results").dataset.q = ""; $("#results").replaceChildren(h("h1.dim", {}, tr("What do you want to watch?")), h("div.grid", {}, movies.slice(0, 12).map(m => card(m)))); }
}
function hideSearch() {
  if (!document.body.classList.contains("finding")) return;
  document.body.classList.remove("finding");
  $("#home").hidden = false;
  $("#results").hidden = true;
  $("#find input").value = "";
}

function startSearch() {
  const form = $("#find"), input = $("input", form), button = $("button", form);
  button.append(icon("find"));
  button.onclick = () => { if (!document.body.classList.contains("finding")) go("/search"); input.focus(); };
  form.onsubmit = e => { e.preventDefault(); input.blur(); };
  input.oninput = () => {
    const q = input.value.trim();
    history.replaceState(history.state, "", q ? `/search?q=${encodeURIComponent(q)}` : "/search");
    scrollTo(0, 0);
    showSearch(q);
  };
  input.onkeydown = e => { if (e.key === "Escape") { e.stopPropagation(); input.blur(); leave("/"); } };
}
