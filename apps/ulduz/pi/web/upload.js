// ---- upload: the password, then a place to drop movies ----
const PART = 16 << 20, TAKES = /\.(mp4|m4v|mov|mkv|webm)$/i;
/// What people choose from most; genres that are in the library already come on top.
const GENRES = ["Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "History", "Horror", "Music", "Mystery", "Romance", "Science fiction", "Thriller", "War", "Western"];
let who = { on: true, in: false, uploads: [] }, jobs = [], busyJob = null, deskFor = 0;

class Refused extends Error { constructor(status, text) { super(text); this.status = status; } }
/// Sends a request that changes something. `watch` hears how many bytes are on their way.
function ask(method, path, body, watch, signal) {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest(), stop = () => x.abort();
    x.open(method, path);
    x.setRequestHeader("X-Ulduz", "1");
    x.responseType = "json";
    if (watch) x.upload.onprogress = e => watch(e.loaded);
    x.onload = () => { signal?.removeEventListener("abort", stop); x.status < 300 ? done(x.response || {}) : fail(new Refused(x.status, x.response?.error ? told(x.response.error) : tr("Ulduz answered with {status}.", { status: x.status }))); };
    x.onerror = () => { signal?.removeEventListener("abort", stop); fail(new Refused(0, tr("Connection lost."))); };
    x.onabort = () => fail(new Refused(-1, tr("Stopped.")));
    signal?.addEventListener("abort", stop);
    x.send(body instanceof Blob || body == null ? body ?? null : JSON.stringify(body));
  });
}
const rest = ms => new Promise(r => setTimeout(r, ms));

/// The upload page, or with a movie the page to edit it.
async function showDesk(m) {
  const desk = $("#desk");
  if (m && !deskFor && !desk.hidden) placeInList = scrollY;
  const back = !m && deskFor ? placeInList : 0;
  if (deskFor !== (m?.id || 0)) desk.replaceChildren();
  deskFor = m?.id || 0;
  $("#home").hidden = true;
  desk.hidden = false;
  scrollTo(0, 0);
  if (!desk.childElementCount) desk.replaceChildren(mark("spin"));
  try { who = await (await fetch("/api/me", { cache: "no-store" })).json(); } catch { desk.replaceChildren(h("h1", {}, tr("Ulduz doesn’t answer")), h("p.soft", {}, tr("Check that the device with your films is on, then open this page again."))); return; }
  memory.set("in", who.in);
  drawDesk();
  // back from editing: the list stands where it was
  if (back) scrollTo(0, back);
}
function hideDesk() { $("#desk").hidden = true; if (deskFor) $("#desk").replaceChildren(); if (!document.body.classList.contains("finding")) $("#home").hidden = false; }

function drawDesk() {
  const desk = $("#desk");
  if (!who.on) return desk.replaceChildren(h("div.gate", {}, mark("wheel"), h("h1", {}, tr("Uploading is off")), h("p.soft", {}, tr("Open Ulduz in Pi Remote and choose a password first."))));
  if (!who.in) return drawGate();
  if (deskFor) { const m = byId.get(deskFor); if (m) desk.replaceChildren(h("div.deskhead", {}, h("h1", {}, tr("Edit")), h("button.button.bare", { type: "button", onclick: () => leave(`/movie/${m.id}`) }, tr("Cancel"))), job(null, m).el, trash(m)); return; }
  const pick = h("input", { type: "file", multiple: true, accept: ".mp4,.m4v,.mov,.mkv,.webm,video/*", hidden: true, onchange: () => { add([...pick.files]); pick.value = ""; } });
  const drop = h("button.drop", { type: "button", onclick: () => pick.click() }, mark("wheel"), h("b", {}, mouse.matches ? tr("Drop films here") : tr("Choose films")), mouse.matches && h("span", {}, tr("or click to choose them")), h("small", {}, tr("MP4 and MOV as they are. MKV becomes MP4 on the way."), who.free != null && h("br"), who.free != null && h("span.free")));
  const waiting = who.uploads.filter(u => !jobs.some(j => j.id === u.id));
  fillWith(desk,
    h("div.deskhead", {}, h("h1", {}, tr("Upload")), h("button.button.bare", { type: "button", onclick: async () => { await ask("POST", "/api/logout").catch(() => {}); who = { ...who, in: false, uploads: [] }; memory.set("in", false); drawDesk(); } }, tr("Log out"))),
    drop, pick,
    waiting.length > 0 && h("section.broken-off", {}, h("h2", {}, tr("Not finished")), waiting.map(u => h("div.left-over", { "data-id": u.id },
      h("div", {}, h("b", {}, u.name), h("p.soft", {}, u.converted ? tr("This MKV was still being converted. Choose the same file again to start over.") : tr("{part} % of {size} is here. Choose the same file again and it goes on from there.", { part: Math.floor(u.at / u.size * 100), size: weight(u.size) }))),
      h("button.button.glass", { type: "button", onclick: async () => { try { await ask("DELETE", `/api/uploads/${u.id}`); } catch (e) { say(e.message); } showDesk(); } }, tr("Throw away"))))),
    h("div.jobs", {}, jobs.map(j => j.el)), mine());
  drawMine();
}

