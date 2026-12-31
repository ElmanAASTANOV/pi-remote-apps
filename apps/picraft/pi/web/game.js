'use strict'
const $ = s => document.querySelector(s), home = $('#home'), tags = $('#tags'), say = t => { $('#say').textContent = t }
const keep = (k, v) => { try { return v === undefined ? localStorage.getItem('picraft.' + k) || '' : localStorage.setItem('picraft.' + k, v) } catch { return '' } }
// Seconds to dig with bare hands
const HARD = { turf: .7, clay: .8, sand: .55, soil: .7, wool: .4, thatch: .4, salt: 1, wetMud: .7, dryMud: .9, juniperLeaf: .25, pomLeaf: .25, poplarLeaf: .25, juniper: 1.7, poplar: 1.6, planks: 1.3, darkPlanks: 1.3, bench: 1.3, chest: 1.3, rugRed: .4, rugBlue: .4, lamp: .4, glass: .4, doorA: 1.2, doorB: 1.2, doorATop: 1.2, doorBTop: 1.2, pole: .6, fence: 1.2, bed: .5, torch: .1, lantern: .4, halfPlanks: 1 }
/** Seconds to dig it with what is in your hand. */
const hard = b => { if (BLOCK[b].kind === 'cross') return .08; const t = THING[belt[chosen]], base = HARD[BLOCK[b].id] || 2.6; return gets(b) ? t?.tool && t.tool === toolFor(b) ? base / FASTER[t.level - 1] : base : base * 2 }, gets = b => { const t = THING[belt[chosen]]; return !NEEDS[b] || (t?.tool === 'pick' && t.level >= NEEDS[b]) }
let woke = 0, socket, me = null, world = null, others = new Map(), beasts = new Map(), names = new Map(), bag = {}, belt = Array(8).fill(0), chosen = 0, clock = 100, day = 1800, keys = new Set(), aim = null, body = [100, 100, 100], worn = [0, 0, 0, 0, 0], dress = new Map(), digs = 0, digAt = '', left = false, swing = 0, last = 0, sent = 0, told = '', looked = 0, playing = false, again = 0, wanted = null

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
    const h = m.hello; if (h.version !== document.body.dataset.version && !renewed) { sessionStorage.renewed = JSON.stringify({ ...wanted, ticket: h.ticket }); wanted = null; return location.reload() } again = 0; $('#spot').textContent = h.world; wanted.ticket = h.ticket; me = { id: h.id, at: h.at, speed: [0, 0, 0], yaw: h.turn[0] / 128 * Math.PI, pitch: h.turn[1] / 128 * 1.55, ground: false }; clock = h.clock; day = h.day; world = h.world; names = new Map(h.players); dress = new Map(h.players.map(p => [p[0], p[2]])); worn = h.worn; RECIPES = h.book.recipes; NEEDS = h.book.hard; GUARD = h.book.guard; net = null; chest = null; showWorn(); shelf = `belt.${wanted.world}.${wanted.name.toLowerCase()}`; { let old = []; try { old = JSON.parse(keep(shelf)) } catch {} belt = Array.from({ length: 8 }, (_, i) => +old[0]?.[i] || 0); away = new Set(old[1] || []) } others.clear(); beasts.clear(); tags.replaceChildren()
    home.hidden = true; $('#play').hidden = false; $('#load').hidden = false; $('#load p').textContent = 'Making the land…'; $('#load progress').value = 0; showBag(h.bag); startLand(h.seed, () => { playing = false; begin() })
  }
  if (m.came) { names.set(m.came[0], m.came[1]); dress.set(m.came[0], m.came[2]); line(`${m.came[1]} came`) }
  if (m.left) { line(`${names.get(m.left) || 'Somebody'} left`); names.delete(m.left); others.get(m.left)?.tag?.remove(); others.delete(m.left) }
  if (m.says) line(`${m.says[0] === me.id ? wanted.name : names.get(m.says[0])}: ${m.says[1]}`)
  if (m.wears) { if (m.wears[0] === me.id) { worn = m.wears[1]; drawBag(); showWorn() } else dress.set(...m.wears) }
  if (m.body) showBody(m.body)
  if (m.woke !== undefined) { playing = false; left = false; me.boat = false; shutBag(); $('#load').hidden = false; $('#load p').textContent = `${m.woke}. You wake where you began, and your bag is with you.`; woke = performance.now() + 2500 }
  if (m.bag) showBag(m.bag)
  if (m.chest) { chest = m.chest; if ($('#bag').hidden) openBag('chest'); else drawBag() }
  if (m.note) { line(m.note); if (m.net) net = null }
  if (m.struck) { const o = beasts.get(m.struck[0]); if (o) { o.struck = performance.now(); o.health = m.struck[1]; if (!o.health) { beasts.delete(m.struck[0]); for (let i = 0; i < 14; i++) bits.push({ at: [o.at[0], o.at[1] + .3 + Math.random(), o.at[2]], go: [Math.random() * 4 - 2, Math.random() * 4, Math.random() * 4 - 2], till: performance.now() + 500 + Math.random() * 400, color: ['#867d79', '#5a4a45', '#263747', '#2f7f80'][(o.kind & 127) - 10] || '#d8cbb4' }) } } }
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
function icon(id) { const c = document.createElement('canvas'); c.width = c.height = 48; const x = c.getContext('2d'), b = BLOCK[id], h = b.kind === 'shape' ? .5 : 1, low = 22.4 * (1 - h), pic = (t, f) => { const p = document.createElement('canvas'); p.width = p.height = 16; const q = p.getContext('2d'), d = q.createImageData(16, 16); for (let i = 0; i < 1024; i++) d.data[i] = pixels[t * 1024 + i] * (i % 4 < 3 ? f : 1); q.putImageData(d, 0, 0); return p }; x.imageSmoothingEnabled = false; x.setTransform(1.25, .625, -1.25, .625, 24, 3 + low); x.drawImage(pic(b.top, 1.05), 0, 0); x.setTransform(1.25, .625, 0, 1.4 * h, 4, 13 + low); x.drawImage(pic(b.side, .82), 0, 0); x.setTransform(1.25, -.625, 0, 1.4 * h, 24, 23 + low); x.drawImage(pic(b.side, .62), 0, 0); return c }
let away = new Set(), shelf = ''
/** New things go to the belt while it has room, but what you put into the bag stays there. */
function showBag(b) { bag = b; belt = belt.map(i => bag[i] ? i : 0); for (const id of away) if (!bag[id]) away.delete(id); for (const id of Object.keys(bag).map(Number)) if ((BLOCK[id] || THING[id]?.tool || id === GRAIN) && !belt.includes(id) && !away.has(id)) { const free = belt.indexOf(0); if (free >= 0) belt[free] = id } if (soon && bag[soon.id]) { const { id, i } = soon; soon = null; toBelt(id, i) } drawBelt(); drawBag() }
/** What comes out of a chest and has its place on the belt already. */
let soon = null
function drawBelt() { if (shelf) keep(shelf, JSON.stringify([belt, [...away]])); $('#belt').replaceChildren(...belt.map((id, i) => { const d = document.createElement('div'); d.setAttribute('role', 'option'); d.setAttribute('aria-selected', i === chosen); if (id) { d.setAttribute('aria-label', `${nameOf(id)}, ${bag[id]}`); const b = document.createElement('b'); b.textContent = bag[id]; d.append(pictureOf(id), b) } return d })) }
/** Puts a thing on the belt. What was there takes its old place, or goes into the bag. */
function toBelt(id, i) { const old = belt.indexOf(id), was = belt[i]; if (was === id) return; if (old >= 0) belt[old] = was; else if (was) away.add(was); belt[i] = id; away.delete(id); drawBelt(); drawBag() }
function toBag(i) { if (!belt[i]) return; away.add(belt[i]); belt[i] = 0; drawBelt(); drawBag() }
function line(t) { const p = document.createElement('p'); p.textContent = t; $('#talk').append(p); while ($('#talk').children.length > 8) $('#talk').firstChild.remove(); setTimeout(() => p.remove(), 14000) }

