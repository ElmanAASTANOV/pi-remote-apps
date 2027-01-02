// ---- the first page ----
async function homePage(at) {
  const d = await api("home");
  const hour = new Date().getHours(), hello = hour < 5 || hour >= 18 ? "evening" : hour < 12 ? "morning" : "day";
  const fresh = d.recent.filter(i => daysAgo(i.changed) === 0).length;
  fill(at,
    h("section", { class: `hero${S.me.back ? ` own ${S.me.back.dark ? "night" : "day"}` : ""}` }, S.me.back ? h("img", { src: backUrl(), alt: "", style: { "object-position": `${S.me.back.x}% ${S.me.back.y}%` } }) : h("picture", null, h("source", { media: nightly(), srcset: FILES["sky-night"] }), h("img", { src: FILES["sky-day"], alt: "" })), h("div", null, h("h1", null, t(`hello.${hello}`, { name: S.me.name || S.me.username })), h("p", null, fresh ? t("home.fresh", { n: fresh }) : t("home.safe"))), h("button.repaint", { type: "button", "aria-label": t("back.change"), title: t("back.change"), onclick: e => menu([{ sign: "laptop", label: t("back.device"), run: () => chooseFiles({ accept: "image/*" }, ([f]) => f && newBack(f)) }, { sign: "photos", label: t("back.bulud"), run: fromPhotos }, S.me.back && "-", S.me.back && { sign: "move", label: t("back.move"), run: moveBack }, S.me.back && { sign: "restore", label: t("back.clouds"), run: dropBack }], e.currentTarget) }, icon("repaint", 20))),
    ANDROID && !APP && !memory.get("no-app", false) && h("section.app-hint", null, mark(44), h("a.grow", { href: "/app" }, h("b", null, t("app.title")), h("small.dim", null, t("app.short"))), h("a.key.main", { href: "/app" }, t("app.show")), round("x", t("app.hide"), e => { memory.set("no-app", true); e.currentTarget.closest("section").remove(); })),
    d.folders.length > 0 && h("section", null, h("header.row", null, h("h2.grow", null, t("folders")), h("a.more-link", { href: "/folder/0" }, t("show.all"))), h("div.covers", null, d.folders.map(f => h("a", { href: into(f), oncontextmenu(e) { e.preventDefault(); menu(choices([f], { change: true }), e); }, ...dropHere(() => f.id) }, cover(f), h("span.row", null, h("b.grow.one", null, f.name), h("small.dim", null, num(f.count))))))),
    d.recent.length > 0 ? h("section", null, h("h2", null, t("home.recent")), collection(d.recent, { lines: true, change: true })) : h("section", null, empty("upload", t("home.empty"), t("home.emptyText"), button(t("upload"), () => pick(0), { sign: "upload", main: true }))));
}
function cover(f) {
  const sign = () => fill(el, icon("folder", 30, 1.4));
  const el = h("span.cover", null);
  if (f.cover) { const [id, changed] = f.cover.split("-"); el.append(h("img", { src: small({ id, changed: +changed }), alt: "", loading: "lazy", onerror: sign })); } else sign();
  return el;
}

// ---- the picture on this page ----
const backUrl = () => `/api/back?v=${S.me.back.made}`;
const setBack = async (method, at, body) => { S.me.back = (await api(`me/back${at ? `?x=${at.x}&y=${at.y}&dark=${at.dark ? 1 : 0}` : ""}`, { method, body })).back; page.refresh?.(); };
const newBack = tries(async file => {
  let im; try { im = await createImageBitmap(file); } catch { throw new Trouble("invalid", t("photo.bad")); }
  let blob, long = 2200, quality = 0.84;
  // large enough for a wide screen, and small enough for a slow network
  do { const k = Math.min(1, long / Math.max(im.width, im.height)), c = h("canvas", { width: Math.round(im.width * k), height: Math.round(im.height * k) }), x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high"; x.drawImage(im, 0, 0, c.width, c.height); blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", quality)); long *= .85; quality = Math.max(.7, quality - .05); } while (blob.size > 700_000 && long > 900);
  im.close();
  const url = URL.createObjectURL(blob);
  try { const at = await placeBack(url, { x: 50, y: 50 }); if (at) { await setBack("PUT", at, blob); tell(t("back.done"), { sign: "photos" }); } } finally { URL.revokeObjectURL(url); }
});
const moveBack = tries(async () => { const at = await placeBack(backUrl(), S.me.back); if (at) await setBack("POST", at); });
const dropBack = tries(async () => { const old = S.me.back, blob = await (await fetch(backUrl())).blob(); await setBack("DELETE"); tell(t("back.gone"), { sign: "photos", label: t("undo"), run: tries(() => setBack("PUT", old, blob)) }); });

