// ---- the player ----
let now = null;
const STEP = 10, REST_AFTER = 3000, SPEEDS = [.5, .75, 1, 1.25, 1.5, 2];

function stopPlayer() { now?.end(); now = null; }

function play(m) {
  if (now?.m === m) return;
  stopPlayer();
  now = player(m);
}

function player(m) {
  const box = $("#player"), ears = new AbortController(), on = (el, what, f, o = {}) => el.addEventListener(what, f, { signal: ears.signal, ...o });
  const video = h("video", { playsinline: true, preload: "auto", src: `/video/${m.id}` });
  const saved = progress.of(m);
  let length_ = m.seconds || 0, dragging = null, menu = null, idle = 0, savedAt = 0, ended = false, tries = 0, retry = 0, started = false, wanted = true;
  const total = () => Number.isFinite(video.duration) && video.duration > 0 ? video.duration : length_;

  // ---- what is on the screen ----
  const toggle = h("button.main", { type: "button", onclick: () => flip() }, icon("play"), icon("pause"));
  const knob = h("i.knob"), done = h("i.done"), ready = h("i.ready"), bubble = h("output.bubble"), left = h("span.time");
  const line = h("div.line", { role: "slider", tabindex: 0, "aria-label": tr("Position"), "aria-valuemin": 0 }, h("div.rail", {}, ready, done, knob), bubble);
  const volume = h("input.volume", { type: "range", min: 0, max: 1, step: .05, "aria-label": tr("Volume") });
  const mute = iconButton("sound", tr("Mute"), () => setMuted(!video.muted));
  const wordsButton = iconButton("words", tr("Sound and subtitles"), () => openMenu("words"));
  const speedButton = iconButton("speed", tr("Speed"), () => openMenu("speed"));
  const smallButton = document.pictureInPictureEnabled && iconButton("small", tr("Small window"), () => small());
  const fullButton = iconButton("full", tr("Full screen"), () => full());
  const place = h("div.menu", { hidden: true }), subs = h("div.subs"), spin = h("div.wait", {}, mark("spin")), after = h("div.after", { hidden: true }), oops = h("div.oops", { hidden: true, role: "alert" });
  const jumpLeft = h("div.jump.l", {}, icon("left"), h("span")), jumpRight = h("div.jump.r", {}, icon("right"), h("span"));
  const still = h("canvas.still", { hidden: true });
  const behind = m.wide || m.cover ? art(m, "100vw", "wide", true) : null;
  const ui = h("div.ui", {},
    h("div.head", {}, iconButton("back", tr("Back"), () => leave("/")), h("div.what", {}, h("b", {}, m.title), m.year && h("span", {}, String(m.year)))),
    h("div.middle", {}, iconButton("back10", tr("10 seconds back"), () => jump(-STEP), ".big"), toggle, iconButton("on10", tr("10 seconds forward"), () => jump(STEP), ".big")),
    h("div.foot", {},
      h("div.where", {}, line, left),
      h("div.tools", {}, h("div.loud", {}, mute, volume), h("span.gap"), wordsButton, speedButton, smallButton, fullButton)),
    place);
  fillWith(box, behind && h("div.behind", {}, behind), video, still, spin, h("div.shade"), subs, jumpLeft, jumpRight, ui, after, oops);
  box.className = "waiting awake";
  box.hidden = false;
  $("#app").inert = true;
  $("#sheet").inert = true;
  peek.close();

  // ---- playing ----
  const begin = () => video.play().catch(e => { if (e.name === "NotAllowedError") { state(); wake(true); } });
  function flip() { if (ended) return again(); video.paused ? begin() : video.pause(); wake(); }
  function state() {
    box.classList.toggle("paused", video.paused);
    toggle.setAttribute("aria-label", video.paused ? tr("Play") : tr("Pause"));
    if (video.paused) box.classList.remove("waiting");
  }
  let heap = 0, heapAt = 0;
  function jump(by) {
    const t = total();
    if (!t) return;
    // several in a row add up, also when the browser has not arrived yet
    seek(clamp(video.currentTime + by, 0, Math.max(0, t - .5)));
    heap = Math.sign(heap) === Math.sign(by) && Date.now() - heapAt < 900 ? heap + by : by;
    heapAt = Date.now();
    const side = by < 0 ? jumpLeft : jumpRight;
    $("span", side).textContent = `${Math.abs(heap)} s`;
    side.classList.remove("on");
    void side.offsetWidth;
    side.classList.add("on");
  }
  function seek(t) { if (ended) { ended = false; after.hidden = true; box.classList.remove("over"); } video.currentTime = t; paint(t); }
  function again() { seek(0); begin(); }

  function paint(t = dragging ?? video.currentTime) {
    const d = total();
    if (!d) { left.textContent = ""; return; }
    const part = clamp(t / d, 0, 1);
    line.style.setProperty("--at", part);
    left.textContent = "−" + clock(d - t);
    line.setAttribute("aria-valuemax", Math.floor(d));
    line.setAttribute("aria-valuenow", Math.floor(t));
    line.setAttribute("aria-valuetext", tr("{at} of {all}", { at: clock(t), all: clock(d) }));
    let end = 0;
    for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= t + 1) end = Math.max(end, video.buffered.end(i));
    line.style.setProperty("--ready", clamp(end / d, 0, 1));
  }
  function save(force) {
    if (!started || ended || !total() || (!force && Date.now() - savedAt < 5000)) return;
    savedAt = Date.now();
    progress.set(m, video.currentTime, total());
  }

  let waitTimer = 0;
  // a short stop is not worth a sign
  const wait = () => { clearTimeout(waitTimer); waitTimer = setTimeout(() => { if (!video.paused || !started) box.classList.add("waiting"); }, started ? 350 : 0); };
  const flow = () => { clearTimeout(waitTimer); box.classList.remove("waiting"); };
  on(video, "loadedmetadata", () => {
    if (saved && !started && video.currentTime < 1) video.currentTime = Math.min(saved.t, Math.max(0, video.duration - 5));
    video.playbackRate = memory.get("speed", 1);
    paint();
    soundTracks();
  });
  on(video, "playing", () => { if (!started && trouble(m)) say(trouble(m)); started = true; tries = 0; still.hidden = true; box.classList.add("rolling"); flow(); state(); wake(); });
  on(video, "seeked", () => { still.hidden = true; if (video.readyState > 2) flow(); });
  on(video, "canplay", flow);
  on(video, "waiting", wait);
  on(video, "seeking", wait);
  on(video, "play", () => { wanted = true; state(); if (video.readyState < 3) wait(); });
  // a browser also stops by itself when the connection breaks, and that is not what the viewer wants
  on(video, "pause", () => { if (!video.error) wanted = false; state(); save(true); wake(true); });
  on(video, "timeupdate", () => { if (dragging == null) paint(); save(); });
  on(video, "progress", () => paint());
  on(video, "durationchange", () => paint());
  on(video, "ended", finish);
  on(document, "visibilitychange", () => { if (document.hidden) save(true); });
  on(window, "pagehide", () => save(true));

  // ---- when it goes wrong ----
  /// Keeps the last picture while the connection comes back, instead of a black screen.
  function freeze() {
    if (!video.videoWidth || !started || !still.hidden) return;
    still.width = video.videoWidth;
    still.height = video.videoHeight;
    still.getContext("2d").drawImage(video, 0, 0);
    still.hidden = false;
  }
  on(video, "error", async () => {
    const at = video.currentTime || saved?.t || 0;
    freeze();
    box.classList.add("waiting");
    let there = null;
    try { there = await fetch(`/video/${m.id}`, { method: "HEAD", cache: "no-store" }); } catch { /* the network is gone */ }
    if (ears.signal.aborted) return;
    if (there?.status === 404) return fail(tr("This film is no longer here"), tr("Its file was moved or deleted, or its disk is not plugged in."));
    if (there?.ok && tries >= 1) return fail(tr("This film doesn’t play here"), trouble(m) || tr("This browser doesn’t know the format of this film, or the file is damaged. Another browser may play it."));
    tries += there?.ok ? 1 : 0;
    if (!there) say(tr("Connection lost. Trying again…"));
    retry = setTimeout(() => {
      video.src = `/video/${m.id}`;
      on(video, "loadedmetadata", () => { video.currentTime = at; if (wanted) begin(); }, { once: true });
    }, there ? 0 : 2000);
  });
  function fail(title, text) {
    flow();
    box.classList.add("broken");
    oops.replaceChildren(h("h1", {}, title), h("p", {}, text), h("button.button.white", { type: "button", onclick: () => leave("/") }, tr("Back")));
    oops.hidden = false;
    $("button", oops).focus();
  }

  // ---- controls that come and go ----
  function wake(stay = false) {
    box.classList.add("awake");
    clearTimeout(idle);
    if (!stay) idle = setTimeout(rest, REST_AFTER);
  }
  function rest() { if (!video.paused && !menu && dragging == null && !ended && started) { box.classList.remove("awake"); if (ui.contains(document.activeElement)) document.activeElement.blur(); } }
  let lastX = 0, lastY = 0;
  on(box, "pointermove", e => { if (e.pointerType !== "mouse" || (Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY) < 3)) return; lastX = e.clientX; lastY = e.clientY; wake(); });
  on(box, "pointerleave", e => { if (e.pointerType === "mouse") rest(); });
  on(ui, "focusin", () => wake());

  // mouse: a click stops and goes on, two clicks fill the screen. finger: a tap shows the controls, two taps on a side jump.
  let tapAt = 0, tapSide = 0, tapTimer = 0;
  const free = e => e.target === ui || e.target === video || e.target.matches(".foot, .head, .middle, .tools, .gap, .what");
  on(box, "click", e => {
    if (!free(e) || !oops.hidden) return;
    if (menu) return closeMenu();
    if (e.pointerType === "touch" || e.pointerType === "pen") {
      const third = e.clientX / innerWidth, side = third < .36 ? -1 : third > .64 ? 1 : 0, quick = Date.now() - tapAt < 320 && side === tapSide;
      tapAt = Date.now();
      tapSide = side;
      clearTimeout(tapTimer);
      if (side && (quick || Date.now() - heapAt < 700)) { jump(side * STEP); return; }
      const awake = box.classList.contains("awake");
      tapTimer = setTimeout(() => { if (awake && !video.paused) box.classList.remove("awake"); else wake(); }, side ? 240 : 0);
      return;
    }
    flip();
  });
  on(box, "dblclick", e => { if (free(e) && mouse.matches) full(); });

  // ---- the time bar ----
  const partAt = x => { const r = $(".rail", line).getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1); };
  function showBubble(x) {
    const part = partAt(x), r = line.getBoundingClientRect();
    bubble.textContent = clock(part * total());
    bubble.style.left = `${clamp(part * r.width, 26, r.width - 26)}px`;
  }
  on(line, "pointermove", e => { if (!total()) return; showBubble(e.clientX); if (dragging != null) { dragging = partAt(e.clientX) * total(); paint(); wake(); } });
  on(line, "pointerdown", e => {
    if (e.button || !total()) return;
    line.setPointerCapture(e.pointerId);
    dragging = partAt(e.clientX) * total();
    line.classList.add("held");
    showBubble(e.clientX);
    paint();
  });
  // the movie moves only when the finger lets go: each jump is work for the Pi
  const drop = e => { if (dragging == null) return; const t = dragging; dragging = null; line.classList.remove("held"); if (e.type === "pointerup") seek(Math.min(t, total() - .5)); else paint(); wake(); };
  on(line, "pointerup", drop);
  on(line, "pointercancel", drop);

  // ---- volume, window, speed ----
  function setMuted(yes) { video.muted = yes; if (!yes && video.volume === 0) video.volume = .5; }
  function loud() {
    const silent = video.muted || video.volume === 0;
    mute.replaceChildren(icon(silent ? "quiet" : "sound"));
    mute.setAttribute("aria-label", silent ? tr("Sound on") : tr("Mute"));
    mute.title = silent ? tr("Sound on") : tr("Mute");
    volume.value = silent ? 0 : video.volume;
    volume.style.setProperty("--at", volume.value);
    memory.set("volume", { level: video.volume, muted: video.muted });
  }
  const { level = 1, muted = false } = memory.get("volume", {});
  video.volume = clamp(level, 0, 1);
  video.muted = muted;
  on(volume, "input", () => { video.volume = +volume.value; video.muted = +volume.value === 0; });
  on(video, "volumechange", loud);

  const isFull = () => document.fullscreenElement || document.webkitFullscreenElement;
  async function full() {
    try {
      if (isFull()) return void (await (document.exitFullscreen || document.webkitExitFullscreen).call(document));
      const ask = box.requestFullscreen || box.webkitRequestFullscreen;
      // an iPhone fills the screen only with its own player
      if (!ask) return void video.webkitEnterFullscreen?.();
      await ask.call(box);
      await screen.orientation?.lock?.("landscape").catch(() => {});
    } catch { say(tr("This browser doesn’t allow full screen here")); }
  }
  const fullChanged = () => { fullButton.replaceChildren(icon(isFull() ? "unfull" : "full")); fullButton.title = isFull() ? tr("Leave full screen") : tr("Full screen"); fullButton.setAttribute("aria-label", fullButton.title); };
  on(document, "fullscreenchange", fullChanged);
  on(document, "webkitfullscreenchange", fullChanged);
  async function small() { try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await video.requestPictureInPicture(); } catch { say(tr("The small window works once the film is playing")); } }

  // ---- subtitles: the browser times them, Ulduz draws them ----
  const style = memory.get("subtitles", { size: "m", look: "shadow" });
  let track = null, chosen = -1;
  const dress = () => { subs.dataset.size = style.size; subs.dataset.look = style.look; };
  dress();
  function drawWords() {
    subs.replaceChildren(...[...(track?.activeCues || [])].map(c => h("p", {}, h("span", {}, ...rich(c.text)))));
  }
  async function choose(n) {
    chosen = n;
    const s = m.subtitles[n];
    memory.set("words", s ? { on: true, lang: s.lang } : { on: false });
    if (!track) { track = video.addTextTrack("subtitles", "Ulduz"); track.mode = "hidden"; on(track, "cuechange", drawWords); }
    for (const c of [...(track.cues || [])]) track.removeCue(c);
    drawWords();
    if (!s) return;
    try {
      const answer = await fetch(`/subtitles/${m.id}/${n}`);
      if (!answer.ok) throw 0;
      const cues = readWords(await answer.arrayBuffer());
      if (chosen !== n) return;
      for (const c of cues) track.addCue(new VTTCue(c.from, c.to, c.text));
      drawWords();
    } catch { if (chosen === n) { chosen = -1; say(tr("Could not read these subtitles")); } }
  }
  const wish = memory.get("words", { on: false });
  if (wish.on) { const n = m.subtitles.findIndex(s => s.lang === wish.lang && !s.forced); if (n >= 0) choose(n); }
  on(video, "webkitbeginfullscreen", () => { if (track) track.mode = "showing"; });
  on(video, "webkitendfullscreen", () => { if (track) track.mode = "hidden"; });

  // ---- menus ----
  function soundTracks() { return video.audioTracks?.length > 1 ? [...video.audioTracks] : null; }
  function choice(text, active, pick, note) { return h("button.choice", { type: "button", role: "menuitemradio", "aria-checked": String(active), onclick: () => { pick(); fill(); } }, icon("check"), h("span", {}, text, note && h("small", {}, note))); }
  function fill() {
    const focus = $$("button", place).indexOf(document.activeElement);
    if (menu === "speed") place.replaceChildren(h("div.col", {}, h("h2", {}, tr("Speed")), SPEEDS.map(s => choice(s === 1 ? tr("Normal") : `${s}×`, video.playbackRate === s, () => { video.playbackRate = s; memory.set("speed", s); }))));
    else {
      const tracks = soundTracks();
      const several = !tracks && m.sound.length > 1;
      fillWith(place,
        h("div.col", {}, h("h2", {}, tr("Sound")),
          tracks ? tracks.map(t => choice(t.label || language(t.language), t.enabled, () => tracks.forEach(o => (o.enabled = o === t))))
            : choice(m.sound[0] && m.sound[0] !== "und" ? language(m.sound[0]) : tr("Original"), true, () => {}),
          several && h("p.note", {}, tr("The file also has {languages}. This browser can’t switch the sound.", { languages: [...new Set(m.sound.slice(1).map(language))].join(", ") }))),
        h("div.col", {}, h("h2", {}, tr("Subtitles")),
          choice(tr("Off"), chosen < 0, () => choose(-1)),
          m.subtitles.map((s, i) => choice(s.lang ? language(s.lang) : tr("Subtitles {n}", { n: i + 1 }), chosen === i, () => choose(i), s.forced && tr("only foreign parts"))),
          !m.subtitles.length && h("p.note", {}, tr("Put an .srt file with the name of the film next to it to get subtitles."))),
        m.subtitles.length > 0 && h("div.col", {}, h("h2", {}, tr("Size")),
          h("div.sizes", {}, [["s", tr("Small")], ["m", tr("Medium")], ["l", tr("Large")]].map(([k, n]) => h(`button.size.${k}`, { type: "button", "aria-label": n, title: n, "aria-pressed": String(style.size === k), onclick: () => { style.size = k; keep(); } }, "Aa"))),
          h("h2", {}, tr("Style")),
          [["shadow", tr("Shadow")], ["box", tr("Dark box")], ["yellow", tr("Yellow")]].map(([k, n]) => choice(n, style.look === k, () => { style.look = k; keep(); }))));
    }
    $$("button", place)[focus]?.focus();
  }
  function keep() { memory.set("subtitles", style); dress(); fill(); }
  function openMenu(name) {
    if (menu === name) return closeMenu();
    menu = name;
    place.dataset.kind = name;
    place.hidden = false;
    fill();
    box.classList.add("menuing");
    wake(true);
    if (keys.used) $("[aria-checked=true]", place)?.focus();
  }
  function closeMenu() {
    const from = menu === "speed" ? speedButton : wordsButton;
    menu = null;
    place.hidden = true;
    box.classList.remove("menuing");
    if (keys.used) from.focus();
    wake();
  }

  // ---- the end ----
  function finish() {
    ended = true;
    progress.drop(m);
    const part = nextPart(m), next = [part, ...similar(m, 3)].filter(Boolean).slice(0, 3), others = next.length ? next : movies.filter(o => o !== m).slice(0, 3);
    after.replaceChildren(h("div", {}, h("p.kicker", {}, tr("You watched")), h("h1", {}, m.title),
      h("div.acts", {}, part && h("a.button.white.card-like", { href: `/watch/${part.id}`, "data-id": part.id }, icon("play"), tr("Next: {title}", { title: part.title })), h(part ? "button.button.glass" : "button.button.white", { type: "button", onclick: again }, icon("again"), tr("Watch again")), h("button.button.glass", { type: "button", onclick: () => leave("/") }, tr("Back to all films")))),
      others.length ? h("div.next", {}, h("h2", {}, tr("Watch next")), h("div.grid", {}, others.map(o => card(o)))) : "");
    // from here a movie starts in place of this one, so Back still leads home
    on(after, "click", e => { const a = e.target.closest(".card, .card-like"); if (!a) return; e.preventDefault(); e.stopPropagation(); history.replaceState(history.state, "", `/watch/${a.dataset.id}`); render(); });
    after.hidden = false;
    box.classList.add("over");
    closeMenu();
    if (keys.used) $(".card-like, .card", after)?.focus();
  }

  // ---- keys ----
  on(window, "keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const at = document.activeElement, button = at?.matches?.("button, a") && box.contains(at);
    if (menu && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const all = $$("button", place);
      e.preventDefault();
      return all[clamp(all.indexOf(at) + (e.key === "ArrowDown" ? 1 : -1), 0, all.length - 1)]?.focus();
    }
    const act = {
      " ": () => flip(), k: () => flip(),
      ArrowLeft: () => jump(-STEP), ArrowRight: () => jump(STEP),
      ArrowUp: () => louder(.1), ArrowDown: () => louder(-.1),
      f: () => full(), m: () => setMuted(!video.muted),
      c: () => { if (m.subtitles.length) { const w = memory.get("words", {}), n = m.subtitles.findIndex(s => s.lang === w.lang); choose(chosen < 0 ? Math.max(0, n) : -1); say(chosen < 0 ? tr("Subtitles off") : tr("Subtitles: {language}", { language: language(m.subtitles[chosen].lang) })); } else say(tr("This film has no subtitles")); },
      Escape: () => menu ? closeMenu() : leave("/"),
    }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    // space on a button presses that button
    if (!act || (button && e.key === " ") || (ended && e.key.startsWith("Arrow"))) { if (!ended) wake(video.paused); return; }
    e.preventDefault();
    act();
    if (now) wake(video.paused);
  });
  function louder(by) { video.volume = clamp(Math.round((video.volume + by) * 20) / 20, 0, 1); if (by > 0) video.muted = false; say(tr("Volume {n} %", { n: Math.round(video.volume * 100) })); }

  // ---- keys on headphones and the lock screen ----
  const session = navigator.mediaSession;
  if (session && window.MediaMetadata) {
    session.metadata = new MediaMetadata({ title: m.title, artist: m.year ? String(m.year) : "", artwork: m.cover ? [{ src: pic(m, "cover", 720), type: "image/webp" }] : [] });
    for (const [what, f] of Object.entries({ play: begin, pause: () => video.pause(), seekbackward: () => jump(-STEP), seekforward: () => jump(STEP), seekto: d => seek(d.seekTime) })) try { session.setActionHandler(what, f); } catch { /* an older browser */ }
  }

  loud();
  state();
  paint(saved?.t || 0);
  wake();
  box.classList.add("waiting");
  begin();
  if (keys.used) toggle.focus();

  return {
    m, video,
    end() {
      save(true);
      ears.abort();
      for (const t of [idle, waitTimer, retry, tapTimer]) clearTimeout(t);
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      // lets go of the connection at once, so the Pi stops sending
      video.pause();
      video.removeAttribute("src");
      video.load();
      if (session) { session.metadata = null; for (const a of ["play", "pause", "seekbackward", "seekforward", "seekto"]) try { session.setActionHandler(a, null); } catch { /* an older browser */ } }
      box.hidden = true;
      box.replaceChildren();
      $("#app").inert = !!shown;
      $("#sheet").inert = false;
      drawHome();
      if (shown) showSheet(shown, null, true);
    },
  };
}