const wish = w => { if (socket?.readyState === 1) socket.send(JSON.stringify(w)) }
function showBody(b) {
  if (b[0] < body[0] - 2) { const p = $('#play'); p.classList.remove('hit'); void p.offsetWidth; p.classList.add('hit') } if (b[0] < body[0]) { const e = $('#body'); e.classList.remove('hurt'); void e.offsetWidth; e.classList.add('hurt') } body = b
  for (const [i, at, sign, name] of [[0, '#hp', 'flame', 'Health'], [1, '#fp', 'bread', 'Food'], [2, '#ap', 'bubble', 'Air']]) { const c = $(at); drawRow(c, sign, b[i], i > 0); c.hidden = i === 2 && b[2] > 99; c.setAttribute('aria-label', `${name} ${b[i]} of 100`); c.className = b[i] <= 25 ? 'low' : '' }
}
const showWorn = () => { const c = $('#wt'), part = worn.reduce((n, w) => n + (GUARD[w] || 0), 0) / .77 * 100; c.hidden = !part; drawRow(c, 'weave', part); c.setAttribute('aria-label', `Clothes: ${worn.filter(Boolean).map(nameOf).join(', ')}`) }
/** The page of the bag. At a workbench or furnace the carpet has 3 x 3 places, and a chest shows what it holds. */
let where = 'bag', chest = null
const openBag = (kind = 'bag') => { where = kind; $('#bag').hidden = false; $('#pause').hidden = true; document.body.classList.add('bagged'); $('#bag').dataset.at = kind; spun = 0; mat = Array(kind === 'bag' ? 4 : 9).fill(0); idea = 0; drawBag(); inform(); document.exitPointerLock(); $('#shut').focus({ focusVisible: false }) }; $('#shut').onclick = () => lock()
function shutBag() { $('#bag').hidden = true; document.body.classList.remove('bagged'); inform(); if (chest) { chest = null; wish({ shut: true }) } }
let spun = 0, over = null, mat = [0, 0, 0, 0], idea = 0
$('#body2').onpointerdown = e => { if (e.target.closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId) }; $('#body2').onpointermove = e => { if (e.buttons) spun += e.movementX * .012 }
/** A small label over what you point at. */
const inform = (t = '', hint = '', e = null) => { const l = $('#info'); l.hidden = !t; if (!t) return; const h = document.createElement('small'); h.textContent = hint; l.replaceChildren(t, ...(hint ? [h] : [])); const b = e.getBoundingClientRect(), w = l.offsetWidth, up = b.top - l.offsetHeight - 8; l.style.left = `${clamp(b.left + b.width / 2 - w / 2, 8, innerWidth - w - 8)}px`; l.style.top = `${up > 4 ? up : b.bottom + 8}px` }
const carpet = () => { const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'), d = x.createImageData(16, 16); d.data.set(pixels.subarray(TILE.rugRed * 1024, TILE.rugRed * 1024 + 1024)); x.putImageData(d, 0, 0); return c.toDataURL() }
const laid = id => mat.reduce((n, m) => n + (m && m.id === id ? m.n : 0), 0), left_ = id => (bag[id] || 0) - laid(id), share = (n, how) => how === 'all' ? n : how === 'half' ? Math.ceil(n / 2) : Math.min(n, 1)
/** Lays one, half or all of a thing on the carpet: one by one on the next free place. It stays yours until you make something of it. */
function lay(id, how, place = -1) {
  const n = share(left_(id), how), same = mat.flatMap((m, i) => m && m.id === id ? [i] : []); if (n < 1) return
  if (place < 0 && how !== 'one' && same.length) place = same[0]
  if (place < 0) place = mat.indexOf(0)
  if (place < 0 && same.length) place = same.reduce((a, b) => mat[b].n < mat[a].n ? b : a)
  // no room for something new: two piles of the same thing become one
  if (place < 0) for (let j = mat.length - 1; j > 0 && place < 0; j--) { const i = mat.findIndex(m => m.id === mat[j].id); if (i < j) { mat[i].n += mat[j].n; mat[j] = 0; place = j } }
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
addEventListener('pointerup', e => { const p = pull; pull = null; if (!p?.ghost) return; p.ghost.remove(); pulled = performance.now(); const t = under(e); for (const o of document.querySelectorAll('.over')) o.classList.remove('over'); if (t && (bag[p.id] || p.from === 'chest')) drop(p, t.dataset.drop, +t.dataset.i) })
addEventListener('pointercancel', () => { pull?.ghost?.remove(); pull = null })
function drop({ from, i, id }, to, at) {
  if (from === 'chest') { if (to !== 'chest') { if (to === 'belt') soon = { id, i: at }; wish({ take: id, many: chest[id] }) } return }
  if (to === 'chest') return wish({ put: id, many: bag[id] })
  if (to === 'belt') { if (from === 'mat') unlay(i, 'all'); toBelt(id, at) }
  else if (to === 'bag') { if (from === 'belt') toBag(i); else if (from === 'mat') { unlay(i, 'all'); if (belt.includes(id)) toBag(belt.indexOf(id)) } }
  else if (from === 'mat') { [mat[i], mat[at]] = [mat[at], mat[i]]; drawBag() } else lay(id, 'all', at)
}
/** Lays out what a recipe needs: one on each place if they are enough, else in piles. */
function fill(w) { mat = mat.map(() => 0); const list = Object.entries(w[2]).map(([k, n]) => [+k, Math.min(n, own(k))]).filter(p => p[1]), single = list.length === 1 || list.reduce((n, p) => n + p[1], 0) <= mat.length; let i = 0; for (const [id, n] of list) if (!single) mat[i++] = { id, n }; else for (let k = 0; k < n; k++, i++) { const m = mat[i % mat.length]; if (m) m.n++; else mat[i % mat.length] = { id, n: 1 } } }
/** Builds the page of the bag anew, and leaves the focus where it was. */
function drawBag() {
  if ($('#bag').hidden || !me) return
  const at = document.activeElement?.dataset?.k, make = (tag, name, ...inside) => { const e = document.createElement(tag); e.className = name; e.append(...inside); return e }
  const about = (e, text, hint, id) => { e.setAttribute('aria-label', hint ? `${text}. ${hint}` : text); e.onpointerenter = () => { over = id; inform(text, hint, e) }; e.onfocus = () => { if (e.matches(':focus-visible')) e.onpointerenter() }; e.onpointerleave = e.onblur = () => { over = null; inform() } }
  const pouch = (id, n, key, text, hint, click, half, one, from, i) => { const e = make('button', 'pouch', pictureOf(id), make('b', '', n)); e.dataset.k = key; about(e, text, hint, id); e.onpointerdown = d => grab(d, from, i, id); e.onclick = d => { if (performance.now() - pulled < 80) return; d.shiftKey ? half() : click() }; e.oncontextmenu = d => { d.preventDefault(); one() }; return e }
  const takes = (e, to, i) => { e.dataset.drop = to; e.dataset.i = i; return e }
  inform(); near = nearBy(); for (const id of new Set(mat.filter(Boolean).map(m => m.id))) use(id, laid(id) - own(id))
  const store = where === 'chest', give = (id, how) => wish({ put: id, many: share(own(id), how) }), bring = (id, how) => wish({ take: id, many: share(chest[id], how) })
  const none = () => make('div', 'pouch none'), ids = Object.keys(bag).map(Number).filter(id => left_(id) > 0 && !belt.includes(id)), LAY = store ? 'Click puts all in, right-click one, Shift and click half' : 'Right-click lays one, Shift and click half'
  $('#head').textContent = { bag: 'Your bag', bench: 'Workbench', furnace: 'Furnace', chest: 'Chest' }[where]; $('#mine').hidden = where === 'bag'; $('#work').hidden = store; $('#box').hidden = !store
  if (store) { const l = Object.keys(chest || {}).map(Number); $('#box').dataset.drop = 'chest'; $('#box').replaceChildren(...l.map(id => pouch(id, chest[id], 'h' + id, nameOf(id), 'Click takes all, right-click one, Shift and click half', () => bring(id, 'all'), () => bring(id, 'half'), () => bring(id, 'one'), 'chest', 0)), ...Array.from({ length: Math.max(24 - l.length, (8 - l.length % 8) % 8) }, none)) }
  $('#things').dataset.drop = 'bag'
  $('#things').replaceChildren(...ids.map(id => { const t = THING[id]; return pouch(id, left_(id), 'i' + id, nameOf(id) + (t?.food ? ', click to eat' : t?.place !== undefined ? ', click to put on' : ''), LAY, () => { if (store) return give(id, 'all'); if (t?.food) return wish({ eat: id }); if (t?.place !== undefined) return wish({ wear: id }); const free = belt.indexOf(0); if (free >= 0) chosen = free; toBelt(id, chosen) }, () => store ? give(id, 'half') : lay(id, 'half'), () => store ? give(id, 'one') : lay(id, 'one'), 'bag', 0) }), ...Array.from({ length: Math.max(0, (Math.ceil(ids.length / 8) || 1) * 8 - ids.length, 24 - ids.length) }, none))
  $('#belt2').replaceChildren(...belt.map((id, i) => { const e = id ? pouch(id, left_(id), 'b' + i, nameOf(id), LAY, () => { if (store) return give(id, 'all'); chosen = i; drawBelt(); drawBag() }, () => store ? give(id, 'half') : lay(id, 'half'), () => store ? give(id, 'one') : lay(id, 'one'), 'belt', i) : none(); if (id && i === chosen) e.classList.add('held'); return takes(e, 'belt', i) }))
  $('#worn').replaceChildren(...PLACES.map((p, i) => { const id = worn[i], e = make('button', '', pictureOf(id || [101, 102, 103, 104, 142][i])); e.dataset.k = 'w' + i; e.disabled = !id; e.style.top = `calc(${[14, 33, 57, 77, 35.5][i]}% - 32px)`; e.style.left = i % 2 ? 'calc(50% + min(150px, 30%))' : 'calc(50% - min(150px, 30%) - 64px)'; about(e, id ? `${nameOf(id)}, click to take off` : p); e.onclick = () => wish({ off: i }); return e }))
  const on = [...new Set(mat.filter(Boolean).map(m => m.id))], all4 = mat.reduce((n, m) => n + (m ? m.n : 0), 0), fits = on.length ? ideas(RECIPES.filter(w => on.every(id => w[2][id]) && Object.keys(w[2]).every(k => on.includes(+k))), laid) : [], now = fits.find(w => w[0] === idea) || fits.find(w => enough(w, laid) && Object.entries(w[2]).every(([k, n]) => mat.filter(m => m && m.id === +k).length === n)) || fits.find(w => enough(w, laid) && Object.values(w[2]).reduce((a, b) => a + b) === all4) || fits[0], can = now && enough(now, laid)
  const missing = (w, have) => !near[w[3]] ? `Needs a ${nameOf(ID[STATION[w[3]]]).toLowerCase()} near you` : 'Needs ' + Object.entries(w[2]).filter(([k, n]) => have(+k) < n).map(([k, n]) => `${n - have(+k)} more ${nameOf(k)}`).join(' and '), needs = w => Object.entries(w[2]).map(([k, n]) => `${n} ${nameOf(k)}`).join(' and '), called = w => `${w[1] > 1 ? w[1] + ' ' : ''}${nameOf(w[0])}`
  const out = make('button', can ? 'ready' : ''); out.id = 'out'; out.dataset.k = 'out'; out.setAttribute('aria-disabled', !can); if (now) { out.append(pictureOf(now[0])); if (now[1] > 1) out.append(make('b', '', now[1])) } about(out, now ? called(now) : on.length ? 'Nothing comes of this' : '', now ? can ? `Takes ${needs(now)}` : missing(now, laid) : '')
  out.onclick = () => { if (!now || !enough(now, laid)) return; idea = now[0]; for (const [k, n] of Object.entries(now[2])) use(+k, n); wish({ make: RECIPES.indexOf(now) }) }
  const wide = mat.length > 4 ? 3 : 2; $('#mat').className = wide > 2 ? 'nine' : ''
  $('#mat').style.backgroundImage ||= `url(${carpet()})`
  $('#mat').replaceChildren(...mat.map((m, i) => { const e = m ? pouch(m.id, m.n, 'c' + i, nameOf(m.id), '', () => unlay(i, 'all'), () => unlay(i, 'half'), () => unlay(i, 'one'), 'mat', i) : none(); e.style.gridArea = `${(i / wide | 0) + 1}/${i % wide + 1}`; return takes(e, 'mat', i) }), make('i', can ? 'ready' : ''), out)
  $('#from').textContent = fits.length ? 'You can make of this' : near[2] ? 'Ideas at the furnace' : near[1] ? 'Ideas at the workbench' : 'Ideas'
  $('#makes').replaceChildren(...(fits.length ? fits : ideas(RECIPES)).map(w => { const ok = enough(w), e = make('button', 'idea' + (ok ? ' ready' : '') + (w === now ? ' held' : ''), pictureOf(w[0])); e.dataset.k = 'm' + w[0]; about(e, called(w), ok ? `Takes ${needs(w)}` : missing(w, own)); e.onclick = () => { if (!fits.length) fill(w); idea = w[0]; drawBag() }; return e }))
  if (at) document.querySelector(`[data-k="${at}"]:not(:disabled)`)?.focus({ focusVisible: false })
}
const TALL = { 3: 1, 4: 1.1, 10: 1.3, 11: 1.1, 12: .8, 13: 0 }, FULL_OF = { 0: 30, 1: 25, 2: 25, 3: 70, 4: 45, 5: 12, 10: 40, 11: 90, 12: 60, 13: 110 }
/** The creature you look at, if it is near and nothing stands in between. */
function beastAhead(far = THING[belt[chosen]]?.tool === 'spear' ? 5.5 : 4.5) {
  const e = eyes(), d = gaze(), wall = along(far, b => b !== ID.water && BLOCK[b].kind === 'cube'); let best = 0, near = Math.min(far, wall ? Math.hypot(...wall.at.map((v, i) => v + .5 - e[i])) + .5 : far)
  for (const [id, o] of beasts) { const k = o.kind & 127, v = [o.at[0] - e[0], o.at[1] + (TALL[k] ?? .7) - e[1], o.at[2] - e[2]], a = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; if (a > 0 && a < near && Math.hypot(...v.map((p, i) => p - d[i] * a)) < (k > 9 || k === 3 ? 1.05 : .75)) { near = a; best = id } } return best
}

// ---- keys and mouse
const lock = () => { const p = canvas.requestPointerLock(); p?.catch?.(() => {}) }, free = () => document.pointerLockElement !== canvas
function begin() { looked = 0; $('#pause').hidden = true }
document.addEventListener('pointerlockchange', () => { if (free()) { keys.clear(); left = false; if (playing && $('#write').hidden && $('#bag').hidden) $('#pause').hidden = false } else { $('#pause').hidden = true; shutBag() } })
canvas.addEventListener('click', () => { if (playing && free()) lock() }); $('#on').onclick = lock; $('#quit').onclick = () => leave(); $('#wide').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}) }; document.addEventListener('fullscreenchange', () => { $('#wide').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen' })
addEventListener('mousemove', e => { if (free() || !me) return; me.yaw = (me.yaw - e.movementX * .0023 * set.mouse) % (Math.PI * 2); me.pitch = clamp(me.pitch - e.movementY * .0023 * set.mouse, -1.54, 1.54) })
addEventListener('mousedown', e => { if (free()) return; if (e.button === 0) { left = true; const b = beastAhead(); if (b) { swing = .1; left = false; wish({ hit: b }) } } if (e.button === 2) build() }); addEventListener('mouseup', e => { if (e.button === 0) left = false }); addEventListener('contextmenu', e => { if (playing) e.preventDefault() })
addEventListener('wheel', e => { if (!free()) { chosen = (chosen + (e.deltaY > 0 ? 1 : 7)) % 8; drawBelt() } }, { passive: true })
addEventListener('keydown', e => {
  if (!playing || e.target === $('#write')) return
  if (e.code === 'KeyT' && !free()) { e.preventDefault(); $('#write').hidden = false; $('#write').focus(); document.exitPointerLock() }
  if (e.code === 'KeyB' || (e.key === 'Escape' && !$('#bag').hidden)) { e.preventDefault(); return $('#bag').hidden ? openBag('bag') : lock() }
  if (!$('#bag').hidden && over && /^Digit[1-8]$/.test(e.code)) return toBelt(over, +e.code[5] - 1)
  if (free()) return; if (e.code === 'KeyF') (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})
  if (/^Digit[1-8]$/.test(e.code)) { chosen = +e.code[5] - 1; drawBelt() } keys.add(e.code); if (e.code === 'Space') e.preventDefault()
}); addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); left = false })
$('#write').onkeydown = e => { if (e.key !== 'Enter' && e.key !== 'Escape') return; const t = e.target.value.trim(); if (e.key === 'Enter' && t) socket.send(JSON.stringify({ say: t })); e.target.value = ''; e.target.hidden = true; if (e.key === 'Enter') lock(); else $('#pause').hidden = false }

