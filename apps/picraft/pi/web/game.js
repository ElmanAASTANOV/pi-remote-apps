'use strict'
const $ = s => document.querySelector(s), home = $('#home'), tags = $('#tags'), say = t => { $('#say').textContent = t }
const keep = (k, v) => { try { return v === undefined ? localStorage.getItem('picraft.' + k) || '' : localStorage.setItem('picraft.' + k, v) } catch { return '' } }
// Seconds to dig with bare hands. Tools come later
const HARD = { turf: .7, clay: .8, sand: .55, soil: .7, wool: .4, thatch: .4, salt: 1, wetMud: .7, dryMud: .9, juniperLeaf: .25, pomLeaf: .25, poplarLeaf: .25, juniper: 1.7, poplar: 1.6, planks: 1.3, darkPlanks: 1.3, bench: 1.3, chest: 1.3, rugRed: .4, rugBlue: .4, lamp: .4 }
/** Seconds to dig it with what is in your hand. */
const hard = b => { if (BLOCK[b].kind === 'cross') return .08; const t = THING[belt[chosen]], base = HARD[BLOCK[b].id] || 2.6; return gets(b) ? t?.tool && t.tool === toolFor(b) ? base / FASTER[t.level - 1] : base : base * 2 }, gets = b => { const t = THING[belt[chosen]]; return !NEEDS[b] || (t?.tool === 'pick' && t.level >= NEEDS[b]) }
let woke = 0, socket, me = null, world = null, others = new Map(), beasts = new Map(), names = new Map(), bag = {}, belt = Array(8).fill(0), chosen = 0, clock = 100, day = 1800, keys = new Set(), aim = null, body = [100, 100, 100], worn = [0, 0, 0, 0], dress = new Map(), digs = 0, digAt = '', left = false, swing = 0, last = 0, sent = 0, told = '', looked = 0, playing = false, again = 0, wanted = null