// ---- reading .srt and .vtt files ----
function readWords(bytes) {
  let text;
  // older files are often not in UTF-8; this one covers Turkish and western Europe
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = new TextDecoder("windows-1254").decode(bytes); }
  const time = s => s.replace(",", ".").split(":").reduce((n, x) => n * 60 + parseFloat(x), 0);
  const cues = [];
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const lines = block.split("\n"), i = lines.findIndex(l => l.includes("-->"));
    if (i < 0) continue;
    const found = lines[i].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    const words = lines.slice(i + 1).join("\n").trim();
    if (!found || !words) continue;
    const from = time(found[1]), to = time(found[2]);
    if (to > from) cues.push({ from, to, text: words });
  }
  return cues;
}

/// Knows <i> and <b>, drops every other mark, and turns nothing else into HTML.
function rich(text) {
  const out = [], open = { i: false, b: false };
  for (const part of text.replace(/\{\\[^}]*\}/g, "").split(/(<[^>]*>|\n)/)) {
    const mark = part.match(/^<(\/?)([ib])>$/i);
    if (mark) open[mark[2].toLowerCase()] = !mark[1];
    else if (part === "\n") out.push(h("br"));
    else if (part && !/^<[^>]*>$/.test(part)) {
      const t = part.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, "\u00a0").replace(/&amp;/g, "&");
      out.push(open.i || open.b ? h("span", { style: { "font-style": open.i && "italic", "font-weight": open.b && "700" } }, t) : t);
    }
  }
  return out;
}