// ---- your body
/** How high the highest thing is that you would be stuck in, or -1. */
function hits([x, y, z]) {
  let top = -1; const w = .3, tall = me.boat ? 1.2 : 1.72
  for (let a = Math.floor(x - w); a <= Math.floor(x + w); a++) for (let c = Math.floor(z - w); c <= Math.floor(z + w); c++) for (let b = Math.floor(y) - 1; b <= Math.floor(y + tall); b++) for (const p of stops(get(a, b, c), a, b, c))
    if (x + w > a + p[0] && x - w < a + p[3] && z + w > c + p[2] && z - w < c + p[5] && y + tall > b + p[1] && y < b + p[4] - 1e-6) top = Math.max(top, b + p[4])
  return top
}
/** A boat glides on the water and goes where you look. Space gets you out. */
function row(dt) {
  if (!bag[SAIL] || keys.has('Space')) { me.boat = false; me.speed = [0, 7, 0]; return }
  const go = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? .5 : 0), k = 1 - Math.exp(-dt * 1.5)
  me.speed = [mix(me.speed[0], Math.sin(me.yaw) * go * 9, k), 0, mix(me.speed[2], Math.cos(me.yaw) * go * 9, k)]
  for (const i of [0, 2]) { const to = me.at.slice(); to[i] += me.speed[i] * dt; if (get(to[0] + Math.sign(me.speed[0]) * .4, to[1], to[2] + Math.sign(me.speed[2]) * .4) === ID.water && hits(to) < 0) me.at = to; else me.speed[i] = 0 }
}
function walk(dt) {
  me.dip = (me.dip || 0) * Math.exp(-dt * 14); if (me.boat) return row(dt)
  const climbs = [.1, .9].some(h => get(me.at[0], me.at[1] + h, me.at[2]) === ID.pole)
  const wet = [ID.water, ID.lava].includes(get(me.at[0], me.at[1] + .5, me.at[2])), go = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0), side = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0), l = Math.hypot(go, side) || 1, v = (keys.has('ShiftLeft') ? 6.6 : 4.4) * (wet ? .55 : 1), s = Math.sin(me.yaw), c = Math.cos(me.yaw), k = 1 - Math.exp(-dt * (me.ground ? 14 : wet ? 6 : 4))
  me.speed[0] = mix(me.speed[0], (s * go - c * side) / l * v, k); me.speed[2] = mix(me.speed[2], (c * go + s * side) / l * v, k)
  if (climbs) me.speed[1] = keys.has('Space') || keys.has('KeyW') ? 3.2 : keys.has('ShiftLeft') ? 0 : -2.2; else if (wet) me.speed[1] = mix(me.speed[1], keys.has('Space') ? 3.6 : -1.6, 1 - Math.exp(-dt * 5)); else { me.speed[1] = Math.max(-40, me.speed[1] - 25 * dt); if (me.ground && keys.has('Space')) { me.speed[1] = 8.3; me.ground = false } }
  for (const i of [1, 0, 2]) { const d = me.speed[i] * dt, parts = Math.ceil(Math.abs(d) / .4) || 1; if (i === 1) me.ground = false; for (let n = 0; n < parts; n++) { const to = me.at.slice(); to[i] += d / parts; const top = hits(to); if (top < 0) { me.at = to; continue }
    if (i === 1) { if (d < 0) { me.ground = true; me.at[1] = top; if (hits(me.at) >= 0) me.at[1] = to[1] - d / parts } }
    else { const up = top - me.at[1], high = to.slice(); high[1] = top; if ((me.ground || climbs) && up > 0 && up < .56 && hits(high) < 0) { me.at = high; me.dip += up; continue } if (wet && keys.has('Space')) me.speed[1] = Math.max(me.speed[1], 5.5) }
    me.speed[i] = 0; break } }
  const e = 2046; me.at[0] = clamp(me.at[0], -e, e); me.at[2] = clamp(me.at[2], -e, e)
}
const gaze = () => [Math.sin(me.yaw) * Math.cos(me.pitch), Math.sin(me.pitch), Math.cos(me.yaw) * Math.cos(me.pitch)], eyes = () => [me.at[0], me.at[1] + (me.boat ? 1.25 : 1.6) - (me.dip || 0), me.at[2]]
/** Goes from block to block along the gaze, until `found` says yes. */
function along(far, found) {
  const e = eyes(), d = gaze(), p = e.map(Math.floor), step = d.map(Math.sign), next = d.map((v, i) => v ? ((v > 0 ? p[i] + 1 : p[i]) - e[i]) / v : Infinity), one = d.map(v => Math.abs(1 / v)); let from = null
  for (let n = 0; n < 40; n++) { const b = get(...p); if (b && found(b, p, from, e, d)) return { at: p.slice(), from: from || p.slice(), b }; const i = next[0] < next[1] ? next[0] < next[2] ? 0 : 2 : next[1] < next[2] ? 1 : 2; if (next[i] > far) return null; from = p.slice(); p[i] += step[i]; next[i] += one[i] } return null
}
/** Whether the gaze meets one of the boxes of a shape. */
const meets = (b, p, e, d) => shapeOf(b, nearOf(...p)).some(q => { let near = 0, far = 9; for (let i = 0; i < 3; i++) { const a = (p[i] + q[i] - e[i]) / d[i], c = (p[i] + q[i + 3] - e[i]) / d[i]; near = Math.max(near, Math.min(a, c)); far = Math.min(far, Math.max(a, c)) } return near <= far })
const target = () => along(5.5, (b, p, from, e, d) => b !== ID.water && b !== ID.lava && (BLOCK[b].kind === 'shape' ? meets(b, p, e, d) : from))
const waterAhead = () => { const w = along(6, b => b !== ID.lava && BLOCK[b].kind !== 'cross'); return w?.b === ID.water ? w.at : null }
const tellBlock = ([x, y, z], b) => pack(7, v => { v.setUint8(0, 2); v.setInt16(1, x); v.setUint8(3, y); v.setInt16(4, z); v.setUint8(6, b) })
function dig(dt) { if (!left || !aim) { digs = 0; $('#dig').style.strokeDasharray = '0 100'; return } const k = aim.at.join() + belt[chosen]; if (k !== digAt) { digAt = k; digs = 0; if (!gets(aim.b)) line(`${BLOCK[aim.b].name} needs a ${STUFF[NEEDS[aim.b] - 1]} pick or a better one`) } digs += dt / hard(aim.b); swing = (swing + dt * 9) % (Math.PI * 2); $('#dig').style.strokeDasharray = `${Math.min(100, digs * 100)} 100`; if (digs >= 1) { digs = 0; setBlock(...aim.at, 0); tellBlock(aim.at, 0) } }
const DOORS = new Set([ID.doorA, ID.doorB, ID.doorATop, ID.doorBTop])
let net = null, shot = 0; const arrows = [], bits = []
/** The right mouse button: opens what you look at, or uses what is in your hand. */
function build() {
  const id = belt[chosen], t = THING[id], b = aim?.b, name = BLOCK[b]?.id
  if (me.boat && id === SAIL) { me.boat = false; me.speed = [0, 7, 0]; return }
  const sheepId = beastAhead(4.5), kind = beasts.get(sheepId)?.kind; if (kind === 1 || kind === 2) { swing = .1; return wish({ touch: sheepId }) }
  if (aim && !keys.has('ShiftLeft')) {
    if (b === ID.bench || b === ID.furnace) return openBag(name)
    if (DOORS.has(b) || b === ID.chest || b === ID.bed) return wish({ use: aim.at })
  }
  if (aim && ((t?.tool === 'spade' && (b === ID.turf || b === ID.clay)) || ((id === GRAIN || id === FRUIT) && b === ID.soil))) { swing = .1; return wish({ use: aim.at }) }
  if (t?.tool === 'bow') return shoot()
  if (t?.tool === 'net') { const w = waterAhead(); if (!w) return line('Look at water to cast the net'); if (net) return; swing = .1; net = { at: w, id }; line('The net is in the water. Wait for a fish'); return wish({ fish: w }) }
  if (id === SAIL) { const w = waterAhead(); if (!w) return line('Look at water to set down the boat'); let y = w[1]; while (get(w[0], y + 1, w[2]) === ID.water) y++; if (get(w[0], y + 1, w[2])) return; me.at = [w[0] + .5, y + .76, w[2] + .5]; me.speed = [0, 0, 0]; me.boat = true; keys.delete('Space'); return line('W and S row, the mouse steers, Space gets you out') }
  if (t) { swing = .1; if (t.food) wish({ eat: id }); else if (t.place !== undefined) wish({ wear: id }); return }
  if (!aim || !id) return
  const at = BLOCK[b].kind === 'cross' ? aim.at : aim.from, [x, y, z] = at, put = id === ID.doorA && Math.abs(Math.sin(me.yaw)) > Math.abs(Math.cos(me.yaw)) ? ID.doorB : id
  if (stops(put, x, y, z).some(p => me.at[0] + .3 > x + p[0] && me.at[0] - .3 < x + p[3] && me.at[2] + .3 > z + p[2] && me.at[2] - .3 < z + p[5] && me.at[1] < y + p[4] && me.at[1] + 1.72 > y + p[1])) return
  swing = .1; setBlock(x, y, z, put); if (id === ID.doorA && y < HIGH - 1 && (!get(x, y + 1, z) || BLOCK[get(x, y + 1, z)].kind === 'cross')) setBlock(x, y + 1, z, put + 2); tellBlock(at, put)
}
function shoot() {
  const now = performance.now(); if (now - shot < 800) return; if (!bag[ARROW]) return line('You have no arrows'); shot = now; swing = .1
  const id = beastAhead(45), e = eyes(), d = gaze(), o = beasts.get(id), far = o ? Math.hypot(o.at[0] - e[0], o.at[1] - e[1], o.at[2] - e[2]) : 40
  arrows.push({ from: [e[0] + d[0] * .5, e[1] - .15, e[2] + d[2] * .5], d, yaw: me.yaw, pitch: me.pitch, since: now, till: now + far / 38 * 1000 }); if (id) setTimeout(() => wish({ shoot: id }), far / 38 * 1000)
}