// ---- the start page
const LETTERS = { P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'], i: ['#', '.', '#', '#', '#', '#', '#'], c: ['....', '....', '.###', '#...', '#...', '#...', '.###'], r: ['....', '....', '#.##', '##..', '#...', '#...', '#...'], a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####'], f: ['..##', '.#..', '####', '.#..', '.#..', '.#..', '.#..'], t: ['.#..', '.#..', '####', '.#..', '.#..', '.#..', '..##'] }
/** The name, laid out of our own tiles like a mosaic. */
function nameplate() { const c = document.createElement('canvas'), x = c.getContext('2d'), word = [...'Picraft'], wide = word.reduce((n, l) => n + LETTERS[l][0].length + 1, 1); c.width = wide * 16; c.height = 9 * 16; const put = (tile, a, b, dark) => { const d = x.createImageData(16, 16), t = TILE[tile] * 1024; for (let i = 0; i < 1024; i++) d.data[i] = pixels[t + i] * (i % 4 < 3 ? dark : 1); x.putImageData(d, a * 16, b * 16) }; let at = 1; for (const l of word) { LETTERS[l].forEach((row, y) => [...row].forEach((on, k) => { if (on === '#') put(y < 2 ? 'star' : y < 5 ? 'lime' : 'rugRed', at + k, y + 1, 1) })); at += LETTERS[l][0].length + 1 } return c }
$('#home h1').append(nameplate())
const set = { far: +keep('far') || 8, mouse: +keep('mouse') || 1, fill: keep('fill') !== 'no' }; $('#far').value = set.far; $('#mouse').value = set.mouse; $('#fill').checked = set.fill; sight = set.far
$('#settings').oninput = () => { set.far = sight = +$('#far').value; set.mouse = +$('#mouse').value; set.fill = $('#fill').checked; keep('far', set.far); keep('mouse', set.mouse); keep('fill', set.fill ? 'yes' : 'no') }; $('#settings').onsubmit = e => e.preventDefault()
function page(name) { for (const p of document.querySelectorAll('[data-is]')) p.hidden = p.dataset.is !== name; for (const b of document.querySelectorAll('[data-page]')) b.toggleAttribute('aria-current', b.dataset.page === name) }
for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => { page(b.dataset.page); say('') }
/** Behind the start page our land turns slowly by. It is made here, so it asks nothing of the Pi. */
let still = matchMedia('(prefers-reduced-motion: reduce)').matches, drew = 0
const showLand = () => startLand(7, () => {})
function drawHome(now) { if (document.hidden || !landReady || now - drew < 30) return; drew = now; const a = still ? 2.4 : 2.4 + now * .00003, e = [10, 60, 14], d = [Math.sin(a), -.3, Math.cos(a)]; if (now - looked > 250) { looked = now; lookAhead(e[0], e[2], a, l => { for (const p of l) worker.postMessage({ land: true, x: p[1], z: p[2], changes: [] }) }) } fit(); live.n = haze.n = hand.n = 0; draw({ day: .2, eye: e, target: e.map((v, i) => v + d[i]), fov: 1, time: now / 1000, under: 0, reach: 60, fog: 1.25 / (sight * 16), warm: 1 }) }
function fit() { const k = Math.min(devicePixelRatio || 1, 2), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h } }
let all = [], place = ''
/** Who plays in this world: everybody who was here before, or somebody new. */
function ask(id) { place = id; page('who'); drawPeople(); say(''); ($('#people button:not(:disabled)') || $('#name')).focus() }
function drawPeople() {
  const w = all.find(w => w.id === place); if (!w) return
  $('#whose').textContent = `Who plays in ${w.name}?`; const mine = keep('name'), at = document.activeElement?.dataset?.n, busy = new Set(w.players)
  $('#people').replaceChildren(...[...w.people].sort((a, b) => busy.has(a) - busy.has(b) || (b === mine) - (a === mine) || a.localeCompare(b)).map(n => { const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small'); b.dataset.n = n; b.disabled = busy.has(n); s.textContent = busy.has(n) ? 'Plays right now' : n === mine ? 'You, last time' : 'Free'; b.append(n, s); b.onclick = () => join(n); li.append(b); return li }))
  if (at) [...$('#people').querySelectorAll('button')].find(b => b.dataset.n === at)?.focus()
}
async function showWorlds() {
  if (home.hidden) return
  try {
    let worlds; ({ worlds } = await (await fetch('/api/worlds')).json()); all = worlds; drawPeople(); const list = $('#worlds')
    list.replaceChildren(...worlds.map(w => { const li = document.createElement('li'), d = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small'), go = document.createElement('button'); b.textContent = w.name; s.textContent = `Day ${w.days}. ` + (w.players.length ? `Playing: ${w.players.slice(0, 6).join(', ')}${w.players.length > 6 ? ` and ${w.players.length - 6} more` : ''}` : 'Nobody is there'); d.append(b, s); go.textContent = 'Join'; go.setAttribute('aria-label', `Join ${w.name}`); go.onclick = () => ask(w.id); li.append(d, go); return li }))
    if (!worlds.length) { const li = document.createElement('li'); li.textContent = 'There is no world yet. Make the first one under New world.'; list.append(li) }
  } catch { say('Picraft does not answer. Is it running?') }
}
$('#me').onsubmit = e => { e.preventDefault(); join($('#name').value.trim()) }; page('worlds'); showLand()
$('#new').onsubmit = async e => { e.preventDefault(); const r = await fetch('/api/worlds', { method: 'POST', body: JSON.stringify({ name: $('#title').value }) }).then(r => r.json()).catch(() => ({ error: 'Picraft does not answer' })); if (r.error) return say(r.error); $('#title').value = ''; await showWorlds(); ask(r.id) }
showWorlds(); setInterval(() => { if (!document.hidden) showWorlds() }, 5000)

// ---- the line to the Pi
/** The Pi has a newer page than this one, so it loaded anew and goes back in by itself. */
const renewed = sessionStorage.renewed; delete sessionStorage.renewed
function join(name) { if (!name || !place) return; say(''); keep('name', name); $('#name').value = ''; if (set.fill) document.documentElement.requestFullscreen?.().catch(() => {}); wanted = { world: place, name }; connect() }
function connect() {
  const s = socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`); s.binaryType = 'arraybuffer'
  s.onopen = () => s.send(JSON.stringify(wanted))
  s.onmessage = ({ data }) => { if (s !== socket) return; if (typeof data === 'string') heard(JSON.parse(data)); else news(new DataView(data)) }
  s.onclose = () => { if (s !== socket || !wanted) return; if (!world) { wanted = null; return } playing = false; $('#load').hidden = false; $('#load p').textContent = 'The line is gone. Trying again…'; if (again++ < 30) setTimeout(() => { if (s === socket && wanted) connect() }, Math.min(5000, 500 * again)); else leave('The line to the Pi is gone') }
}
function heard(m) {
  if (m.no) { const why = m.no; return leave(why) }
  if (m.hello) {
    const h = m.hello; if (h.version !== document.body.dataset.version && !renewed) { sessionStorage.renewed = JSON.stringify({ ...wanted, ticket: h.ticket }); wanted = null; return location.reload() } again = 0; $('#spot').textContent = h.world; wanted.ticket = h.ticket; me = { id: h.id, at: h.at, speed: [0, 0, 0], yaw: h.turn[0] / 128 * Math.PI, pitch: h.turn[1] / 128 * 1.55, ground: false }; clock = h.clock; day = h.day; world = h.world; names = new Map(h.players); dress = new Map(h.players.map(p => [p[0], p[2]])); worn = h.worn; RECIPES = h.book.recipes; NEEDS = h.book.hard; showWorn(); shelf = `belt.${wanted.world}.${wanted.name.toLowerCase()}`; { let old = []; try { old = JSON.parse(keep(shelf)) } catch {} belt = Array.from({ length: 8 }, (_, i) => +old[0]?.[i] || 0); away = new Set(old[1] || []) } others.clear(); beasts.clear(); tags.replaceChildren()
    home.hidden = true; $('#play').hidden = false; $('#load').hidden = false; $('#load p').textContent = 'Making the land…'; $('#load progress').value = 0; showBag(h.bag); startLand(h.seed, () => { playing = false; begin() })
  }
  if (m.came) { names.set(m.came[0], m.came[1]); dress.set(m.came[0], m.came[2]); line(`${m.came[1]} came`) }
  if (m.left) { line(`${names.get(m.left) || 'Somebody'} left`); names.delete(m.left); others.get(m.left)?.tag?.remove(); others.delete(m.left) }
  if (m.says) line(`${m.says[0] === me.id ? wanted.name : names.get(m.says[0])}: ${m.says[1]}`)
  if (m.wears) { if (m.wears[0] === me.id) { worn = m.wears[1]; drawBag(); showWorn() } else dress.set(...m.wears) }
  if (m.body) showBody(m.body)
  if (m.woke !== undefined) { playing = false; left = false; $('#bag').hidden = true; document.body.classList.remove('bagged'); $('#load').hidden = false; $('#load p').textContent = `${m.woke}. You wake where you began, and your bag is with you.`; woke = performance.now() + 2500 }
  if (m.bag) showBag(m.bag)
  if (m.clock) clock = m.clock
  if (m.back) { me.at = m.back; me.speed = [0, 0, 0] }
}
function news(v) {
  const kind = v.getUint8(0), n = v.byteLength
  if (kind === 1) for (let i = 1; i < n; i += 12) moved(others, v.getUint16(i), i + 2, v, o => { o.yaw = v.getInt8(i + 8) / 128 * Math.PI; o.pitch = v.getInt8(i + 9) / 128 * 1.55; o.does = v.getUint8(i + 10); o.held = v.getUint8(i + 11) })
  if (kind === 2) setBlock(v.getInt16(1), v.getUint8(3), v.getInt16(4), v.getUint8(6))
  if (kind === 3) for (let i = 1; i < n;) { const x = v.getInt16(i), z = v.getInt16(i + 2), many = v.getUint16(i + 4); i += 6; worker.postMessage({ land: true, x, z, changes: new Uint8Array(v.buffer.slice(i, i + many * 3)) }); i += many * 3 }
  if (kind === 4) for (let i = 1; i < n; i += 10) moved(beasts, v.getUint16(i), i + 3, v, o => { o.kind = v.getUint8(i + 2); o.yaw = v.getUint8(i + 9) / 128 * Math.PI })
}
function moved(all, id, i, v, more) { const to = [v.getInt16(i) / 16, v.getInt16(i + 2) / 16, v.getInt16(i + 4) / 16]; let o = all.get(id); if (!o) all.set(id, o = { at: to.slice(), step: 0, face: 0 }); o.to = to; o.heard = performance.now(); more(o) }
const pack = (size, fill) => { const v = new DataView(new ArrayBuffer(size)); fill(v); if (socket.readyState === 1) socket.send(v.buffer) }
function leave(why = '') { document.body.classList.remove('bagged'); wanted = null; world = null; playing = false; const s = socket; socket = null; s?.close(); showLand(); document.exitPointerLock?.(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); for (const id of ['#play', '#pause', '#load', '#bag']) $(id).hidden = true; tags.replaceChildren(); home.hidden = false; showWorlds().then(() => say(why)) }

// ---- the bag and the belt
function icon(id) { const c = document.createElement('canvas'); c.width = c.height = 48; const x = c.getContext('2d'), b = BLOCK[id], pic = (t, f) => { const p = document.createElement('canvas'); p.width = p.height = 16; const q = p.getContext('2d'), d = q.createImageData(16, 16); for (let i = 0; i < 1024; i++) d.data[i] = pixels[t * 1024 + i] * (i % 4 < 3 ? f : 1); q.putImageData(d, 0, 0); return p }; x.imageSmoothingEnabled = false; x.setTransform(1.25, .625, -1.25, .625, 24, 3); x.drawImage(pic(b.top, 1.05), 0, 0); x.setTransform(1.25, .625, 0, 1.4, 4, 13); x.drawImage(pic(b.side, .82), 0, 0); x.setTransform(1.25, -.625, 0, 1.4, 24, 23); x.drawImage(pic(b.side, .62), 0, 0); return c }
let away = new Set(), shelf = ''
/** New things go to the belt while it has room, but what you put into the bag stays there. */
function showBag(b) { bag = b; belt = belt.map(i => bag[i] ? i : 0); for (const id of away) if (!bag[id]) away.delete(id); for (const id of Object.keys(bag).map(Number)) if ((BLOCK[id] || THING[id]?.tool) && !belt.includes(id) && !away.has(id)) { const free = belt.indexOf(0); if (free >= 0) belt[free] = id } drawBelt(); drawBag() }
function drawBelt() { if (shelf) keep(shelf, JSON.stringify([belt, [...away]])); $('#belt').replaceChildren(...belt.map((id, i) => { const d = document.createElement('div'); d.setAttribute('role', 'option'); d.setAttribute('aria-selected', i === chosen); if (id) { d.setAttribute('aria-label', `${nameOf(id)}, ${bag[id]}`); const b = document.createElement('b'); b.textContent = bag[id]; d.append(pictureOf(id), b) } return d })) }
/** Puts a thing on the belt. What was there takes its old place, or goes into the bag. */
function toBelt(id, i) { const old = belt.indexOf(id), was = belt[i]; if (was === id) return; if (old >= 0) belt[old] = was; else if (was) away.add(was); belt[i] = id; away.delete(id); drawBelt(); drawBag() }
function toBag(i) { if (!belt[i]) return; away.add(belt[i]); belt[i] = 0; drawBelt(); drawBag() }
function line(t) { const p = document.createElement('p'); p.textContent = t; $('#talk').append(p); while ($('#talk').children.length > 8) $('#talk').firstChild.remove(); setTimeout(() => p.remove(), 14000) }

const wish = w => { if (socket?.readyState === 1) socket.send(JSON.stringify(w)) }
function showBody(b) {
  if (b[0] < body[0]) { const e = $('#body'); e.classList.remove('hurt'); void e.offsetWidth; e.classList.add('hurt') } body = b
  for (const [i, at, sign, name] of [[0, '#hp', 'flame', 'Health'], [1, '#fp', 'bread', 'Food'], [2, '#ap', 'bubble', 'Air']]) { const c = $(at); drawRow(c, sign, b[i], i > 0); c.hidden = i === 2 && b[2] > 99; c.setAttribute('aria-label', `${name} ${b[i]} of 100`); c.className = b[i] <= 25 ? 'low' : '' }
}
const showWorn = () => { const c = $('#wt'), part = [5, 15, 10, 5].reduce((n, v, i) => n + (worn[i] ? v : 0), 0) / .35; c.hidden = !part; drawRow(c, 'weave', part); c.setAttribute('aria-label', `Clothes: ${worn.filter(Boolean).map(nameOf).join(', ')}`) }
const openBag = () => { $('#bag').hidden = false; $('#pause').hidden = true; document.body.classList.add('bagged'); spun = 0; mat = [0, 0, 0, 0]; idea = 0; drawBag(); inform(); document.exitPointerLock(); $('#shut').focus({ focusVisible: false }) }; $('#shut').onclick = () => lock()
let spun = 0, over = null, mat = [0, 0, 0, 0], idea = 0
$('#body2').onpointerdown = e => { if (e.target.closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId) }; $('#body2').onpointermove = e => { if (e.buttons) spun += e.movementX * .012 }
/** A small label over what you point at. */
const inform = (t = '', hint = '', e = null) => { const l = $('#info'); l.hidden = !t; if (!t) return; const h = document.createElement('small'); h.textContent = hint; l.replaceChildren(t, ...(hint ? [h] : [])); const b = e.getBoundingClientRect(), w = l.offsetWidth, up = b.top - l.offsetHeight - 8; l.style.left = `${clamp(b.left + b.width / 2 - w / 2, 8, innerWidth - w - 8)}px`; l.style.top = `${up > 4 ? up : b.bottom + 8}px` }
function toBelt(id, place) { const old = belt.indexOf(id); if (old >= 0) belt[old] = belt[place]; belt[place] = id; drawBelt(); drawBag() }
const carpet = () => { const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'), d = x.createImageData(16, 16); d.data.set(pixels.subarray(TILE.rugRed * 1024, TILE.rugRed * 1024 + 1024)); x.putImageData(d, 0, 0); return c.toDataURL() }
const laid = id => mat.reduce((n, m) => n + (m && m.id === id ? m.n : 0), 0), left_ = id => (bag[id] || 0) - laid(id), share = (n, how) => how === 'all' ? n : how === 'half' ? Math.ceil(n / 2) : Math.min(n, 1)
/** Lays one, half or all of a thing on the carpet: one by one on the next free place. It stays yours until you make something of it. */
function lay(id, how, place = -1) {
  const n = share(left_(id), how), same = mat.flatMap((m, i) => m && m.id === id ? [i] : []); if (n < 1) return
  if (place < 0 && how !== 'one' && same.length) place = same[0]
  if (place < 0) place = mat.indexOf(0)
  if (place < 0 && same.length) place = same.reduce((a, b) => mat[b].n < mat[a].n ? b : a)
  // no room for something new: two piles of the same thing become one
  if (place < 0) for (let j = 3; j > 0 && place < 0; j--) { const i = mat.findIndex(m => m.id === mat[j].id); if (i < j) { mat[i].n += mat[j].n; mat[j] = 0; place = j } }
  if (place < 0) return
  if (mat[place] && mat[place].id === id) mat[place].n += n; else mat[place] = { id, n }
  idea = 0; drawBag()
}
function unlay(i, how) { const m = mat[i]; if (!m) return; m.n -= share(m.n, how); if (m.n < 1) mat[i] = 0; idea = 0; drawBag() }
/** Takes from the fullest pile first. */
function use(id, n) { while (n-- > 0) { const i = mat.reduce((a, m, i) => m && m.id === id && (a < 0 || m.n >= mat[a].n) ? i : a, -1); if (i < 0) return; if (--mat[i].n < 1) mat[i] = 0 } }
let near = [true, false, false]
const nearBy = () => { const [x, y, z] = me.at.map(Math.floor), is = [true, false, false]; for (let b = y - 2; b <= y + 3; b++) for (let c = z - 4; c <= z + 4; c++) for (let a = x - 4; a <= x + 4; a++) { const g = get(a, b, c); if (g === ID.bench) is[1] = true; else if (g === ID.furnace) is[2] = true } return is }
const own = id => bag[id] || 0, enough = ([, , needs, at], have = own) => near[at] && Object.entries(needs).every(([k, n]) => have(+k) >= n)
/** What can be made, once for each thing: two kinds of wood are two ways to the same planks. */
const ideas = (list, have = own) => { const all = new Map(); for (const w of list) if (!all.has(w[0]) || (enough(w, have) && !enough(all.get(w[0]), have))) all.set(w[0], w); return [...all.values()].sort((a, b) => enough(b, have) - enough(a, have)) }
// Dragging: the same with mouse, pen and finger
let pull = null, pulled = 0
function grab(e, from, i, id) { if (e.button) return; pull = { from, i, id, x: e.clientX, y: e.clientY, ghost: null } }
const under = e => document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]')
addEventListener('pointermove', e => { if (!pull) return; if (!pull.ghost) { if (Math.hypot(e.clientX - pull.x, e.clientY - pull.y) < 6) return; pull.ghost = pictureOf(pull.id); pull.ghost.className = 'ghost'; document.body.append(pull.ghost); inform() } pull.ghost.style.transform = `translate(${e.clientX - 26}px,${e.clientY - 26}px)`; const t = under(e); for (const o of document.querySelectorAll('.over')) if (o !== t) o.classList.remove('over'); t?.classList.add('over') })
addEventListener('pointerup', e => { const p = pull; pull = null; if (!p?.ghost) return; p.ghost.remove(); pulled = performance.now(); const t = under(e); for (const o of document.querySelectorAll('.over')) o.classList.remove('over'); if (t && bag[p.id]) drop(p, t.dataset.drop, +t.dataset.i) })
addEventListener('pointercancel', () => { pull?.ghost?.remove(); pull = null })
function drop({ from, i, id }, to, at) {
  if (to === 'belt') { if (from === 'mat') unlay(i, 'all'); toBelt(id, at) }
  else if (to === 'bag') { if (from === 'belt') toBag(i); else if (from === 'mat') { unlay(i, 'all'); if (belt.includes(id)) toBag(belt.indexOf(id)) } }
  else if (from === 'mat') { [mat[i], mat[at]] = [mat[at], mat[i]]; drawBag() } else lay(id, 'all', at)
}
/** Builds the page of the bag anew, and leaves the focus where it was. */
function drawBag() {
  if ($('#bag').hidden || !me) return
  const at = document.activeElement?.dataset?.k, make = (tag, name, ...inside) => { const e = document.createElement(tag); e.className = name; e.append(...inside); return e }
  const about = (e, text, hint, id) => { e.setAttribute('aria-label', hint ? `${text}. ${hint}` : text); e.onpointerenter = () => { over = id; inform(text, hint, e) }; e.onfocus = () => { if (e.matches(':focus-visible')) e.onpointerenter() }; e.onpointerleave = e.onblur = () => { over = null; inform() } }
  const pouch = (id, n, key, text, hint, click, half, one, from, i) => { const e = make('button', 'pouch', pictureOf(id), make('b', '', n)); e.dataset.k = key; about(e, text, hint, id); e.onpointerdown = d => grab(d, from, i, id); e.onclick = d => { if (performance.now() - pulled < 80) return; d.shiftKey ? half() : click() }; e.oncontextmenu = d => { d.preventDefault(); one() }; return e }
  const takes = (e, to, i) => { e.dataset.drop = to; e.dataset.i = i; return e }
  inform(); near = nearBy(); for (const id of new Set(mat.filter(Boolean).map(m => m.id))) use(id, laid(id) - own(id))
  const none = () => make('div', 'pouch none'), ids = Object.keys(bag).map(Number).filter(id => left_(id) > 0 && !belt.includes(id)), LAY = 'Right-click lays one, Shift and click half'
  $('#things').dataset.drop = 'bag'
  $('#things').replaceChildren(...ids.map(id => { const t = THING[id]; return pouch(id, left_(id), 'i' + id, nameOf(id) + (t?.food ? ', click to eat' : t?.place !== undefined ? ', click to put on' : ''), LAY, () => { if (t?.food) return wish({ eat: id }); if (t?.place !== undefined) return wish({ wear: id }); const free = belt.indexOf(0); if (free >= 0) chosen = free; toBelt(id, chosen) }, () => lay(id, 'half'), () => lay(id, 'one'), 'bag', 0) }), ...Array.from({ length: Math.max(0, (Math.ceil(ids.length / 8) || 1) * 8 - ids.length, 24 - ids.length) }, none))
  $('#belt2').replaceChildren(...belt.map((id, i) => { const e = id ? pouch(id, left_(id), 'b' + i, nameOf(id), LAY, () => { chosen = i; drawBelt(); drawBag() }, () => lay(id, 'half'), () => lay(id, 'one'), 'belt', i) : none(); if (id && i === chosen) e.classList.add('held'); return takes(e, 'belt', i) }))
  $('#worn').replaceChildren(...PLACES.map((p, i) => { const id = worn[i], e = make('button', '', pictureOf(id || 101 + i)); e.dataset.k = 'w' + i; e.disabled = !id; e.style.top = `calc(${[14, 33, 57, 77][i]}% - 32px)`; e.style.left = i % 2 ? 'calc(50% + min(150px, 30%))' : 'calc(50% - min(150px, 30%) - 64px)'; about(e, id ? `${nameOf(id)}, click to take off` : p); e.onclick = () => wish({ off: i }); return e }))
  const on = [...new Set(mat.filter(Boolean).map(m => m.id))], all4 = mat.reduce((n, m) => n + (m ? m.n : 0), 0), fits = on.length ? ideas(RECIPES.filter(w => on.every(id => w[2][id]) && Object.keys(w[2]).every(k => on.includes(+k))), laid) : [], now = fits.find(w => w[0] === idea) || (on.length === 1 && mat.every(Boolean) && fits.find(w => enough(w, laid) && w[2][on[0]] === 4)) || fits.find(w => enough(w, laid) && Object.values(w[2]).reduce((a, b) => a + b) === all4) || fits[0], can = now && enough(now, laid)
  const missing = (w, have) => !near[w[3]] ? `Needs a ${nameOf(ID[STATION[w[3]]]).toLowerCase()} near you` : 'Needs ' + Object.entries(w[2]).filter(([k, n]) => have(+k) < n).map(([k, n]) => `${n - have(+k)} more ${nameOf(k)}`).join(' and '), needs = w => Object.entries(w[2]).map(([k, n]) => `${n} ${nameOf(k)}`).join(' and '), called = w => `${w[1] > 1 ? w[1] + ' ' : ''}${nameOf(w[0])}`
  const out = make('button', can ? 'ready' : ''); out.id = 'out'; out.dataset.k = 'out'; out.setAttribute('aria-disabled', !can); if (now) { out.append(pictureOf(now[0])); if (now[1] > 1) out.append(make('b', '', now[1])) } about(out, now ? called(now) : on.length ? 'Nothing comes of this' : '', now ? can ? `Takes ${needs(now)}` : missing(now, laid) : '')
  out.onclick = () => { if (!now || !enough(now, laid)) return; idea = now[0]; for (const [k, n] of Object.entries(now[2])) use(+k, n); wish({ make: RECIPES.indexOf(now) }) }
  $('#mat').style.backgroundImage ||= `url(${carpet()})`
  $('#mat').replaceChildren(...mat.map((m, i) => { const e = m ? pouch(m.id, m.n, 'c' + i, nameOf(m.id), '', () => unlay(i, 'all'), () => unlay(i, 'half'), () => unlay(i, 'one'), 'mat', i) : none(); e.style.gridArea = `${(i >> 1) + 1}/${(i & 1) + 1}`; return takes(e, 'mat', i) }), make('i', can ? 'ready' : ''), out)
  $('#from').textContent = fits.length ? 'You can make of this' : near[2] ? 'Ideas at the furnace' : near[1] ? 'Ideas at the workbench' : 'Ideas'
  $('#makes').replaceChildren(...(fits.length ? fits : ideas(RECIPES)).map(w => { const ok = enough(w), e = make('button', 'idea' + (ok ? ' ready' : '') + (w === now ? ' held' : ''), pictureOf(w[0])); e.dataset.k = 'm' + w[0]; about(e, called(w), ok ? `Takes ${needs(w)}` : missing(w, own)); e.onclick = () => { if (!fits.length) { mat = [0, 0, 0, 0]; const list = Object.entries(w[2]).filter(([k]) => bag[k]); if (list.length === 1) for (let i = 0; i < Math.min(list[0][1], bag[list[0][0]]); i++) { const m = mat[i % 4]; if (m) m.n++; else mat[i % 4] = { id: +list[0][0], n: 1 } } else list.forEach(([k, n], i) => { mat[i] = { id: +k, n: Math.min(n, bag[k]) } }) } idea = w[0]; drawBag() }; return e }))
  if (at) document.querySelector(`[data-k="${at}"]:not(:disabled)`)?.focus({ focusVisible: false })
}
/** The animal you look at, if it is near and nothing stands in between. */
function beastAhead() { const e = eyes(), d = gaze(); let best = 0, near = aim ? Math.hypot(...aim.at.map((v, i) => v + .5 - e[i])) : 4.5; for (const [id, o] of beasts) { const v = [o.at[0] - e[0], o.at[1] + .7 - e[1], o.at[2] - e[2]], along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; if (along > 0 && along < Math.min(near, 4.5) && Math.hypot(...v.map((p, i) => p - d[i] * along)) < .75) { near = along; best = id } } return best }

// ---- keys and mouse
const lock = () => { const p = canvas.requestPointerLock(); p?.catch?.(() => {}) }, free = () => document.pointerLockElement !== canvas
function begin() { looked = 0; $('#pause').hidden = true }
document.addEventListener('pointerlockchange', () => { if (free()) { keys.clear(); left = false; if (playing && $('#write').hidden && $('#bag').hidden) $('#pause').hidden = false } else { $('#pause').hidden = $('#bag').hidden = true; document.body.classList.remove('bagged'); inform() } })
canvas.addEventListener('click', () => { if (playing && free()) lock() }); $('#on').onclick = lock; $('#quit').onclick = () => leave(); $('#wide').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}) }; document.addEventListener('fullscreenchange', () => { $('#wide').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen' })
addEventListener('mousemove', e => { if (free() || !me) return; me.yaw = (me.yaw - e.movementX * .0023 * set.mouse) % (Math.PI * 2); me.pitch = clamp(me.pitch - e.movementY * .0023 * set.mouse, -1.54, 1.54) })
addEventListener('mousedown', e => { if (free()) return; if (e.button === 0) { left = true; const b = beastAhead(); if (b) { swing = .1; wish({ touch: b }) } } if (e.button === 2) build() }); addEventListener('mouseup', e => { if (e.button === 0) left = false }); addEventListener('contextmenu', e => { if (playing) e.preventDefault() })
addEventListener('wheel', e => { if (!free()) { chosen = (chosen + (e.deltaY > 0 ? 1 : 7)) % 8; drawBelt() } }, { passive: true })
addEventListener('keydown', e => {
  if (!playing || e.target === $('#write')) return
  if (e.code === 'KeyT' && !free()) { e.preventDefault(); $('#write').hidden = false; $('#write').focus(); document.exitPointerLock() }
  if (e.code === 'KeyB' || (e.key === 'Escape' && !$('#bag').hidden)) { e.preventDefault(); return $('#bag').hidden ? openBag() : lock() }
  if (!$('#bag').hidden && over && /^Digit[1-8]$/.test(e.code)) return toBelt(over, +e.code[5] - 1)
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
function dig(dt) { if (!left || !aim) { digs = 0; $('#dig').style.strokeDasharray = '0 100'; return } const k = aim.at.join() + belt[chosen]; if (k !== digAt) { digAt = k; digs = 0; if (!gets(aim.b)) line(`${BLOCK[aim.b].name} needs a ${STUFF[NEEDS[aim.b] - 1]} pick or a better one`) } digs += dt / hard(aim.b); swing = (swing + dt * 9) % (Math.PI * 2); $('#dig').style.strokeDasharray = `${Math.min(100, digs * 100)} 100`; if (digs >= 1) { digs = 0; setBlock(...aim.at, 0); tellBlock(aim.at, 0) } }
function build() { if (aim && aim.b >= ID.bench && !keys.has('ShiftLeft')) return openBag(); const id = belt[chosen]; if (THING[id]) { swing = .1; if (THING[id].food) wish({ eat: id }); else if (THING[id].place !== undefined) wish({ wear: id }); return } if (!aim || !id) return; const at = BLOCK[aim.b].kind === 'cross' ? aim.at : aim.from, [x, y, z] = at; if (Math.abs(me.at[0] - x - .5) < .8 && Math.abs(me.at[2] - z - .5) < .8 && me.at[1] < y + 1 && me.at[1] + 1.72 > y) return; swing = .1; setBlock(x, y, z, id); tellBlock(at, id) }

// ---- each picture
const COATS = ['#8e2f35', '#1f6f78', '#5a4a86', '#7a6a2c', '#3f6b44', '#8a5230', '#3d4f7c', '#7d3f66'], HATS = ['#2a2322', '#efe6d4', '#5b4636', '#8a8178'], KINDS = [t => goat(...t), t => sheep(...t), t => sheep(...t, '#a98d70'), t => buffalo(...t), t => horse(...t), t => stork(...t)]
function drawOthers(dt, now) {
  for (const [all, long] of [[others, 6000], [beasts, 6000]]) for (const [id, o] of all) { if (now - o.heard > long) { o.tag?.remove(); all.delete(id); continue } const k = 1 - Math.exp(-dt * 9), was = o.at.slice(); o.at = o.at.map((v, i) => mix(v, o.to[i], k)); const s = Math.hypot(o.at[0] - was[0], o.at[2] - was[2]) / Math.max(dt, .001); o.go = mix(o.go || 0, s, .2); if (o.go > .25) o.step += dt * (3 + o.go * 1.6); else o.step = 0; let turn = o.yaw - o.face; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); o.face += turn * k }
  for (const [id, o] of others) {
    const held = o.held, digging = o.does & 64; put(...o.at, o.face, () => traveller(now / 1000 + id, { cloak: COATS[id % 8], worn: dress.get(id), hem: id % 2 ? 'rugRed' : 'rugBlue', hat: HATS[id % 4], beard: id % 3 === 0, step: o.step, right: digging ? -1.4 + Math.sin(now * .014) * .6 : held ? -.9 : -.25, hold: THING[held]?.tool ? () => { pitch(1.3); TOOL[THING[held].tool](THING[held].of) } : held && held < BLOCK.length ? () => { size(.3); box(0, -.3, .3, 1, 1, 1, '#ffffff', Object.keys(TILE)[BLOCK[held].side]) } : undefined }))
    if (!o.tag) { o.tag = document.createElement('span'); tags.append(o.tag) } o.tag.textContent = names.get(id) || ''; const p = onScreen([o.at[0], o.at[1] + 2.35, o.at[2]]); o.tag.hidden = !p || Math.hypot(o.at[0] - me.at[0], o.at[2] - me.at[2]) > 60; if (!o.tag.hidden) o.tag.style.transform = `translate(-50%,-100%) translate(${(p[0] * innerWidth).toFixed(1)}px,${(p[1] * innerHeight).toFixed(1)}px)`
  }
  for (const o of beasts.values()) put(...o.at, o.face, () => o.kind & 128 ? sheep(now / 1000, o.step, '#a08a78') : KINDS[o.kind]?.([now / 1000 + o.kind, o.step]))
}
function frameOf([x, y, z]) { here = [1, 1]; const e = .012, w = .02; push(); move(x + .5, y, z + .5); for (const a of [-.5 - e, .5 + e]) for (const b of [-e, 1 + e - w]) { box(0, b, a, 1 + e * 2, w, w, '#1b1411'); box(a, b, 0, w, w, 1 + e * 2, '#1b1411') } for (const a of [-.5 - e, .5 + e]) for (const b of [-.5 - e, .5 + e]) box(a, 0, b, w, 1, w, '#1b1411'); pop() }
function drawHand(now) {
  const e = eyes(), id = belt[chosen], hit = Math.sin(swing), walkBob = me.ground ? Math.hypot(me.speed[0], me.speed[2]) * .0035 : 0, bob = Math.sin(now * .009) * walkBob
  out = hand; here = [Math.max(.12, lit(sky, e[0], e[1], e[2])), lit(glow, e[0], e[1], e[2])]; push(); move(...e); yaw(me.yaw); pitch(-me.pitch)
  if (!$('#bag').hidden) { const wide = innerWidth / innerHeight, small = innerWidth <= 800, z = small ? 5.2 : 3.05, half = z * Math.tan(.475), b = $('#body2').getBoundingClientRect(); here = [1, .75]; move(-((b.left + b.width / 2) / innerWidth * 2 - 1) * half * wide, small ? .55 : -.92, z); yaw(Math.PI + spun + Math.sin(now * .0006) * .22); traveller(now / 1000, { cloak: COATS[me.id % 8], worn, hem: me.id % 2 ? 'rugRed' : 'rugBlue', hat: HATS[me.id % 4], beard: me.id % 3 === 0 }); pop(); out = live; return }
  move(-.34 + bob, -.4 + Math.abs(bob), .6 + Math.max(0, hit) * .14)
  if (THING[id]?.tool) { push(); move(.02, -.1, .1); yaw(-.5); pitch(.25 + hit * .7); roll(.18); size(.5); TOOL[THING[id].tool](THING[id].of); pop() }
  else if (THING[id]) { push(); size(.13); box(0, .4, 0, 1, 1, 1, PAINT[id][0][4], id > 100 && id < 105 ? 'wool' : 'white'); if (id === 100) box(0, 1.4, 0, .3, .3, .3, '#6b7a3c'); pop() }
  else if (id) { push(); yaw(.6); pitch(hit * .5); size(.2); box(0, 0, 0, 1, 1, 1, '#ffffff', Object.keys(TILE)[BLOCK[id].side]); box(0, 1, 0, 1, .01, 1, '#ffffff', Object.keys(TILE)[BLOCK[id].top]); pop() }
  pitch(1.15 + hit * .6); yaw(.2); size(.5); if (worn[1]) { box(0, -.62, -.06, .26, .5, .28, COATS[me.id % 8], 'wool'); box(0, -.14, -.06, .28, .06, .3, '#e0a53c') } else box(0, -.62, -.06, .2, .5, .22, '#cfc4aa'); box(0, -.08, -.06, .17, .2, .19, '#c98f66'); pop(); out = live
}
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.1, (now - last) / 1000 || 0); last = now; if (!world) return drawHome(now); if (!me) return
  clock += dt
  if (landReady && now - looked > 250) { looked = now; const open = lookAhead(me.at[0], me.at[2], me.yaw, list => { for (let i = 0; i < list.length; i += 24) { const part = list.slice(i, i + 24); pack(1 + part.length * 4, v => { v.setUint8(0, 3); part.forEach((p, j) => { v.setInt16(1 + j * 4, p[1]); v.setInt16(3 + j * 4, p[2]) }) }) } })
    if (!playing) { let n = 0; for (let a = -2; a < 3; a++) for (let b = -2; b < 3; b++) if (lands.get(spot((Math.floor(me.at[0]) >> 4) + a, (Math.floor(me.at[2]) >> 4) + b))?.vao) n++; $('#load progress').value = n / 25; if (n === 25 && now > woke) { playing = true; $('#load').hidden = true; if (free()) $('#pause').hidden = false } }
    $('#where').textContent = `${world}, day ${Math.floor(clock / day) + 1}. ${Math.round(me.at[0])}, ${Math.round(me.at[1])}, ${Math.round(me.at[2])}` }
  if (!playing) return
  for (let t = dt; t > 0; t -= .02) walk(Math.min(t, .02))
  aim = target(); if (!free()) dig(dt); else digs = 0; if (!left && swing) { swing += dt * 9; if (swing > Math.PI) swing = 0 }
  if (now - sent > 100) { const does = left && aim ? 64 : 0, held = belt[chosen], turn = Math.round(Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw)) / Math.PI * 127), tilt = Math.round(me.pitch / 1.55 * 127), at = me.at.map(v => Math.round(v * 16)), text = [at, turn, tilt, does, held].join(); if (text !== told || now - sent > 5000) { sent = now; told = text; pack(11, v => { v.setUint8(0, 1); at.forEach((p, i) => v.setInt16(1 + i * 2, p)); v.setInt8(7, turn); v.setInt8(8, tilt); v.setUint8(9, does); v.setUint8(10, held) }) } }
  if (document.hidden) return
  fit()
  const e = eyes(), d = gaze(), under = get(...e) === ID.water, f = clock / day % 1, reach = sight * 16; live.n = haze.n = hand.n = 0; out = live; if (view) drawOthers(dt, now); if (aim && !free()) frameOf(aim.at); drawHand(now)
  draw({ day: f, eye: e, target: e.map((v, i) => v + d[i]), fov: 1.15, time: now / 1000, under: under ? .3 + .6 * (f < 2 / 3 ? 1 : .15) : 0, reach: 46, fog: 1.35 / reach, warm: 1.5 })
}
// In the background nothing gets drawn, but the Pi still hears that you are there. After 5 minutes you leave
let gone = 0; setInterval(() => { if (!world || !document.hidden) { gone = 0; return } gone ||= Date.now(); if (Date.now() - gone > 300000) return leave('You were gone for 5 minutes, so you left the world. Your things are safe'); told = ''; const at = me.at.map(v => Math.round(v * 16)); pack(10, v => { v.setUint8(0, 1); at.forEach((p, i) => v.setInt16(1 + i * 2, p)); v.setUint8(9, 0) }) }, 20000)
requestAnimationFrame(frame)
if (renewed) { wanted = JSON.parse(renewed); place = wanted.world; connect() }
