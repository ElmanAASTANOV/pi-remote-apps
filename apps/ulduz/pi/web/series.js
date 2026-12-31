// ---- movies that belong together ----
const sameName = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();

/// The parts of a series in their order: by year, and a part that has a number takes that place.
function parts(name) {
  if (!name?.trim()) return [];
  const all = movies.filter(m => sameName(m.series, name)), by = (a, b) => (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title, undefined, { numeric: true });
  const line = all.filter(m => !m.part).sort(by);
  for (const m of all.filter(m => m.part).sort((a, b) => a.part - b.part || by(a, b))) line.splice(m.part - 1, 0, m);
  let n = 0;
  return line.map(m => ({ m, n: n = m.part || n + 1 }));
}
function nextPart(m) {
  const line = parts(m.series);
  return line[line.findIndex(p => p.m.id === m.id) + 1]?.m;
}
/// Every series with at least two movies, the largest first.
function allSeries() {
  const found = new Map();
  for (const m of movies) if (m.series && !found.has(m.series.trim().toLowerCase())) found.set(m.series.trim().toLowerCase(), { name: m.series, list: parts(m.series).map(p => p.m) });
  return [...found.values()].filter(s => s.list.length > 1).sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name));
}