// ---- each picture
const COATS = ['#8e2f35', '#1f6f78', '#5a4a86', '#7a6a2c', '#3f6b44', '#8a5230', '#3d4f7c', '#7d3f66'], HATS = ['#2a2322', '#efe6d4', '#5b4636', '#8a8178'], KINDS = [t => goat(...t), t => sheep(...t), t => sheep(...t, '#a98d70'), t => buffalo(...t), t => horse(...t), t => stork(...t)]
const MONSTERS = [tustu, palciq, kolge, derin]
function drawOthers(dt, now) {
  for (const [all, long] of [[others, 6000], [beasts, 6000]]) for (const [id, o] of all) { if (now - o.heard > long) { o.tag?.remove(); all.delete(id); continue } const k = 1 - Math.exp(-dt * 9), was = o.at.slice(); o.at = o.at.map((v, i) => mix(v, o.to[i], k)); const s = Math.hypot(o.at[0] - was[0], o.at[2] - was[2]) / Math.max(dt, .001); o.go = mix(o.go || 0, s, .2); if (o.go > .25) o.step += dt * (3 + o.go * 1.6); else o.step = 0; let turn = o.yaw - o.face; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); o.face += turn * k }
  for (const [id, o] of others) {
    const held = o.held, digging = o.does & 64; put(...o.at, o.face, () => traveller(now / 1000 + id, { cloak: COATS[id % 8], worn: dress.get(id), hem: id % 2 ? 'rugRed' : 'rugBlue', hat: HATS[id % 4], beard: id % 3 === 0, step: o.step, right: digging ? -1.4 + Math.sin(now * .014) * .6 : held ? -.9 : -.25, hold: THING[held]?.tool ? () => { pitch(1.3); TOOL[THING[held].tool](THING[held].of) } : BLOCK[held]?.kind === 'shape' ? () => { move(0, -.1, .2); size(held === ID.torch || held === ID.lantern ? .8 : .35); shapeModel(held) } : held && held < BLOCK.length ? () => { size(.3); box(0, -.3, .3, 1, 1, 1, '#ffffff', TILES[BLOCK[held].side]) } : undefined }))
    if (o.does & 32) put(...o.at, o.face, () => boat(now / 1000))
    if (!o.tag) { o.tag = document.createElement('span'); tags.append(o.tag) } o.tag.textContent = names.get(id) || ''; const p = onScreen([o.at[0], o.at[1] + 2.35, o.at[2]]); o.tag.hidden = !p || Math.hypot(o.at[0] - me.at[0], o.at[2] - me.at[2]) > 60; if (!o.tag.hidden) o.tag.style.transform = `translate(-50%,-100%) translate(${(p[0] * innerWidth).toFixed(1)}px,${(p[1] * innerHeight).toFixed(1)}px)`
  }
  for (const [id, o] of beasts) { const k = o.kind & 127, t = now / 1000 + id
    const hurt = now - (o.struck ?? -9999), jolt = hurt < 220 ? 1 + Math.sin(hurt / 220 * Math.PI) * .12 : 1
    if (k < 10) put(...o.at, o.face, () => o.kind & 128 ? sheep(now / 1000, o.step, '#a08a78') : KINDS[k]?.([now / 1000 + k, o.step]), jolt)
    else put(...o.at, o.face, () => MONSTERS[k - 10]?.(t, id), [.8, .72, .85, .5][k - 10] * jolt)
    if (hurt < 4000) put(o.at[0], o.at[1] + ([2.6, 1.9, 1.7, 1.3][k - 10] ?? 2), o.at[2], Math.atan2(me.at[0] - o.at[0], me.at[2] - o.at[2]), () => { const p = o.health / FULL_OF[k]; box(0, 0, 0, 1.04, .14, .03, '#1d120e'); box((p - 1) / 2, .02, .02, p, .1, .03, '#c2473c', 'white', .5) }) }
  if (me.boat) { me.face = (me.face ?? me.yaw) + Math.atan2(Math.sin(me.yaw - (me.face ?? me.yaw)), Math.cos(me.yaw - (me.face ?? me.yaw))) * (1 - Math.exp(-dt * 3)); put(...me.at, me.face, () => boat(now / 1000)) }
  for (let i = arrows.length; i--;) { const a = arrows[i]; if (now > a.till) { arrows.splice(i, 1); continue } const k = (now - a.since) / 1000 * 38; put(a.from[0] + a.d[0] * k, a.from[1] + a.d[1] * k, a.from[2] + a.d[2] * k, a.yaw, () => { pitch(-a.pitch); arrowModel() }) }
  for (let i = bits.length; i--;) { const b = bits[i]; if (now > b.till) { bits.splice(i, 1); continue } b.go[1] -= 9 * dt; b.at = b.at.map((v, n) => v + b.go[n] * dt); put(...b.at, now / 90, () => box(0, 0, 0, .16, .16, .16, b.color)) }
  if (net) { if (belt[chosen] !== net.id) net = null; else { let y = net.at[1]; while (get(net.at[0], y + 1, net.at[2]) === ID.water) y++; put(net.at[0] + .5, y + .8 + Math.sin(now * .004) * .04, net.at[2] + .5, now * .0003, () => { for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; box(Math.cos(a) * .5, 0, Math.sin(a) * .5, .12, .12, .12, i % 2 ? '#c79a5b' : '#a04a40') } for (const a of [-.25, 0, .25]) { box(a, .02, 0, .03, .02, .9, '#e6dcc0'); box(0, .02, a, .9, .02, .03, '#e6dcc0') } }) } }
}
function frameOf([x, y, z], b) {
  here = [1, 1]; const l = BLOCK[b]?.kind === 'shape' ? shapeOf(b, nearOf(x, y, z)) : WHOLE, lo = [0, 1, 2].map(i => Math.min(...l.map(p => p[i])) - .012), hi = [3, 4, 5].map(i => Math.max(...l.map(p => p[i])) + .012), w = .02, m = i => (lo[i] + hi[i]) / 2, s = i => hi[i] - lo[i], c = '#1b1411'; push(); move(x, y, z)
  for (const h of [lo[1], hi[1] - w]) { for (const a of [lo[2], hi[2]]) box(m(0), h, a, s(0), w, w, c); for (const a of [lo[0], hi[0]]) box(a, h, m(2), w, w, s(2), c) } for (const a of [lo[0], hi[0]]) for (const d of [lo[2], hi[2]]) box(a, lo[1], d, w, s(1), w, c); pop()
}
function drawHand(now) {
  const e = eyes(), id = belt[chosen], hit = Math.sin(swing), walkBob = me.ground ? Math.hypot(me.speed[0], me.speed[2]) * .0035 : 0, bob = Math.sin(now * .009) * walkBob
  out = hand; here = [Math.max(.12, lit(sky, e[0], e[1], e[2])), lit(glow, e[0], e[1], e[2])]; push(); move(...e); yaw(me.yaw); pitch(-me.pitch)
  if (!$('#bag').hidden && where !== 'bag') { pop(); out = live; return }
  if (!$('#bag').hidden) { const wide = innerWidth / innerHeight, small = innerWidth <= 800, z = small ? 5.2 : 3.05, half = z * Math.tan(.475), b = $('#body2').getBoundingClientRect(); here = [1, .75]; move(-((b.left + b.width / 2) / innerWidth * 2 - 1) * half * wide, small ? .55 : -.92, z); yaw(Math.PI + spun + Math.sin(now * .0006) * .22); traveller(now / 1000, { cloak: COATS[me.id % 8], worn, hem: me.id % 2 ? 'rugRed' : 'rugBlue', hat: HATS[me.id % 4], beard: me.id % 3 === 0 }); pop(); out = live; return }
  if (me.boat) { pop(); out = live; return }
  move(-.34 + bob, -.4 + Math.abs(bob), .6 + Math.max(0, hit) * .14)
  if (THING[id]?.tool === 'spear') { push(); move(.02, -.12, -.1 + Math.max(0, hit) * .35); yaw(-.12); pitch(1.2); size(.5); TOOL.spear(THING[id].of); pop() }
  else if (THING[id]?.tool === 'boat') { push(); move(0, 0, .1); yaw(.7); size(.1); boat(0); pop() }
  else if (THING[id]?.tool) { push(); move(.02, -.1, .1); yaw(THING[id].tool === 'bow' ? -1.1 : -.5); pitch(.25 + hit * .7); roll(.18); size(.5); TOOL[THING[id].tool](THING[id].of); pop() }
  else if (THING[id]) { push(); size(.13); box(0, .4, 0, 1, 1, 1, PAINT[id][0][4], id > 100 && id < 105 ? 'wool' : 'white'); if (id === 100) box(0, 1.4, 0, .3, .3, .3, '#6b7a3c'); pop() }
  else if (BLOCK[id]?.kind === 'shape') { push(); yaw(.6); pitch(hit * .5); const thin = [ID.torch, ID.lantern, ID.pole].includes(id); move(0, thin ? .02 : 0, thin ? .12 : 0); size(thin ? .3 : .24); shapeModel(id); pop() }
  else if (id) { push(); yaw(.6); pitch(hit * .5); size(.2); box(0, 0, 0, 1, 1, 1, '#ffffff', TILES[BLOCK[id].side]); box(0, 1, 0, 1, .01, 1, '#ffffff', TILES[BLOCK[id].top]); pop() }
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
  if (now - sent > 100) { const does = (left && aim ? 64 : 0) | (me.boat ? 32 : 0), held = belt[chosen], turn = Math.round(Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw)) / Math.PI * 127), tilt = Math.round(me.pitch / 1.55 * 127), at = me.at.map(v => Math.round(v * 16)), text = [at, turn, tilt, does, held].join(); if (text !== told || now - sent > 5000) { sent = now; told = text; pack(11, v => { v.setUint8(0, 1); at.forEach((p, i) => v.setInt16(1 + i * 2, p)); v.setInt8(7, turn); v.setInt8(8, tilt); v.setUint8(9, does); v.setUint8(10, held) }) } }
  if (document.hidden) return
  fit()
  const e = eyes(), d = gaze(), under = get(...e) === ID.water, f = clock / day % 1, reach = sight * 16; live.n = haze.n = hand.n = 0; out = live; if (view) drawOthers(dt, now); if (aim && !free()) frameOf(aim.at, aim.b); drawHand(now)
  draw({ day: f, eye: e, target: e.map((v, i) => v + d[i]), fov: 1.15, time: now / 1000, under: under ? .3 + .6 * (f < 2 / 3 ? 1 : .15) : 0, reach: 46, fog: 1.35 / reach, warm: 1.5 })
}
// In the background nothing gets drawn, but the Pi still hears that you are there. After 5 minutes you leave
let gone = 0; setInterval(() => { if (!world || !document.hidden) { gone = 0; return } gone ||= Date.now(); if (Date.now() - gone > 300000) return leave('You were gone for 5 minutes, so you left the world. Your things are safe'); told = ''; const at = me.at.map(v => Math.round(v * 16)); pack(10, v => { v.setUint8(0, 1); at.forEach((p, i) => v.setInt16(1 + i * 2, p)); v.setUint8(9, 0) }) }, 20000)
requestAnimationFrame(frame)
if (renewed) { wanted = JSON.parse(renewed); place = wanted.world; connect() }