/// The way to delete a movie from the page where it is edited.
function trash(m) {
  const box = h("div.trash-it"), first = () => box.replaceChildren(h("button.button.bare", { type: "button", onclick: () => { box.replaceChildren(sure(m, first, () => go("/upload"))); } }, icon("trash"), tr("Delete this film")));
  first();
  return box;
}

function drawGate(note) {
  const input = h("input.field", { type: "password", name: "password", placeholder: tr("Password"), "aria-label": tr("Password"), autocomplete: "current-password", required: true });
  const button = h("button.button.white", { type: "submit" }, tr("Continue")), wrong = h("p.wrong", { role: "alert" }, note || "");
  const form = h("form.gate", { onsubmit: async e => {
    e.preventDefault();
    button.disabled = true;
    wrong.textContent = "";
    try { await ask("POST", "/api/login", { password: input.value }); await showDesk(byId.get(deskFor)); pump(); }
    catch (err) { wrong.textContent = err.message; form.classList.remove("no"); void form.offsetWidth; form.classList.add("no"); input.select(); }
    button.disabled = false;
  } }, mark("wheel"), h("h1", {}, deskFor ? tr("Edit a film") : tr("Add films")), h("p.soft", {}, tr("Everybody at home can watch. To add or change films, you need the password that was chosen in Pi Remote.")), input, button, wrong);
  $("#desk").replaceChildren(form);
  if (mouse.matches) input.focus();
}

// ---- one movie on its way ----
function add(files) {
  const good = files.filter(f => TAKES.test(f.name) && f.size);
  if (good.length < files.length) say(good.length ? tr("Some files are not films that Ulduz takes") : tr("Ulduz takes MP4, M4V, MOV, MKV and WebM"));
  for (const f of good) {
    if (jobs.some(j => j.file.name === f.name && j.file.size === f.size && j.state !== "failed" && j.state !== "gone")) { say(tr("{name} is already in the list", { name: f.name })); continue; }
    jobs.unshift(job(f));
  }
  drawDesk();
  pump();
}

/// One after the other: the Wi-Fi of the Pi is the narrow place, and two at once would only share it.
async function pump() {
  if (busyJob || !who.in) return;
  const next = [...jobs].reverse().find(j => j.state === "waiting");
  if (!next) return;
  busyJob = next;
  try { await next.run(); } catch (e) { next.failed(e); }
  busyJob = null;
  drawRing();
  pump();
}

function drawRing() {
  const up = $("#up"), all = jobs.filter(j => ["waiting", "sending"].includes(j.state));
  up.classList.toggle("busy", all.length > 0);
  if (busyJob) up.style.setProperty("--part", busyJob.part);
}
addEventListener("beforeunload", e => { if (jobs.some(j => ["waiting", "sending"].includes(j.state))) e.preventDefault(); });

