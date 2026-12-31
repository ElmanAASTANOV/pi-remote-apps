'use strict'
const $ = s => document.querySelector(s), home = $('#home'), tags = $('#tags'), say = t => { $('#say').textContent = t }
const keep = (k, v) => { try { return v === undefined ? localStorage.getItem('picraft.' + k) || '' : localStorage.setItem('picraft.' + k, v) } catch { return '' } }
// Seconds to dig with bare hands. Tools come later
const HARD = { turf: .5, clay: .55, sand: .4, soil: .5, wool: .4, thatch: .3, salt: .7, wetMud: .5, juniperLeaf: .2, pomLeaf: .2, poplarLeaf: .2, juniper: 1.1, poplar: 1, planks: .9, darkPlanks: .9, chest: 1 }, hard = b => BLOCK[b].kind === 'cross' ? .08 : HARD[BLOCK[b].id] || 1.5
let socket, me = null, world = null, others = new Map(), beasts = new Map(), names = new Map(), bag = {}, belt = Array(8).fill(0), chosen = 0, clock = 100, day = 1800, keys = new Set(), aim = null, digs = 0, digAt = '', left = false, swing = 0, last = 0, sent = 0, told = '', looked = 0, playing = false, again = 0, wanted = null

// ---- the start page
async function showWorlds() {
  if (home.hidden) return
  try {
    const { worlds } = await (await fetch('/api/worlds')).json(), list = $('#worlds'); say('')
    list.replaceChildren(...worlds.map(w => { const li = document.createElement('li'), d = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small'), go = document.createElement('button'); b.textContent = w.name; s.textContent = `Day ${w.days}. ` + (w.players.length ? `Playing: ${w.players.slice(0, 6).join(', ')}${w.players.length > 6 ? ` and ${w.players.length - 6} more` : ''}` : 'Nobody is there'); d.append(b, s); go.textContent = 'Join'; go.setAttribute('aria-label', `Join ${w.name}`); go.onclick = () => join(w.id); li.append(d, go); return li }))
    if (!worlds.length) { const li = document.createElement('li'); li.textContent = 'There is no world yet. Make the first one below.'; list.append(li) }
  } catch { say('Picraft does not answer. Is it running?') }
}
$('#name').value = keep('name'); $('#code').value = keep('code'); $('#me').onsubmit = e => e.preventDefault()
$('#new').onsubmit = async e => { e.preventDefault(); if (!$('#me').reportValidity()) return; const r = await fetch('/api/worlds', { method: 'POST', body: JSON.stringify({ name: $('#title').value, seed: $('#seed').value }) }).then(r => r.json()).catch(() => ({ error: 'Picraft does not answer' })); if (r.error) return say(r.error); $('#title').value = $('#seed').value = ''; join(r.id) }
showWorlds(); setInterval(() => { if (!document.hidden) showWorlds() }, 5000)

// ---- the line to the Pi
function join(id) { if (!$('#me').reportValidity()) return; keep('name', $('#name').value); keep('code', $('#code').value); document.documentElement.requestFullscreen?.().catch(() => {}); wanted = { world: id, name: $('#name').value, code: $('#code').value }; connect() }
function connect() {
  const s = socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`); s.binaryType = 'arraybuffer'
  s.onopen = () => s.send(JSON.stringify(wanted))
  s.onmessage = ({ data }) => { if (s !== socket) return; if (typeof data === 'string') heard(JSON.parse(data)); else news(new DataView(data)) }
  s.onclose = () => { if (s !== socket || !wanted) return; if (!world) { wanted = null; return } playing = false; $('#load').hidden = false; $('#load p').textContent = 'The line is gone. Trying again…'; if (again++ < 30) setTimeout(() => { if (s === socket && wanted) connect() }, Math.min(5000, 500 * again)); else leave('The line to the Pi is gone') }
}
function heard(m) {
  if (m.no) { const why = m.no; return leave(why) }
  if (m.hello) {
    const h = m.hello; again = 0; me = { id: h.id, at: h.at, speed: [0, 0, 0], yaw: h.turn[0] / 128 * Math.PI, pitch: h.turn[1] / 128 * 1.55, ground: false }; clock = h.clock; day = h.day; world = h.world; names = new Map(h.players); others.clear(); beasts.clear(); tags.replaceChildren()
    home.hidden = true; $('#play').hidden = false; $('#load').hidden = false; $('#load p').textContent = 'Making the land…'; $('#load progress').value = 0; showBag(h.bag); startLand(h.seed, () => { playing = false; begin() })
  }
  if (m.came) { names.set(...m.came); line(`${m.came[1]} came`) }
  if (m.left) { line(`${names.get(m.left) || 'Somebody'} left`); names.delete(m.left); others.get(m.left)?.tag?.remove(); others.delete(m.left) }
  if (m.says) line(`${m.says[0] === me.id ? wanted.name : names.get(m.says[0])}: ${m.says[1]}`)
  if (m.bag) showBag(m.bag)
  if (m.clock) clock = m.clock
  if (m.back) { me.at = m.back; me.speed = [0, 0, 0] }
}
function news(v) {
  const kind = v.getUint8(0), n = v.byteLength
  if (kind === 1) for (let i = 1; i < n; i += 11) moved(others, v.getUint16(i), i + 2, v, o => { o.yaw = v.getInt8(i + 8) / 128 * Math.PI; o.pitch = v.getInt8(i + 9) / 128 * 1.55; o.does = v.getUint8(i + 10) })
  if (kind === 2) setBlock(v.getInt16(1), v.getUint8(3), v.getInt16(4), v.getUint8(6))
  if (kind === 3) for (let i = 1; i < n;) { const x = v.getInt16(i), z = v.getInt16(i + 2), many = v.getUint16(i + 4); i += 6; worker.postMessage({ land: true, x, z, changes: new Uint8Array(v.buffer.slice(i, i + many * 3)) }); i += many * 3 }
  if (kind === 4) for (let i = 1; i < n; i += 10) moved(beasts, v.getUint16(i), i + 3, v, o => { o.kind = v.getUint8(i + 2); o.yaw = v.getUint8(i + 9) / 128 * Math.PI })
}
function moved(all, id, i, v, more) { const to = [v.getInt16(i) / 16, v.getInt16(i + 2) / 16, v.getInt16(i + 4) / 16]; let o = all.get(id); if (!o) all.set(id, o = { at: to.slice(), step: 0, face: 0 }); o.to = to; o.heard = performance.now(); more(o) }
const pack = (size, fill) => { const v = new DataView(new ArrayBuffer(size)); fill(v); if (socket.readyState === 1) socket.send(v.buffer) }
function leave(why = '') { wanted = null; world = null; playing = false; const s = socket; socket = null; s?.close(); worker?.terminate(); document.exitPointerLock?.(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); for (const id of ['#play', '#pause', '#load']) $(id).hidden = true; tags.replaceChildren(); home.hidden = false; showWorlds().then(() => say(why)) }

// ---- the bag and the belt
function icon(id) { const c = document.createElement('canvas'); c.width = c.height = 48; const x = c.getContext('2d'), b = BLOCK[id], pic = (t, f) => { const p = document.createElement('canvas'); p.width = p.height = 16; const q = p.getContext('2d'), d = q.createImageData(16, 16); for (let i = 0; i < 1024; i++) d.data[i] = pixels[t * 1024 + i] * (i % 4 < 3 ? f : 1); q.putImageData(d, 0, 0); return p }; x.imageSmoothingEnabled = false; x.setTransform(1.25, .625, -1.25, .625, 24, 3); x.drawImage(pic(b.top, 1.05), 0, 0); x.setTransform(1.25, .625, 0, 1.4, 4, 13); x.drawImage(pic(b.side, .82), 0, 0); x.setTransform(1.25, -.625, 0, 1.4, 24, 23); x.drawImage(pic(b.side, .62), 0, 0); return c }
function showBag(b) { bag = b; belt = belt.map(i => bag[i] ? i : 0); for (const id of Object.keys(bag).map(Number)) if (!belt.includes(id)) { const free = belt.indexOf(0); if (free >= 0) belt[free] = id } drawBelt() }
function drawBelt() { $('#belt').replaceChildren(...belt.map((id, i) => { const d = document.createElement('div'); d.setAttribute('role', 'option'); d.setAttribute('aria-selected', i === chosen); if (id) { d.setAttribute('aria-label', `${BLOCK[id].name}, ${bag[id]}`); const b = document.createElement('b'); b.textContent = bag[id]; d.append(icon(id), b) } return d })) }
function line(t) { const p = document.createElement('p'); p.textContent = t; $('#talk').append(p); while ($('#talk').children.length > 8) $('#talk').firstChild.remove(); setTimeout(() => p.remove(), 14000) }

// ---- keys and mouse
const lock = () => { const p = canvas.requestPointerLock(); p?.catch?.(() => {}) }, free = () => document.pointerLockElement !== canvas
function begin() { looked = 0; $('#pause').hidden = true }
document.addEventListener('pointerlockchange', () => { if (free()) { keys.clear(); left = false; if (playing && $('#write').hidden) $('#pause').hidden = false } else $('#pause').hidden = true })
canvas.addEventListener('click', () => { if (playing && free()) lock() }); $('#on').onclick = lock; $('#out').onclick = () => leave()
addEventListener('mousemove', e => { if (free() || !me) return; me.yaw = (me.yaw - e.movementX * .0023) % (Math.PI * 2); me.pitch = clamp(me.pitch - e.movementY * .0023, -1.54, 1.54) })
addEventListener('mousedown', e => { if (free()) return; if (e.button === 0) left = true; if (e.button === 2) build() }); addEventListener('mouseup', e => { if (e.button === 0) left = false }); addEventListener('contextmenu', e => { if (playing) e.preventDefault() })
addEventListener('wheel', e => { if (!free()) { chosen = (chosen + (e.deltaY > 0 ? 1 : 7)) % 8; drawBelt() } }, { passive: true })
addEventListener('keydown', e => {
  if (!playing || e.target === $('#write')) return
  if (e.code === 'KeyT' && !free()) { e.preventDefault(); $('#write').hidden = false; $('#write').focus(); document.exitPointerLock() }
  if (free()) return; if (e.code === 'KeyF') (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})
  if (/^Digit[1-8]$/.test(e.code)) { chosen = +e.code[5] - 1; drawBelt() } keys.add(e.code); if (e.code === 'Space') e.preventDefault()
}); addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); left = false })
$('#write').onkeydown = e => { if (e.key !== 'Enter' && e.key !== 'Escape') return; const t = e.target.value.trim(); if (e.key === 'Enter' && t) socket.send(JSON.stringify({ say: t })); e.target.value = ''; e.target.hidden = true; if (e.key === 'Enter') lock(); else $('#pause').hidden = false }

// ---- your body
const hits = ([x, y, z]) => { for (let a = Math.floor(x - .3); a <= Math.floor(x + .3); a++) for (let b = Math.floor(y); b <= Math.floor(y + 1.72); b++) for (let c = Math.floor(z - .3); c <= Math.floor(z + .3); c++) if (solid(get(a, b, c))) return true; return false }
function walk(dt) {
  const wet = [ID.water, ID.lava].includes(get(me.at[0], me.at[1] + .5, me.at[2])), go = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0), side = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0), l = Math.hypot(go, side) || 1, v = (keys.has('ShiftLeft') ? 6.6 : 4.4) * (wet ? .55 : 1), s = Math.sin(me.yaw), c = Math.cos(me.yaw), k = 1 - Math.exp(-dt * (me.ground ? 14 : wet ? 6 : 4))
  me.speed[0] = mix(me.speed[0], (s * go - c * side) / l * v, k); me.speed[2] = mix(me.speed[2], (c * go + s * side) / l * v, k)
  if (wet) me.speed[1] = mix(me.speed[1], keys.has('Space') ? 3.6 : -1.6, 1 - Math.exp(-dt * 5)); else { me.speed[1] = Math.max(-40, me.speed[1] - 25 * dt); if (me.ground && keys.has('Space')) { me.speed[1] = 8.3; me.ground = false } }
  for (const i of [1, 0, 2]) { const d = me.speed[i] * dt, parts = Math.ceil(Math.abs(d) / .4) || 1; if (i === 1) me.ground = false; for (let n = 0; n < parts; n++) { const to = me.at.slice(); to[i] += d / parts; if (!hits(to)) { me.at = to; continue } if (i === 1) { if (d < 0) { me.ground = true; me.at[1] = Math.ceil(to[1] - 1e-6); if (hits(me.at)) me.at[1] = to[1] - d / parts } } else if (wet && keys.has('Space')) me.speed[1] = Math.max(me.speed[1], 5.5); me.speed[i] = 0; break } }
  const e = 2046; me.at[0] = clamp(me.at[0], -e, e); me.at[2] = clamp(me.at[2], -e, e)
}
const gaze = () => [Math.sin(me.yaw) * Math.cos(me.pitch), Math.sin(me.pitch), Math.cos(me.yaw) * Math.cos(me.pitch)], eyes = () => [me.at[0], me.at[1] + 1.6, me.at[2]]
/** Goes from block to block along the gaze. */
function target() {
  const e = eyes(), d = gaze(), p = e.map(Math.floor), step = d.map(Math.sign), next = d.map((v, i) => v ? ((v > 0 ? p[i] + 1 : p[i]) - e[i]) / v : Infinity), one = d.map(v => Math.abs(1 / v)); let from = null
  for (let n = 0; n < 24; n++) { const b = get(...p); if (b && b !== ID.water && b !== ID.lava && from) return { at: p.slice(), from, b }; const i = next[0] < next[1] ? next[0] < next[2] ? 0 : 2 : next[1] < next[2] ? 1 : 2; if (next[i] > 5.5) return null; from = p.slice(); p[i] += step[i]; next[i] += one[i] } return null
}
const tellBlock = ([x, y, z], b) => pack(7, v => { v.setUint8(0, 2); v.setInt16(1, x); v.setUint8(3, y); v.setInt16(4, z); v.setUint8(6, b) })
function dig(dt) { if (!left || !aim) { digs = 0; $('#dig').style.strokeDasharray = '0 100'; return } const k = aim.at.join(); if (k !== digAt) { digAt = k; digs = 0 } digs += dt / hard(aim.b); swing = (swing + dt * 9) % (Math.PI * 2); $('#dig').style.strokeDasharray = `${Math.min(100, digs * 100)} 100`; if (digs >= 1) { digs = 0; setBlock(...aim.at, 0); tellBlock(aim.at, 0) } }
function build() { const id = belt[chosen]; if (!aim || !id) return; const at = BLOCK[aim.b].kind === 'cross' ? aim.at : aim.from, [x, y, z] = at; if (Math.abs(me.at[0] - x - .5) < .8 && Math.abs(me.at[2] - z - .5) < .8 && me.at[1] < y + 1 && me.at[1] + 1.72 > y) return; swing = .1; setBlock(x, y, z, id); tellBlock(at, id) }

// ---- each picture
const COATS = ['#8e2f35', '#1f6f78', '#5a4a86', '#7a6a2c', '#3f6b44', '#8a5230', '#3d4f7c', '#7d3f66'], HATS = ['#2a2322', '#efe6d4', '#5b4636', '#8a8178'], KINDS = [t => goat(...t), t => sheep(...t), t => sheep(...t, '#a98d70'), t => buffalo(...t), t => horse(...t), t => stork(...t)]
function drawOthers(dt, now) {
  for (const [all, long] of [[others, 6000], [beasts, 6000]]) for (const [id, o] of all) { if (now - o.heard > long) { o.tag?.remove(); all.delete(id); continue } const k = 1 - Math.exp(-dt * 9), was = o.at.slice(); o.at = o.at.map((v, i) => mix(v, o.to[i], k)); const s = Math.hypot(o.at[0] - was[0], o.at[2] - was[2]) / Math.max(dt, .001); o.go = mix(o.go || 0, s, .2); if (o.go > .25) o.step += dt * (3 + o.go * 1.6); else o.step = 0; let turn = o.yaw - o.face; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); o.face += turn * k }
  for (const [id, o] of others) {
    const held = o.does & 63, digging = o.does & 64; put(...o.at, o.face, () => traveller(now / 1000 + id, { cloak: COATS[id % 8], hem: id % 2 ? 'rugRed' : 'rugBlue', hat: HATS[id % 4], beard: id % 3 === 0, step: o.step, right: digging ? -1.4 + Math.sin(now * .014) * .6 : held ? -.9 : -.25, hold: held && held < BLOCK.length ? () => { size(.3); box(0, -.3, .3, 1, 1, 1, '#ffffff', Object.keys(TILE)[BLOCK[held].side]) } : undefined }))
    if (!o.tag) { o.tag = document.createElement('span'); tags.append(o.tag) } o.tag.textContent = names.get(id) || ''; const p = onScreen([o.at[0], o.at[1] + 2.35, o.at[2]]); o.tag.hidden = !p || Math.hypot(o.at[0] - me.at[0], o.at[2] - me.at[2]) > 60; if (!o.tag.hidden) o.tag.style.transform = `translate(-50%,-100%) translate(${(p[0] * innerWidth).toFixed(1)}px,${(p[1] * innerHeight).toFixed(1)}px)`
  }
  for (const o of beasts.values()) put(...o.at, o.face, () => KINDS[o.kind]?.([now / 1000 + o.kind, o.step]))
}
function frameOf([x, y, z]) { here = [1, 1]; const e = .012, w = .02; push(); move(x + .5, y, z + .5); for (const a of [-.5 - e, .5 + e]) for (const b of [-e, 1 + e - w]) { box(0, b, a, 1 + e * 2, w, w, '#1b1411'); box(a, b, 0, w, w, 1 + e * 2, '#1b1411') } for (const a of [-.5 - e, .5 + e]) for (const b of [-.5 - e, .5 + e]) box(a, 0, b, w, 1, w, '#1b1411'); pop() }
function drawHand(now) {
  const e = eyes(), id = belt[chosen], hit = Math.sin(swing), walkBob = me.ground ? Math.hypot(me.speed[0], me.speed[2]) * .0035 : 0, bob = Math.sin(now * .009) * walkBob
  out = hand; here = [Math.max(.12, lit(sky, e[0], e[1], e[2])), lit(glow, e[0], e[1], e[2])]; push(); move(...e); yaw(me.yaw); pitch(me.pitch); move(-.34 + bob, -.4 + Math.abs(bob), .6 + Math.max(0, hit) * .14)
  if (id) { push(); yaw(.6); pitch(hit * .5); size(.2); box(0, 0, 0, 1, 1, 1, '#ffffff', Object.keys(TILE)[BLOCK[id].side]); box(0, 1, 0, 1, .01, 1, '#ffffff', Object.keys(TILE)[BLOCK[id].top]); pop() }
  pitch(1.15 + hit * .6); yaw(.2); size(.5); box(0, -.62, -.06, .26, .5, .28, COATS[me.id % 8], 'wool'); box(0, -.14, -.06, .28, .06, .3, '#e0a53c'); box(0, -.08, -.06, .17, .2, .19, '#c98f66'); pop(); out = live
}
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.1, (now - last) / 1000 || 0); last = now; if (!me || !world) return
  clock += dt
  if (landReady && now - looked > 250) { looked = now; const open = lookAhead(me.at[0], me.at[2], me.yaw, list => { for (let i = 0; i < list.length; i += 24) { const part = list.slice(i, i + 24); pack(1 + part.length * 4, v => { v.setUint8(0, 3); part.forEach((p, j) => { v.setInt16(1 + j * 4, p[1]); v.setInt16(3 + j * 4, p[2]) }) }) } })
    if (!playing) { let n = 0; for (let a = -2; a < 3; a++) for (let b = -2; b < 3; b++) if (lands.get(spot((Math.floor(me.at[0]) >> 4) + a, (Math.floor(me.at[2]) >> 4) + b))?.vao) n++; $('#load progress').value = n / 25; if (n === 25) { playing = true; $('#load').hidden = true; if (free()) $('#pause').hidden = false } }
    $('#where').textContent = `${world}, day ${Math.floor(clock / day) + 1}. ${Math.round(me.at[0])}, ${Math.round(me.at[1])}, ${Math.round(me.at[2])}` }
  if (!playing) return
  for (let t = dt; t > 0; t -= .02) walk(Math.min(t, .02))
  aim = target(); if (!free()) dig(dt); else digs = 0; if (!left && swing) { swing += dt * 9; if (swing > Math.PI) swing = 0 }
  if (now - sent > 100) { const does = (belt[chosen] & 63) | (left && aim ? 64 : 0), turn = Math.round(Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw)) / Math.PI * 127), tilt = Math.round(me.pitch / 1.55 * 127), at = me.at.map(v => Math.round(v * 16)), text = [at, turn, tilt, does].join(); if (text !== told || now - sent > 5000) { sent = now; told = text; pack(10, v => { v.setUint8(0, 1); at.forEach((p, i) => v.setInt16(1 + i * 2, p)); v.setInt8(7, turn); v.setInt8(8, tilt); v.setUint8(9, does) }) } }
  if (document.hidden) return
  const k = Math.min(devicePixelRatio || 1, 2), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const e = eyes(), d = gaze(), under = get(...e) === ID.water, f = clock / day % 1, reach = sight * 16; live.n = haze.n = hand.n = 0; out = live; if (view) drawOthers(dt, now); if (aim && !free()) frameOf(aim.at); drawHand(now)
  draw({ day: f, eye: e, target: e.map((v, i) => v + d[i]), fov: 1.15, time: now / 1000, under: under ? .3 + .6 * (f < 2 / 3 ? 1 : .15) : 0, reach: 46, fog: 1.35 / reach, warm: 1.5 })
}
// In the background nothing gets drawn, but the Pi still hears that you are there. After 5 minutes you leave
let away = 0; setInterval(() => { if (!world || !document.hidden) { away = 0; return } away ||= Date.now(); if (Date.now() - away > 300000) return leave('You were away for 5 minutes, so you left the world. Your things are safe'); told = ''; const at = me.at.map(v => Math.round(v * 16)); pack(10, v => { v.setUint8(0, 1); at.forEach((p, i) => v.setInt16(1 + i * 2, p)); v.setUint8(9, 0) }) }, 20000)
requestAnimationFrame(frame)
