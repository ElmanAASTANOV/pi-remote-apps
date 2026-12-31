'use strict'
// Works in the background: makes the land, spreads the light and builds the shapes, so the picture never has to wait.
let make, memory, seed, B
const lands = new Map(), wanted = new Map(), key = (x, z) => x + ',' + z, HIGH = 96, R = 48
onmessage = async ({ data: m }) => {
  if (m.start) {
    importScripts(m.blocks)
    B = BLOCK.map((b) => b && { ...b, cube: b.kind === 'cube', cut: b.kind === 'cut' }); seed = m.seed
    const { instance } = await WebAssembly.instantiateStreaming(fetch(m.land)); make = instance.exports.chunk; memory = instance.exports.memory
    postMessage({ ready: true })
  }
  if (m.land && !m.start) {
    const { x, z, changes } = m, at = make(seed, x, z), c = new Uint8Array(memory.buffer, at, 24576).slice()
    for (let i = 0; i < changes.length; i += 3) c[changes[i] << 8 | changes[i + 1]] = changes[i + 2]
    lands.set(key(x, z), c); postMessage({ land: true, x, z, blocks: c })
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) want(x + a, z + b, 1)
  }
  if (m.set) { const c = lands.get(key(m.x >> 4, m.z >> 4)); if (!c) return; c[m.y << 8 | (m.z & 15) << 4 | m.x & 15] = m.b; const cx = m.x >> 4, cz = m.z >> 4; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const edge = (!a || (a < 0 ? (m.x & 15) < 1 : (m.x & 15) > 14)) && (!b || (b < 0 ? (m.z & 15) < 1 : (m.z & 15) > 14)); want(cx + a, cz + b, edge ? 3 : 2) } }
  if (m.drop) for (const k of m.drop) { lands.delete(k); wanted.delete(k) }
  if (m.near) here = m.near
}
let here = [0, 0], busy = false
function want(x, z, how) { const k = key(x, z), old = wanted.get(k); if (!old || old[2] < how) wanted.set(k, [x, z, how]); if (!busy) { busy = true; setTimeout(work) } }
const whole = (x, z) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (!lands.has(key(x + a, z + b))) return false; return true }
function work() {
  let best = null, value = Infinity
  for (const [k, w] of wanted) { if (!whole(w[0], w[1])) continue; const v = Math.hypot(w[0] - here[0], w[1] - here[1]) - w[2] * 100; if (v < value) { value = v; best = k } }
  if (!best) { busy = false; return }
  const [x, z] = wanted.get(best); wanted.delete(best); build(x, z); setTimeout(work)
}
const vox = new Uint8Array(R * R * HIGH), sky = new Uint8Array(R * R * HIGH), glow = new Uint8Array(R * R * HIGH), list = new Int32Array(R * R * HIGH * 2), at = (x, y, z) => (y * R + z) * R + x
const FACES = [[[1, 0, 0], [0, 0, -1], [0, 1, 0], [1, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0], [0, 0, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1], [0, 1, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1], [0, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0], [1, 0, 0]]], CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]], STEP = [1, -1, R, -R, R * R, -R * R]
function spread(f, n) { for (let i = 0; i < n; i++) { const c = list[i], l = f[c] - 1; if (l < 1) continue; const x = c % R, z = (c / R | 0) % R; for (let k = 0; k < 6; k++) { if ((k === 0 && x === R - 1) || (k === 1 && !x) || (k === 2 && z === R - 1) || (k === 3 && !z)) continue; const j = c + STEP[k]; if (j < 0 || j >= f.length || f[j] >= l) continue; const b = vox[j]; if (b && B[b].cube) continue; f[j] = l; if (n < list.length) list[n++] = j } } }
let buf = new ArrayBuffer(1 << 20), s16 = new Int16Array(buf), u8 = new Uint8Array(buf), n = 0
/** 16 bytes: place in 1/256 of a block, tile, then picture in 1/16, side, corner, sky, glow, own light. */
function v(x, y, z, t, u, w, side, ao, s, g, e) { if ((n + 1) * 16 > buf.byteLength) { const b = new ArrayBuffer(buf.byteLength * 2); new Uint8Array(b).set(u8); buf = b; s16 = new Int16Array(b); u8 = new Uint8Array(b) } const i = n * 8, j = n * 16; s16[i] = x * 256; s16[i + 1] = y * 256; s16[i + 2] = z * 256; s16[i + 3] = t; u8[j + 8] = u * 16; u8[j + 9] = w * 16; u8[j + 10] = side; u8[j + 11] = ao; u8[j + 12] = s; u8[j + 13] = g; u8[j + 14] = e; n++ }
function build(cx, cz) {
  for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) { const c = lands.get(key(cx + a - 1, cz + b - 1)); for (let y = 0; y < HIGH; y++) for (let z = 0; z < 16; z++) { const from = y << 8 | z << 4; vox.set(c.subarray(from, from + 16), at(a * 16, y, b * 16 + z)) } }
  sky.fill(0); glow.fill(0); let m = 0
  for (let z = 0; z < R; z++) for (let x = 0; x < R; x++) { let l = 15; for (let y = HIGH - 1; y >= 0 && l > 0; y--) { const i = at(x, y, z), b = vox[i]; if (b) { if (B[b].cube) break; if (B[b].cut) l -= 2; else if (B[b].kind === 'water') l -= .7 } sky[i] = Math.max(0, l) } }
  for (let i = 0; i < sky.length; i++) { const l = sky[i] - 1; if (l < 1) continue; const x = i % R, z = (i / R | 0) % R; const low = j => sky[j] < l && !(vox[j] && B[vox[j]].cube); if ((x && low(i - 1)) || (x < R - 1 && low(i + 1)) || (z && low(i - R)) || (z < R - 1 && low(i + R)) || (i >= R * R && low(i - R * R))) list[m++] = i }
  spread(sky, m); m = 0
  for (let i = 0; i < vox.length; i++) { const l = vox[i] && B[vox[i]].light; if (l) { glow[i] = l; list[m++] = i } } spread(glow, m)
  const light = new Uint8Array(24576); for (let y = 0; y < HIGH; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) { const i = at(x + 16, y, z + 16); light[y << 8 | z << 4 | x] = sky[i] << 4 | glow[i] }
  n = 0; const cube = (x, y, z) => { if (y < 0) return true; if (y >= HIGH) return false; const b = vox[at(x, y, z)]; return b && B[b].cube }
  let tall = 0
  for (let y = 0; y < HIGH; y++) for (let z = 16; z < 32; z++) for (let x = 16; x < 32; x++) {
    const id = vox[at(x, y, z)]; if (!id) continue; const b = B[id], X = x - 16, Z = z - 16; tall = y + 1
    if (b.kind === 'water') continue
    if (b.kind === 'cross') { const s = sky[at(x, y, z)] * 17, g = glow[at(x, y, z)] * 17, q = cx * 16 + X, r = cz * 16 + Z, o = (hash(q, r, 99) - .5) * .3, p = (hash(r, q, 99) - .5) * .3; for (const [ax, az, bx, bz] of [[.15, .15, .85, .85], [.15, .85, .85, .15]]) for (const [u, w] of CORNERS) v(X + o + mix(ax, bx, u), y + w, Z + p + mix(az, bz, u), b.side, u, 1 - w, 2, 140 + w * 115, s, g, 0); continue }
    if (b.kind === 'shape') {
      const s = sky[at(x, y, z)] * 17, g = glow[at(x, y, z)] * 17
      for (const p of shapeOf(id, (a, c) => vox[at(x + a, y, z + c)])) for (let f = 0; f < 6; f++) {
        const [, u, w, o] = FACES[f]; if (f === 3 && !p[1] && cube(x, y - 1, z)) continue
        for (const [i, j] of CORNERS) { const q = [0, 1, 2].map(k => p[k] + (p[k + 3] - p[k]) * (o[k] + u[k] * i + w[k] * j)); v(X + q[0], y + q[1], Z + q[2], p[6] ?? b.side, u[0] ? q[0] : q[2], f === 2 || f === 3 ? q[2] : 1 - q[1], f, f === 2 ? 255 : f === 3 ? 170 : 225, s, g, (p[7] || 0) * 100) }
      }
      continue
    }
    for (let f = 0; f < 6; f++) {
      const [d, u, w, o] = FACES[f], px = x + d[0], py = y + d[1], pz = z + d[2]; if (py < 0) continue
      const q = py < HIGH ? vox[at(px, py, pz)] : 0; if (q && (B[q].cube || (q === id && b.cut && f % 2))) continue
      const c = CORNERS.map(([i, j]) => { const a = i * 2 - 1, e = j * 2 - 1; let s = 0, g = 0, k = 0, shut = 0, sides = 0; for (let t = 0; t < 4; t++) { const g1 = t & 1 ? a : 0, g2 = t & 2 ? e : 0, x1 = px + u[0] * g1 + w[0] * g2, y1 = py + u[1] * g1 + w[1] * g2, z1 = pz + u[2] * g1 + w[2] * g2; if (cube(x1, y1, z1)) { shut++; if (t === 1 || t === 2) sides++ } else { s += y1 < HIGH ? sky[at(x1, y1, z1)] : 15; g += y1 < HIGH ? glow[at(x1, y1, z1)] : 0; k++ } } return [i, j, sides === 2 ? 102 : 255 - shut * 51, k ? s / k * 17 : 0, k ? g / k * 17 : 0] })
      const turn = c[0][2] + c[2][2] < c[1][2] + c[3][2] ? 1 : 0, t = f === 2 ? b.top : f === 3 ? b.bottom : b.side
      for (let k = 0; k < 4; k++) { const [i, j, ao, s, g] = c[(k + turn) % 4]; v(X + o[0] + u[0] * i + w[0] * j, y + o[1] + u[1] * i + w[1] * j, Z + o[2] + u[2] * i + w[2] * j, t, i, 1 - j, f, ao, s, g, b.emi * 100) }
    }
  }
  const land = n, deep = (x, z, y) => { let d = 0; while (y - d >= 0 && B[vox[at(x, y - d, z)]]?.kind === 'water' && d < 15) d++; return d }
  for (let y = 0; y < HIGH; y++) for (let z = 16; z < 32; z++) for (let x = 16; x < 32; x++) { if (B[vox[at(x, y, z)]]?.kind !== 'water') continue
    const above = vox[at(x, y + 1, z)], s = sky[at(x, y + 1, z)] * 17, g = glow[at(x, y + 1, z)] * 17
    if (B[above]?.kind !== 'water' && !(above && B[above].cube)) for (const [i, j] of CORNERS) { const X = x + i, Z = z + 1 - j, d = (deep(X, Z, y) + deep(X - 1, Z, y) + deep(X, Z - 1, y) + deep(X - 1, Z - 1, y)) / 4; v(X - 16, y + .86, Z - 16, 0, i, j, 2, d * 17, s, g, 0) } }
  const out = buf.slice(0, n * 16); postMessage({ mesh: true, x: cx, z: cz, data: out, land: land / 4, water: (n - land) / 4, tall, light }, [out, light.buffer])
}