/// With `m` it is no upload, but the same form for a movie that is here already.
function job(file, m) {
  const j = { file, id: null, state: m ? "done" : "waiting", part: 0, movie: m?.id }, place = () => m ? `/api/movies/${m.id}` : `/api/uploads/${j.id}`, touched = new Set(), stop = new AbortController();
  let cover = null, wide = null, sentCover = null, speed = 0, dirty = false, pictured;
  const picture = new Promise(r => pictured = r);

  // ---- its card ----
  const field = (name, label, el) => { el.addEventListener("input", () => { touched.add(name); changed(); }); return h("label.f." + name, {}, h("span", {}, label), el); };
  const pickFrom = (name, label, el, many) => { el.addEventListener("input", () => { touched.add(name); changed(); }); return choice(label, el, () => knownNames(name), { many, what: name }); };
  const title = h("input.field", { type: "text", value: m ? m.title : file.name.replace(/\.[^.]+$/, ""), maxlength: 200 }), year = h("input.field", { type: "text", inputmode: "numeric", maxlength: 4, value: m?.year || "" });
  const story = h("textarea.field", { rows: 3, maxlength: 4000 });
  story.value = m?.story || "";
  const director = h("input.field", { type: "text", value: (m?.directors || []).join(", "), maxlength: 200, placeholder: tr("Choose or type a name") });
  const series = h("input.field", { type: "text", value: m?.series || "", maxlength: 200, placeholder: tr("Choose or type a name") });
  const nth = h("input.field", { type: "text", inputmode: "numeric", maxlength: 3, placeholder: tr("by year"), value: m?.part || "" }), together = h("p.hint", { id: `h${Math.random()}`.replace(".", "") });
  series.setAttribute("aria-describedby", together.id);
  j.says = { director: () => director.value.split(",").map(d => d.trim()), series: () => [series.value.trim()], title: () => title.value.trim() };
  function drawTogether() {
    const line = [...parts(series.value).filter(p => p.m.id !== j.movie).map(p => p.m.title), ...jobs.filter(o => o !== j && !o.movie && sameName(o.says.series()[0], series.value) && series.value.trim()).map(o => o.says.title())];
    together.textContent = line.length ? tr("Together with {films}.", { films: line.join(", ") }) : series.value.trim() ? tr("The first film of this series. Give the other parts the same name.") : tr("Films with the same series name stand together.");
  }
  series.addEventListener("input", drawTogether);
  series.addEventListener("focus", drawTogether);

  let chosen = [...(m?.genres || [])];
  const has = g => chosen.some(c => sameName(c, g)), chips = h("div.chips", { role: "group", "aria-label": tr("Genres") });
  const other = h("input.chip.other", { type: "text", placeholder: tr("Another…"), "aria-label": tr("Another genre"), maxlength: 40, onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); more(); } }, onblur: () => more() });
  function flip(g) {
    chosen = has(g) ? chosen.filter(c => !sameName(c, g)) : [...chosen, g];
    touched.add("genres");
    changed();
  }
  function more() {
    const g = genreOf(other.value.trim());
    other.value = "";
    if (g && !has(g)) { flip(g); drawChips(); }
  }
  function drawChips() {
    const all = [];
    for (const g of [...GENRES, ...movies.flatMap(o => o.genres), ...chosen]) if (!all.some(a => sameName(a, g))) all.push(g);
    fillWith(chips, all.sort((a, b) => genre(a).localeCompare(genre(b))).map(g => h("button.chip", { type: "button", "aria-pressed": String(has(g)), onclick: e => { flip(g); e.currentTarget.setAttribute("aria-pressed", String(has(g))); } }, genre(g))), other);
  }
  const view = h("canvas"), slide = h("input.slide", { type: "range", min: 0, max: 1000, value: 250, "aria-label": tr("Moment for the cover") });
  const own = h("input", { type: "file", accept: "image/*", hidden: true });
  const shot = h("div.shot", {}, h("div.frame", {}, view, m && (m.cover || m.wide) ? art(m, "340px") : h("span", {}, tr("No picture yet"))), h("div.pick", { hidden: true }, slide), m && h("button.button.bare.moment", { type: "button", onclick: e => { e.currentTarget.remove(); film.src = `/video/${m.id}`; } }, tr("Take one from the film")), h("button.button.bare", { type: "button", onclick: () => own.click() }, tr("Use my own picture")), own);
  const bar = h("i"), line = h("p.state", { role: "status" }), acts = h("div.acts");
  const form = h("form.about-it", { onsubmit: e => { e.preventDefault(); if (j.state === "done") publish(); } },
    h("div.two", {}, field("title", tr("Title"), title), field("year", tr("Year"), year)), pickFrom("director", tr("Director"), director, true),
    h("div", {}, h("div.two", {}, pickFrom("series", tr("Series"), series, false), field("part", tr("Part"), nth)), together),
    h("div.f", {}, h("span", {}, tr("Genres")), chips), field("story", tr("Story"), story));
  j.el = h(m ? "article.job.edit" : "article.job", {}, shot, h("div.side", {}, h("div.way", {}, file && h("b", {}, file.name), h("span.bar", {}, bar), line), form, acts));

  function changed() { dirty = true; tell(); }
  function tell(text) {
    if (text != null) line.textContent = text;
    bar.style.width = `${j.part * 100}%`;
    j.el.dataset.state = j.state;
    const button = (text, cls, onclick, type = "button") => h("button.button." + cls, { type, onclick }, text);
    // new buttons only when they differ: one that changes under the finger loses its click
    const now = [j.state, dirty, j.advice, j.hopeless, j.movie].join();
    if (acts.dataset.now === now) return drawRing();
    acts.dataset.now = now;
    fillWith(acts,
      j.state === "done" && !m && h("a.button.white", { href: `/movie/${j.movie}` }, icon("play"), tr("Show it")),
      j.state === "done" && (dirty || m) && button(tr("Save changes"), m ? "white" : "glass", publish),
      j.state === "failed" && !j.advice && !j.hopeless && button(tr("Try again"), "white", () => { j.state = "waiting"; tell(tr("Waits for its turn")); pump(); }),
      j.advice && button(tr("Upload the MKV as it is"), "glass", () => { j.advice = null; j.asIs = true; j.state = "waiting"; tell(tr("Waits for its turn")); pump(); }),
      j.state !== "done" && button(j.state === "failed" ? tr("Remove") : tr("Cancel"), "bare", cancel));
    drawRing();
  }
  async function cancel() {
    j.state = "gone";
    stop.abort();
    jobs = jobs.filter(o => o !== j);
    j.el.remove();
    drawRing();
    if (j.id) { await rest(100); await ask("DELETE", `/api/uploads/${j.id}`).catch(() => {}); }
  }
  j.failed = e => { if (j.state === "gone") return; j.state = "failed"; j.hopeless = [409, 415, 422].includes(e.status); if (e.status === 422 && j.id) { ask("DELETE", `/api/uploads/${j.id}`).catch(() => {}); j.id = null; } tell(e.message || tr("Something went wrong.")); };

  // ---- a picture out of the film, made here and not on the Pi ----
  const film = h("video", { muted: true, playsinline: true, preload: "auto" });
  film.muted = true;
  function draw(from, w, hgt) {
    const k = Math.min(1, 1920 / Math.max(w, hgt));
    view.width = Math.round(w * k);
    view.height = Math.round(hgt * k);
    view.getContext("2d").drawImage(from, 0, 0, view.width, view.height);
    $(".frame", shot).replaceChildren(view);
  }
  const jpeg = () => new Promise(r => view.toBlob(r, "image/jpeg", .86));
  async function keep(isWide) {
    cover = await jpeg();
    wide = isWide ? cover : null;
    if (j.state === "done") changed();
  }
  const seekTo = t => new Promise((ok, no) => { film.addEventListener("seeked", ok, { once: true }); film.addEventListener("error", no, { once: true }); film.currentTime = t; });
  function light() {
    const c = h("canvas"), x = (c.width = c.height = 16, c.getContext("2d"));
    x.drawImage(view, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    let sum = 0, square = 0;
    for (let i = 0; i < d.length; i += 4) { const v = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10; sum += v; square += v * v; }
    const mean = sum / 256;
    return { mean, spread: Math.sqrt(square / 256 - mean * mean) };
  }
  film.addEventListener("loadeddata", async () => {
    try {
      // a dark or empty picture says nothing about a movie
      for (const p of [.25, .35, .18, .5, .62, .1]) {
        await seekTo(film.duration * p);
        draw(film, film.videoWidth, film.videoHeight);
        slide.value = p * 1000;
        const l = light();
        if (l.mean > 38 && l.mean < 225 && l.spread > 22) break;
      }
      $(".pick", shot).hidden = false;
      cover = wide = await jpeg();
      if (m) changed();
    } catch { /* no picture: the movie gets a title card */ }
    pictured();
    // the movie was faster than its picture: nobody has to press a button for that
    if (!m && j.state === "done" && cover && !sentCover && !dirty) publish();
  }, { once: true });
  film.addEventListener("error", () => pictured(), { once: true });
  if (file) film.src = URL.createObjectURL(file); else pictured();
  let seeking = false, wish = null;
  slide.addEventListener("input", async () => {
    wish = slide.value / 1000;
    if (seeking) return;
    seeking = true;
    while (wish != null) { const p = wish; wish = null; try { await seekTo(film.duration * Math.min(p, .999)); draw(film, film.videoWidth, film.videoHeight); } catch { break; } }
    seeking = false;
    await keep(true);
  });
  own.addEventListener("change", async () => {
    if (!own.files[0]) return;
    try { const im = await createImageBitmap(own.files[0]); draw(im, im.width, im.height); await keep(im.width > im.height * 1.4 && im.width >= 1000); } catch { say(tr("This browser can’t open this picture")); }
    own.value = "";
  });

  // ---- sending ----
  const marks = [];
  function onWay(sent, whole) {
    j.part = whole ? sent / whole : 0;
    const t = performance.now();
    marks.push([t, sent]);
    while (marks.length > 2 && t - marks[0][0] > 8000) marks.shift();
    speed = (sent - marks[0][1]) / Math.max(1, t - marks[0][0]) * 1000;
    const left = (whole - sent) / speed;
    const much = { part: Math.floor(j.part * 100), size: weight(whole) };
    tell(t - marks[0][0] > 1500 && speed > 0 ? tr("{part} % of {size}, {time} left at {speed} MB/s", { ...much, time: left < 90 ? tr("{n} second // {n} seconds", { n: Math.ceil(left) }) : length(left), speed: decimal(speed / 1e6) }) : tr("{part} % of {size}", much));
  }
  /// Tries again until it works. What can't get better by waiting ends it.
  async function steady(work) {
    for (let n = 0; ; n++) {
      try { return await work(n); }
      catch (e) {
        if (j.state === "gone") throw e;
        if (e.status === 401) { who.in = false; if (!$("#desk").hidden) drawGate(tr("Your login has ended. The upload goes on after the password.")); while (!who.in) { await rest(500); if (j.state === "gone") throw e; } continue; }
        if (e.status !== 0 && e.status !== 503) throw e;
        marks.length = 0;
        tell(tr("Connection lost. It goes on by itself when Ulduz answers again."));
        await rest(Math.min(1000 * 2 ** n, 10000));
      }
    }
  }
  async function begin(name, converted) {
    const r = await steady(() => ask("POST", "/api/uploads", { name, size: file.size, stamp: String(file.lastModified), converted }));
    j.id = r.id;
    who.uploads = who.uploads.filter(u => u.id !== r.id);
    $(`.left-over[data-id="${r.id}"]`)?.remove();
    if (!who.uploads.length) $(".broken-off")?.remove();
    if (!touched.has("title")) title.value = r.title;
    if (!touched.has("year")) year.value = r.year || "";
    return r.at;
  }
  j.run = async () => {
    j.state = "sending";
    marks.length = 0;
    tell(tr("Starts…"));
    if (/\.mkv$/i.test(file.name) && !j.asIs) { if (!(await convert())) return; }
    else {
      let at = await begin(file.name, false);
      while (at < file.size) {
        const from = at;
        at = (await steady(async n => {
          // after a break Ulduz knows best how much arrived
          const start = n ? (await fetch(`/api/uploads/${j.id}`, { cache: "no-store" }).then(async r => { if (!r.ok) throw new Refused(r.status, told((await r.json()).error)); return r.json(); }, () => { throw new Refused(0, ""); })).at : from;
          if (start >= file.size) return { at: start };
          return ask("PUT", `/api/uploads/${j.id}?at=${start}`, file.slice(start, start + PART), sent => onWay(start + sent, file.size), stop.signal);
        })).at;
      }
    }
    j.part = 1;
    await publish();
  };

  /// Puts the MKV into an MP4 while it goes out. Picture and sound stay as they are.
  async function convert() {
    tell(tr("Looks into the MKV…"));
    if (!window.Mediabunny) await new Promise((ok, no) => document.head.append(h("script", { src: "{{mediabunny}}", onload: ok, onerror: () => no(new Refused(0, tr("Could not load the converter."))) })));
    const B = window.Mediabunny, input = new B.Input({ source: new B.BlobSource(file), formats: [B.MATROSKA, B.WEBM] });
    let video, sounds;
    try {
      video = await (await input.getPrimaryVideoTrack())?.getCodec();
      sounds = await Promise.all((await input.getAudioTracks()).map(t => t.getCodec()));
    } catch { throw new Refused(422, tr("This MKV can’t be read. It may be damaged.")); }
    const plays = c => ["aac", "mp3", "opus", "flac"].includes(c);
    if (!["avc", "hevc", "av1", "vp9"].includes(video) || (sounds.length && !sounds.some(plays))) {
      const noPicture = !["avc", "hevc", "av1", "vp9"].includes(video), codecs = [...new Set(sounds.map(s => (s || "?").toUpperCase()))].join(", ");
      j.advice = true;
      j.state = "failed";
      tell(noPicture ? tr("Browsers can’t play the picture of this film. Convert it on your computer first:") : tr("Browsers can’t play the sound ({codecs}) of this film. Convert it on your computer first:", { codecs }));
      line.append(h("code", {}, `ffmpeg -i "${file.name}" -c:v ${noPicture ? "libx264" : "copy"} -c:a aac "${file.name.replace(/\.mkv$/i, ".mp4")}"`));
      return false;
    }
    await begin(file.name.replace(/\.mkv$/i, ".mp4"), true);
    let highest = 0;
    const out = new WritableStream({ write: async ({ data, position }) => {
      const blob = new Blob([data]);
      await steady(() => ask("PUT", `/api/uploads/${j.id}?at=${position}`, blob, sent => { highest = Math.max(highest, position + sent); onWay(Math.min(highest, file.size), file.size); }, stop.signal));
    } });
    const conversion = await B.Conversion.init({
      input, output: new B.Output({ format: new B.Mp4OutputFormat({ fastStart: false }), target: new B.StreamTarget(out, { chunked: true, chunkSize: PART }) }),
      audio: async t => plays(await t.getCodec()) ? {} : { discard: true },
      copy: { mode: "forced", shiftTolerance: Infinity }, showWarnings: false,
    });
    const lost = conversion.discardedTracks.filter(d => d.reason !== "discarded_by_user");
    if (!conversion.isValid || lost.some(d => d.track.type === "video")) throw new Refused(422, tr("This MKV can’t be turned into an MP4."));
    stop.signal.addEventListener("abort", () => conversion.cancel().catch(() => {}));
    await conversion.execute();
    return true;
  }

  // alone with its name, this movie may write it in a new way
  const spell = (what, name) => { const others = movies.filter(o => o.id !== j.movie).flatMap(o => what === "director" ? o.directors || [] : [o.series]); return others.find(n => sameName(n, name)) || name.trim(); };

  async function publish() {
    tell(j.state === "done" ? tr("Saves…") : tr("Puts it in its place…"));
    await Promise.race([picture, rest(6000)]);
    if (cover && cover !== sentCover) {
      const now = cover;
      await steady(() => ask("PUT", `${place()}/cover`, now));
      if (wide) await steady(() => ask("PUT", `${place()}/wide`, wide));
      sentCover = now;
    }
    dirty = false;
    try { j.movie = (await steady(() => ask("POST", `${place()}/details`, { title: title.value.trim(), year: parseInt(year.value) || null, genres: chosen, directors: j.says.director().filter(Boolean).map(d => spell("director", d)), series: spell("series", series.value), part: parseInt(nth.value) || null, story: story.value.trim() }))).movie; }
    catch (e) { dirty = true; if (j.state !== "done") throw e; tell(e.message); return; }
    j.state = "done";
    tell(tr("“{title}” is in Ulduz. You can still change what is written here.", { title: title.value.trim() || file.name }));
    if (await load()) { drawHome(); drawMine(); }
    if (m) { say(tr("Saved")); if (location.pathname === `/edit/${m.id}`) leave(`/movie/${m.id}`); return; }
    drawTogether();
    drawChips();
    // Safari can't open an MKV, but the MP4 made of it is on the Pi now
    if (!cover && film.error && !film.src.includes("/video/")) film.src = `/video/${j.movie}`;
  }
  drawTogether();
  drawChips();
  tell(m ? "" : tr("Waits for its turn"));
  return j;
}

function startUpload() {
  const up = $("#up");
  up.prepend(icon("up"));
  const desk = $("#desk");
  let deep = 0;
  const over = on => desk.classList.toggle("over", on);
  desk.addEventListener("dragenter", e => { e.preventDefault(); deep++; over(true); });
  desk.addEventListener("dragleave", () => { if (--deep <= 0) { deep = 0; over(false); } });
  addEventListener("dragover", e => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  // a file that misses its place must not open in the browser and end a running upload
  addEventListener("drop", e => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); deep = 0; over(false); if (!desk.hidden && who.in && !deskFor) add([...e.dataTransfer.files]); });
}
