'use strict'
// What this browser knows of the land around it: loads ahead of you and lets go of what lies behind.
const HIGH = 96, SEA = 32, FACES = [[[1, 0, 0], [0, 0, -1], [0, 1, 0], [1, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0], [0, 0, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1], [0, 1, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1], [0, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0], [1, 0, 0]]], CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]]
class Mesh { constructor(n = 1 << 16) { this.a = new Float32Array(n); this.n = 0 } room(k) { if (this.n + k > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b } } v(...p) { this.a.set(p, this.n); this.n += 16 } get quads() { return this.n / 64 } }
const lands = new Map(), asked = new Set(), sky = 1, glow = 0, spot = (x, z) => x + ',' + z
let sight = 8, worker = null, landReady = false
const landAt = (x, z) => lands.get(spot(Math.floor(x) >> 4, Math.floor(z) >> 4)), cell = (x, y, z) => y << 8 | (z & 15) << 4 | x & 15
const get = (x, y, z) => { x = Math.floor(x); y = Math.floor(y); z = Math.floor(z); if (y < 0) return ID.slate; if (y >= HIGH) return 0; const l = landAt(x, z); return l ? l.blocks[cell(x, y, z)] : ID.slate }
const THROUGH = new Set([0, ID.lava, ID.water, ID.pole, ID.torch, ID.lantern, ID.sprout, ID.treelet]), NOTHING = []
const nearOf = (x, y, z) => (a, c) => get(x + a, y, z + c)
/** The boxes that stop you. Nobody jumps over a fence. */
function stops(b, x, y, z) { if (THROUGH.has(b) || BLOCK[b].kind === 'cross') return NOTHING; if (BLOCK[b].kind !== 'shape') return WHOLE; const l = shapeOf(b, nearOf(x, y, z)); return b === ID.fence ? l.map(p => [p[0], p[1], p[2], p[3], 1.5, p[5]]) : l }
const lit = (which, x, y, z) => { y = Math.floor(y); const l = landAt(x, z)?.light; if (!l || y >= HIGH || y < 0) return which ? 1 : 0; const v = l[cell(Math.floor(x), y, Math.floor(z))]; return (which ? v >> 4 : v & 15) / 15 }
function startLand(seed, ready) {
  landReady = false; worker?.terminate(); for (const l of lands.values()) dropMesh(l); lands.clear(); asked.clear()
  worker = new Worker(document.body.dataset.worker); worker.postMessage({ start: true, seed, blocks: document.body.dataset.blocks, land: document.body.dataset.land })
  worker.onmessage = ({ data: m }) => {
    if (m.ready) { landReady = true; return ready() }
    const k = spot(m.x, m.z)
    if (m.land === true) { asked.delete(k); lands.set(k, { x: m.x, z: m.z, blocks: m.blocks }) }
    else if (m.mesh) { const l = lands.get(k); if (l) { l.light = m.light; l.tall = m.tall; uploadLand(l, m) } }
  }
}
function setBlock(x, y, z, b) { const l = landAt(x, z); if (l) l.blocks[cell(x, y, z)] = b; worker.postMessage({ set: true, x, y, z, b }) }
/** Asks for the nearest missing pieces first, and prefers those you look towards. */
function lookAhead(x, z, turn, ask) {
  const cx = Math.floor(x) >> 4, cz = Math.floor(z) >> 4, dx = Math.sin(turn), dz = Math.cos(turn), miss = [], r = sight + 1
  if (asked.size < 24) { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const k = spot(cx + a, cz + b); if (Math.hypot(a, b) < r + .5 && !lands.has(k) && !asked.has(k)) miss.push([Math.hypot(a, b) - (a * dx + b * dz) * .35, cx + a, cz + b, k]) } miss.sort((p, q) => p[0] - q[0]); const now = miss.slice(0, 24); for (const m of now) asked.add(m[3]); if (now.length) ask(now) }
  const drop = []; for (const [k, l] of lands) if (Math.hypot(l.x - cx, l.z - cz) > r + 2) { drop.push(k); dropMesh(l); lands.delete(k) }
  worker.postMessage({ near: [cx, cz], drop }); return miss.length + asked.size
}