/// Shows the picture as it will look, to be pushed to its place. Gives the place, or null.
async function placeBack(url, { x, y }) {
  const img = h("img", { alt: "", draggable: "false" }); img.src = url; await img.decode();
  const tiny = h("canvas", { width: 48, height: Math.max(1, Math.round(48 * img.naturalHeight / img.naturalWidth)) }), cv = tiny.getContext("2d", { willReadFrequently: true }); cv.drawImage(img, 0, 0, tiny.width, tiny.height);
  return dialog(t("back.title"), close => {
    const box = h("div.hero.own.placing", { tabindex: "0", role: "slider", "aria-label": t("back.title"), "aria-valuenow": y, "aria-valuemin": 0, "aria-valuemax": 100 }, img, h("div", null, h("h1", null, S.me.name || S.me.username), h("p", null, t("home.safe"))));
    // how far the picture reaches over the frame
    const over = () => { const w = box.clientWidth, tall = box.clientHeight, k = Math.max(w / img.naturalWidth, tall / img.naturalHeight); return [img.naturalWidth * k - w, img.naturalHeight * k - tall, w, tall, k]; };
    let dark = false;
    const set = () => {
      img.style.objectPosition = `${x}% ${y}%`; box.setAttribute("aria-valuenow", Math.round(y));
      const [ox, oy, w, tall, k] = over(); if (!w) return;
      // the words stand at the bottom left: what is behind them says which colour they need
      const s = tiny.width / (img.naturalWidth * k), d = cv.getImageData(Math.floor(ox * x / 100 * s), Math.floor((oy * y / 100 + tall * .5) * s), Math.max(1, Math.floor(w * .6 * s)), Math.max(1, Math.floor(tall * .5 * s))).data;
      let sum = 0; for (let n = 0; n < d.length; n += 4) sum += d[n] * .3 + d[n + 1] * .59 + d[n + 2] * .11;
      dark = sum / (d.length / 4) < 150; box.classList.toggle("night", dark); box.classList.toggle("day", !dark);
    };
    const by = (dx, dy) => { const [ox, oy] = over(); if (ox > 1) x = clamp(x - dx / ox * 100, 0, 100); if (oy > 1) y = clamp(y - dy / oy * 100, 0, 100); set(); };
    let last = null;
    box.onpointerdown = e => { last = e; box.setPointerCapture(e.pointerId); e.preventDefault(); box.focus({ preventScroll: true }); };
    box.onpointermove = e => { if (last) { by(e.clientX - last.clientX, e.clientY - last.clientY); last = e; } };
    box.onpointerup = box.onpointercancel = () => (last = null);
    box.onkeydown = e => { const go = { ArrowUp: [0, 12], ArrowDown: [0, -12], ArrowLeft: [12, 0], ArrowRight: [-12, 0] }[e.key]; if (go) { e.preventDefault(); by(...go); } };
    requestAnimationFrame(set);
    return [box, h("p.dim", null, t("back.push")), answers(button(t("cancel"), () => close(null), { quiet: true }), button(t("save"), () => { set(); close({ x: Math.round(x), y: Math.round(y), dark }); }, { main: true }))];
  }, { wide: true });
}
/// The photos of this person, the newest first.
const fromPhotos = tries(async () => {
  const i = await dialog(t("back.bulud"), close => {
    const wall = h("div.wall.choose"), end = h("div.more-photos", null, spinner()), hold = h("div.wall-hold", null, wall, end);
    let before = null, loads = false, done = false;
    const more = async () => {
      if (loads || done) return;
      loads = true;
      const some = await api(`photos${before ? `?before=${before}` : ""}`);
      done = some.length < 200; before = some.at(-1)?.changed;
      wall.append(...some.filter(x => kindOf(x) === "image").map(x => h("button", { type: "button", "aria-label": x.name, title: x.name, onclick: () => close(x) }, thumb(x))));
      loads = false;
      if (done) { end.remove(); if (!wall.children.length) fill(hold, empty("photos", t("photos.empty"), t("back.none"))); } else if (hold.scrollHeight <= hold.clientHeight) more();
    };
    hold.onscroll = () => { if (hold.scrollTop + hold.clientHeight > hold.scrollHeight - 600) tries(more)(); };
    tries(more)();
    return [hold];
  }, { wide: true });
  if (!i) return;
  // kinds that this browser can't read come from the device as JPEG, if it knows them
  const get = async url => { const r = await fetch(url); if (!r.ok) throw new Trouble("invalid", t("photo.bad")); return r.blob(); };
  let file = await get(i.size < 25e6 ? content(i) : small(i, 1600));
  try { (await createImageBitmap(file)).close(); } catch { file = await get(small(i, 1600)); }
  await newBack(file);
});
