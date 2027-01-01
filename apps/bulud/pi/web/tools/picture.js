// Pictures: crop, size, turn, light, drawing, and saving in another format.
const SHAPES = { free: 0, "1:1": 1, "4:3": 4 / 3, "3:2": 3 / 2, "16:9": 16 / 9 }, PENS = ["#ffffff", "#111111", "#c2362f", "#e0a526", "#1c7a55", "#1d4f9e"];
const FORMATS = { jpg: ["JPG", "image/jpeg"], png: ["PNG", "image/png"], webp: ["WebP", "image/webp"] };
export async function open(kit, item, box, o) {
  const { h, t, fill, icon, round, button, clamp } = kit;
  const from = await createImageBitmap(new Blob([await o.bytes()]));
  const ending = item.name.slice(item.name.lastIndexOf(".") + 1).toLowerCase(), own = ending === "jpeg" ? "jpg" : FORMATS[ending] ? ending : "jpg";
  // every step keeps what it takes to draw the picture again, so going back is exact
  let s = { turn: 0, flip: false, crop: null, bright: 0, contrast: 0, warm: 0, color: 0, lines: [] }, past = [], future = [];
  let tool = "crop", shape = "free", pen = { color: PENS[2], size: 6 }, width = null, format = own, quality = 88, frame = null;
  const stage = h("canvas"), cut = h("div.cut", { hidden: true }, ["nw", "ne", "sw", "se", "n", "s", "w", "e"].map(d => h(`i.${d}`, { "data-d": d }))), place = h("div.easel", null, h("div.canvas", null, stage, cut)), side = h("aside.picture-side");

  const turned = (x = s) => x.turn % 180 ? [from.height, from.width] : [from.width, from.height];
  const area = (x = s) => x.crop ?? { x: 0, y: 0, w: turned(x)[0], h: turned(x)[1] };
  /// Draws the whole picture, turned and with the lines on it. `by` makes it smaller.
  function draw(c, by, r) {
    const [w, tall] = turned();
    c.width = Math.max(1, Math.round(r.w * by)); c.height = Math.max(1, Math.round(r.h * by));
    const x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high";
    x.scale(c.width / r.w, c.height / r.h); x.translate(-r.x, -r.y);
    x.save(); x.translate(w / 2, tall / 2); if (s.flip) x.scale(-1, 1); x.rotate(s.turn * Math.PI / 180); x.drawImage(from, -from.width / 2, -from.height / 2); x.restore();
    if (s.bright || s.contrast || s.warm || s.color) light(x, c);
    x.lineCap = x.lineJoin = "round";
    for (const l of s.lines) { x.strokeStyle = l.color; x.lineWidth = l.size; x.beginPath(); l.at.forEach(([a, b], n) => n ? x.lineTo(a, b) : x.moveTo(a, b)); if (l.at.length === 1) x.lineTo(l.at[0][0] + 0.1, l.at[0][1]); x.stroke(); }
  }
  function light(x, c) {
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data, k = 1 + s.contrast / 100, add = s.bright * 1.1, col = 1 + s.color / 100, warm = s.warm * 0.45;
    const table = new Uint8ClampedArray(256).map((_, n) => (n - 128) * k + 128 + add);
    for (let i = 0; i < p.length; i += 4) { const r = table[p[i]], g = table[p[i + 1]], b = table[p[i + 2]], y = 0.299 * r + 0.587 * g + 0.114 * b; p[i] = y + (r - y) * col + warm; p[i + 1] = y + (g - y) * col; p[i + 2] = y + (b - y) * col - warm; }
    x.putImageData(d, 0, 0);
  }
  let scale = 1, shown;
  function paint() {
    const r = shown = tool === "crop" ? { x: 0, y: 0, w: turned()[0], h: turned()[1] } : area(), b = place.getBoundingClientRect(), gap = innerWidth < 760 ? 24 : 72;
    scale = Math.min((b.width - gap) / r.w, (b.height - gap) / r.h, 1);
    const dots = Math.min(devicePixelRatio || 1, 2);
    draw(stage, scale * dots, r);
    stage.style.width = r.w * scale + "px"; stage.style.height = r.h * scale + "px";
    cut.hidden = tool !== "crop";
    if (tool === "crop") {
      const f = frame ?? area(), x = stage.getContext("2d");
      x.fillStyle = "#0a0d1499"; x.beginPath(); x.rect(0, 0, r.w, r.h); x.rect(f.x, f.y, f.w, f.h); x.fill("evenodd"); frame ??= { ...area() }; for (const [k, v] of [["left", frame.x], ["top", frame.y], ["width", frame.w], ["height", frame.h]]) cut.style[k] = v * scale + "px"; }
    stage.style.cursor = tool === "draw" ? "crosshair" : "";
  }
  const step = run => { past.push(structuredClone(s)); future = []; run(); panel(); paint(); o.changed(); };
  /// The frame counts once somebody goes on to something else.
  function take() { if (!frame) return; const f = frame, a = area(); frame = null; if (Math.abs(f.x - a.x) + Math.abs(f.y - a.y) + Math.abs(f.w - a.w) + Math.abs(f.h - a.h) > 1) { past.push(structuredClone(s)); future = []; s.crop = { x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h) }; width = null; o.changed(); } }
  const rotate = by => step(() => {
    const [w, tall] = turned(), go = ([x, y]) => by > 0 ? [tall - y, x] : [y, w - x], a = s.crop;
    if (s.flip) s.turn = (s.turn - by + 360) % 360; else s.turn = (s.turn + by + 360) % 360;
    if (a) { const [x1, y1] = go([a.x, a.y]), [x2, y2] = go([a.x + a.w, a.y + a.h]); s.crop = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: a.h, h: a.w }; }
    for (const l of s.lines) l.at = l.at.map(go);
    frame = null; width = null;
  });
  const flip = () => step(() => { const [w] = turned(); s.flip = !s.flip; if (s.crop) s.crop.x = w - s.crop.x - s.crop.w; for (const l of s.lines) l.at = l.at.map(([x, y]) => [w - x, y]); frame = null; });
  function setShape(name) {
    shape = name;
    const by = SHAPES[name], [w, tall] = turned();
    if (by) { const r = frame.w >= frame.h ? by : 1 / by; let fw = frame.w, fh = fw / r; if (fh > frame.h) { fh = frame.h; fw = fh * r; } frame = { x: clamp(frame.x + (frame.w - fw) / 2, 0, w - fw), y: clamp(frame.y + (frame.h - fh) / 2, 0, tall - fh), w: fw, h: fh }; }
    panel(); paint(); o.changed();
  }
  cut.onpointerdown = e => {
    e.preventDefault(); cut.setPointerCapture(e.pointerId);
    const d = e.target.dataset.d ?? "", was = { ...frame }, [w, tall] = turned(), x0 = e.clientX, y0 = e.clientY, by = SHAPES[shape] ? was.w / was.h : 0, least = Math.min(24, w, tall);
    cut.onpointermove = m => {
      const dx = (m.clientX - x0) / scale, dy = (m.clientY - y0) / scale;
      if (!d) frame = { ...was, x: clamp(was.x + dx, 0, w - was.w), y: clamp(was.y + dy, 0, tall - was.h) };
      else {
        let l = was.x, u = was.y, r = was.x + was.w, b = was.y + was.h;
        if (d.includes("w")) l = clamp(l + dx, 0, r - least); if (d.includes("e")) r = clamp(r + dx, l + least, w); if (d.includes("n")) u = clamp(u + dy, 0, b - least); if (d.includes("s")) b = clamp(b + dy, u + least, tall);
        if (by) { let fw = r - l, fh = b - u; if (d.length === 1 ? "ns".includes(d) : fw / fh > by) fw = fh * by; else fh = fw / by; if (fw > w) { fw = w; fh = fw / by; } if (fh > tall) { fh = tall; fw = fh * by; } if (d.includes("w")) l = r - fw; else r = l + fw; if (d.includes("n")) u = b - fh; else b = u + fh; if (l < 0) { r -= l; l = 0; } if (u < 0) { b -= u; u = 0; } if (r > w) { l -= r - w; r = w; } if (b > tall) { u -= b - tall; b = tall; } }
        frame = { x: l, y: u, w: r - l, h: b - u };
      }
      paint(); numbers();
    };
    cut.onpointerup = cut.onpointercancel = () => { cut.onpointermove = null; o.changed(); };
  };
  stage.onpointerdown = e => {
    if (tool !== "draw") return;
    e.preventDefault(); stage.setPointerCapture(e.pointerId);
    const at = m => { const b = stage.getBoundingClientRect(); return [shown.x + (m.clientX - b.left) / scale, shown.y + (m.clientY - b.top) / scale]; };
    const line = { color: pen.color, size: pen.size * Math.max(...turned()) / 1000, at: [at(e)] };
    past.push(structuredClone(s)); future = []; s.lines.push(line);
    stage.onpointermove = m => { for (const c of m.getCoalescedEvents?.() ?? [m]) line.at.push(at(c)); const x = stage.getContext("2d"), n = line.at.length; x.strokeStyle = line.color; x.lineWidth = line.size; x.beginPath(); x.moveTo(...line.at[Math.max(0, n - 3)]); for (const p of line.at.slice(-2)) x.lineTo(...p); x.stroke(); };
    stage.onpointerup = stage.onpointercancel = () => { stage.onpointermove = null; paint(); panel(); o.changed(); };
  };

  const numbers = () => { const a = frame ?? area(), i = kit.$(".says", side); if (i) i.textContent = `${Math.round(a.w)} × ${Math.round(a.h)}`; };
  const slide = (name, key) => h("label.slide", null, h("span.row", null, h("span.grow", null, t(name)), h("output", null, String(s[key]))), h("input", { type: "range", min: -100, max: 100, value: s[key], onpointerdown() { past.push(structuredClone(s)); future = []; }, oninput(e) { s[key] = +e.target.value; e.target.previousSibling.lastChild.textContent = s[key]; cancelAnimationFrame(slide.f); slide.f = requestAnimationFrame(paint); o.changed(); } }));
  const chip = (label, on, run) => h("button.chip", { type: "button", "aria-pressed": String(on), onclick: run }, label);
  function panel() {
    const a = area(), tab = (name, sign) => h("button", { type: "button", "aria-pressed": String(tool === name), onclick() { if (tool === "crop") take(); tool = name; panel(); paint(); } }, icon(sign, 21), h("span", null, t("picture." + name)));
    const w = width ?? a.w, both = { crop: () => [h("div.chips", null, Object.keys(SHAPES).map(n => chip(n === "free" ? t("picture.free") : n, shape === n, () => setShape(n)))), h("p.dim.says", null, `${Math.round((frame ?? a).w)} × ${Math.round((frame ?? a).h)}`), h("div.row", null, round("rotateleft", t("picture.left"), () => rotate(-90)), round("rotate", t("picture.right"), () => rotate(90)), round("flip", t("picture.flip"), flip))],
      size: () => {
        const set = n => { width = clamp(Math.round(n) || 1, 1, 12000); one.input.value = width; two.input.value = Math.round(width * a.h / a.w); o.changed(); };
        const one = kit.field(t("picture.width"), { value: String(Math.round(w)), inputmode: "numeric", onchange: e => set(+e.target.value) }), two = kit.field(t("picture.height"), { value: String(Math.round(w * a.h / a.w)), inputmode: "numeric", onchange: e => set(+e.target.value * a.w / a.h) });
        return [h("div.pair", null, one, two), h("div.chips", null, [100, 50, 25].map(p => chip(`${p} %`, Math.round(w) === Math.round(a.w * p / 100), () => { set(a.w * p / 100); panel(); })), chip("1920", Math.round(w) === 1920, () => { set(a.w >= a.h ? 1920 : 1920 * a.w / a.h); panel(); }))];
      },
      light: () => [slide("picture.bright", "bright"), slide("picture.contrast", "contrast"), slide("picture.color", "color"), slide("picture.warm", "warm")],
      draw: () => [h("div.chips", null, PENS.map((c, n) => h("button.dot", { type: "button", "aria-label": t("color", { n: n + 1 }), "aria-pressed": String(pen.color === c), style: { "--c": c }, onclick() { pen.color = c; panel(); } }))), h("label.slide", null, h("span", null, t("size")), h("input", { type: "range", min: 2, max: 40, value: pen.size, oninput(e) { pen.size = +e.target.value; } }))] };
    fill(side, h("div.kinds", null, tab("crop", "crop"), tab("size", "size"), tab("light", "light"), tab("draw", "draw")), h("div.now", null, both[tool]()), h("span.grow"),
      h("div.format", null, h("span.dim", null, t("picture.format")), h("div.chips", null, Object.entries(FORMATS).map(([k, [name]]) => chip(name, format === k, () => { format = k; o.changed(); panel(); }))), format !== "png" && h("label.slide", null, h("span.row", null, h("span.grow", null, t("picture.quality")), h("output", null, String(quality))), h("input", { type: "range", min: 40, max: 100, value: quality, oninput(e) { quality = +e.target.value; e.target.previousSibling.lastChild.textContent = quality; o.changed(); } }))),
      button(t(format === own && own === (ending === "jpeg" ? "jpg" : ending) ? "save" : "picture.saveNew", { kind: FORMATS[format][0] }), kit.tries(finish), { main: true }));
    fill(o.tools, round("undo", t("undo"), () => { if (!past.length) return; future.push(structuredClone(s)); s = past.pop(); frame = null; panel(); paint(); }, { disabled: !past.length }), round("redo", t("redo"), () => { if (!future.length) return; past.push(structuredClone(s)); s = future.pop(); frame = null; panel(); paint(); }, { disabled: !future.length }));
  }
  async function make() {
    if (tool === "crop") take();
    const a = area(), c = h("canvas");
    draw(c, (width ?? a.w) / a.w, a);
    if (format === "jpg") { const x = c.getContext("2d"); x.globalCompositeOperation = "destination-over"; x.fillStyle = "#fff"; x.setTransform(1, 0, 0, 1, 0, 0); x.fillRect(0, 0, c.width, c.height); }
    const b = await new Promise(ok => c.toBlob(ok, FORMATS[format][1], quality / 100));
    if (!b || b.type !== FORMATS[format][1]) throw new Error(t("picture.cannot", { kind: FORMATS[format][0] }));
    return [b, c];
  }
  async function finish() {
    const [b, c] = await make(), base = item.name.slice(0, item.name.lastIndexOf(".")) || item.name;
    const small = async i => { for (const w of [400, 1600]) { if (w === 1600 && b.size < 700_000) continue; const k = Math.min(1, w / Math.max(c.width, c.height)), m = h("canvas", { width: Math.round(c.width * k), height: Math.round(c.height * k) }), x = m.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, m.width, m.height); x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, m.width, m.height); await kit.api(`small/${i.id}?w=${w}`, { method: "PUT", body: await new Promise(ok => m.toBlob(ok, "image/jpeg", 0.8)) }).catch(() => {}); } };
    if (FORMATS[ending === "jpeg" ? "jpg" : ending] && format === own) { o.done(await o.during(async () => { const i = await kit.api(`items/${item.id}/content?was=${item.changed}`, { method: "PUT", body: b }); await small(i); return i; })); }
    else await o.during(() => o.saveAs(`${base}.${format}`, b));
  }
  fill(box, h("div.picture", null, place, side));
  panel();
  const sizes = new ResizeObserver(() => paint());
  sizes.observe(place);
  return { finish: kit.tries(finish), close() { sizes.disconnect(); from.close(); } };
}
