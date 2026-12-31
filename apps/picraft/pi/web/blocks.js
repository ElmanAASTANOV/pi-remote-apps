'use strict'
// The art of Picraft: each tile is 16 x 16 pixels and painted here by a small rule. Nothing is loaded.
const hash = (x, y, s = 0) => { let h = Math.imul(x | 0, 0x9E3779B1) ^ Math.imul(y | 0, 0x85EBCA77) ^ Math.imul(s | 0, 0xC2B2AE3D); h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12; h = Math.imul(h, 0x297A2D39); h ^= h >>> 15; return (h >>> 0) / 4294967296 }
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }
function noise(x, y, s, wrap = 1 << 20) { const X = Math.floor(x), Y = Math.floor(y), fx = smooth(0, 1, x - X), fy = smooth(0, 1, y - Y), w = v => ((v % wrap) + wrap) % wrap; return mix(mix(hash(w(X), w(Y), s), hash(w(X + 1), w(Y), s), fx), mix(hash(w(X), w(Y + 1), s), hash(w(X + 1), w(Y + 1), s), fx), fy) }
const rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255], NONE = [0, 0, 0, 0]
const pal = (...c) => { const l = c.map(rgb); return v => l[Math.floor(clamp(v, 0, .9999) * l.length)] }
const TILE = {}, painters = []
const tile = (name, paint) => { TILE[name] = painters.length; painters.push(paint) }
const grain = (x, y, s, big = 4) => noise(x / big, y / big, s, 16 / big) * .55 + hash(x, y, s) * .45

const turf = pal('#5c6136', '#686b3b', '#757541', '#817f48', '#8f8a52'), clay = pal('#74382a', '#864431', '#97503a', '#a85f45', '#b87153')
const slate = pal('#3f4c5b', '#4c5a69', '#596877', '#687786', '#7b8995'), lime = pal('#b3a585', '#c3b595', '#d1c4a5', '#dccfb2', '#e7dcc2')
const sand = pal('#b89e6f', '#c4aa7b', '#ceb588', '#d7bf94', '#dfc9a1'), mud = pal('#57504a', '#676058', '#787067', '#898176', '#9a9286')
const wood = pal('#5b3a25', '#6d472d', '#7f5536', '#906342', '#a1724e'), pale = pal('#b59a6c', '#c4aa7b', '#d1b98a', '#dcc698', '#e5d2a8')
tile('white', (x, y) => pal('#d2d2d2', '#e2e2e2', '#eeeeee', '#ffffff')(grain(x, y, 1, 2)))
tile('turf', (x, y) => turf(grain(x, y, 2)))
tile('turfSide', (x, y) => y < 2 ? turf(grain(x, y, 3)) : y === 2 ? turf(.05) : hash(x, 0, 4) < .28 && y < 5 + hash(x, 1, 4) * 6 ? rgb('#c08a62') : clay(grain(x, y, 5) * .8 + ((y >> 2) & 1) * .16))
tile('clay', (x, y) => hash(x >> 1, y >> 1, 9) < .05 ? rgb('#d09a78') : clay(grain(x, y, 6) * .75 + ((y >> 2) & 1) * .2))
tile('slate', (x, y) => { const k = (x + y * 2 + Math.floor(noise(x / 4, y / 4, 7, 4) * 5)) % 11; return k === 0 ? rgb('#2f3a47') : k === 1 ? rgb('#8d9aa5') : slate(grain(x, y, 8)) })
tile('lime', (x, y) => y === 7 || y === 15 || x === (y < 8 ? 10 : 4) ? rgb('#9d8e6e') : y === 0 || y === 8 ? rgb('#efe6cf') : lime(grain(x, y, 10)))
tile('sand', (x, y) => sand(grain(x, y, 11) * .7 + .15 + .16 * Math.sin((y + Math.sin(x * Math.PI / 8) * 1.6) * Math.PI / 2)))
tile('salt', (x, y) => { const k = Math.min(Math.abs(x - 8 - (y > 7 ? 3 : -2)), Math.abs(y - 8)); return k < 1 ? rgb('#c6cedb') : pal('#c3c9d1', '#ced3da', '#d9dce1', '#e4e6e9')(grain(x, y, 12)) })
tile('juniperSide', (x, y) => { const k = (x + Math.floor(Math.sin(y * .8) * 1.2) + 16) % 5; return k === 0 ? rgb('#3a2419') : k === 1 ? rgb('#8d6549') : pal('#573725', '#68442e', '#785138')(hash(x, y >> 2, 13)) })
tile('juniperTop', (x, y) => { const r = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) + hash(x, y, 14) * .5; return r > 6.6 ? rgb('#4a2f20') : (r | 0) % 2 ? rgb('#c08a58') : rgb('#a87344') })
tile('poplarSide', (x, y) => { const e = hash(x >> 2, y >> 2, 15); return e < .2 && (y & 3) === 1 && (x & 3) < 3 ? rgb('#4a4238') : e < .2 && (y & 3) === 2 && (x & 3) === 1 ? rgb('#4a4238') : pal('#ada286', '#bcb195', '#c9bfa4')(grain(x, y, 16)) })
tile('juniperLeaf', (x, y) => hash(x, y, 17) < .13 ? NONE : hash(x, y, 18) < .06 ? rgb('#8fa8cf') : pal('#1f4238', '#2a5344', '#366551', '#46795f')(grain(x, y, 19, 2)))
tile('pomLeaf', (x, y) => hash(x, y, 20) < .14 ? NONE : (x % 8 > 4 && y % 8 > 4) && hash(x >> 3, y >> 3, 21) < .75 ? rgb((x + y) % 3 ? '#c22a33' : '#e8545a') : pal('#4b6a2a', '#5d7f33', '#71953d', '#88aa4c')(grain(x, y, 22, 2)))
tile('poplarLeaf', (x, y) => hash(x, y, 23) < .16 ? NONE : pal('#96611f', '#ad7826', '#c08d32', '#d0a146')(grain(x, y, 24, 2)))
tile('planks', (x, y) => y % 4 === 3 ? rgb('#5d3b24') : x === ((y >> 2) * 5 + 3) % 16 ? rgb('#6b4429') : pal('#94623a', '#a36f44', '#b37d50')(hash(x >> 2, y, 25)))
tile('darkPlanks', (x, y) => x % 4 === 3 ? rgb('#2b1a14') : pal('#4a2d21', '#553528', '#60402f')(hash(x, y >> 2, 26)))
tile('brick', (x, y) => { const r = y / 4 | 0, k = (x + r * 5) % 11; return y % 4 === 3 || k === 0 ? rgb('#8f6b4a') : pal('#c08a5a', '#cb9766', '#d6a574', '#deb284')(hash((x + r * 5) / 11 | 0, r, 27) * .6 + hash(x, y, 28) * .4) })
tile('star', (x, y) => { const a = Math.abs(x - 7.5), b = Math.abs(y - 7.5), s = Math.min(Math.max(a, b) * 1.28, (a + b) * .9); return s < 2 ? rgb('#f3e3b0') : s < 3.4 ? rgb('#1c5f7d') : s < 6 ? rgb(hash(x, y, 29) < .5 ? '#2fb4b4' : '#3cc2bf') : s < 7 ? rgb('#e9f3ea') : rgb(hash(x, y, 30) < .5 ? '#1d7f94' : '#23899c') })
const rug = (field, line, core) => (x, y) => { const d = Math.abs(x - 7.5) + Math.abs(y - 7.5); if (x === 0 || x === 15) return rgb(y % 2 ? '#f0e2c0' : line); return rgb(d < 2 ? '#f0e2c0' : d < 4 ? core : d < 5 ? '#f0e2c0' : d < 7 ? line : d < 8 ? core : (x + y) % 5 === 0 ? core : field) }
tile('rugRed', rug('#9e2430', '#26365e', '#e0a03a')); tile('rugBlue', rug('#23467a', '#a52c34', '#e6b65a'))
tile('carved', (x, y) => { const X = x - 7.5, Y = y - 7.5, r = Math.hypot(X, Y), a = Math.atan2(Y, X), k = (r * 1.1 - a * 3 / Math.PI + 12) % 3; return x === 0 || y === 0 || x === 15 || y === 15 ? rgb('#8d8168') : r > 7 ? rgb('#cbbd9c') : k < 1 ? rgb('#93866a') : k < 1.6 ? rgb('#efe5cb') : rgb('#cdbf9f') })
const crack = (x, y, s) => { let a = 99, b = 99; for (let j = -1; j < 4; j++) for (let i = -1; i < 4; i++) { const d = Math.hypot(x - (i + hash((i + 3) % 3, (j + 3) % 3, s)) * 5.34, y - (j + hash((i + 3) % 3, (j + 3) % 3, s + 1)) * 5.34); if (d < a) { b = a; a = d } else if (d < b) b = d } return b - a }
tile('dryMud', (x, y) => crack(x, y, 31) < .9 ? rgb('#4a433d') : mud(.35 + grain(x, y, 32) * .65))
tile('wetMud', (x, y) => hash(x, y, 33) < .015 ? rgb('#7d776f') : pal('#3d3a37', '#474340', '#514d49', '#5d5853')(grain(x, y, 34)))
tile('burning', (x, y) => { const c = crack(x, y, 35); return c < .7 ? rgb('#ffd45e') : c < 1.5 ? rgb('#ff7a1f') : pal('#2a2024', '#352a2c', '#433536')(grain(x, y, 36)) })
const ore = (a, b, s) => (x, y) => { const v = noise(x / 3.2, y / 3.2, s, 5) + noise(x / 8, y / 8, s + 1, 2) * .3; return v > .88 ? rgb(a) : v > .76 ? rgb(b) : slate(grain(x, y, 8) * .8) }
tile('copper', ore('#f09a5a', '#39a08a', 40)); tile('iron', ore('#e6d2c4', '#a34d33', 44)); tile('ember', ore('#ffe9a0', '#ff9a2e', 47))
// Each mineral lies in the rock in its own way: coal in layers, sulphur in lumps, turquoise in veins, silver in threads, crystal in points
const rock = (x, y) => slate(grain(x, y, 8) * .8)
tile('coal', (x, y) => { const k = (y + Math.floor(Math.sin(x * .7) * 1.4) + 16) % 6; return k < 2 ? rgb('#15161b') : k === 2 ? rgb(hash(x, y, 150) < .3 ? '#59606e' : '#24262e') : rock(x, y) })
tile('sulphur', (x, y) => { for (const [a, b, s] of [[2, 3, 4], [9, 1, 3], [11, 8, 4], [4, 10, 5]]) if (x >= a && x < a + s && y >= b && y < b + s) return rgb(x === a || y === b ? '#efe08a' : x === a + s - 1 || y === b + s - 1 ? '#97852c' : '#cdb743'); return rock(x, y) })
tile('turquoise', (x, y) => { const c = crack(x, y, 152); return c < 1.1 ? rgb('#4fb3a6') : c < 1.9 ? rgb('#2d7f7c') : rock(x, y) })
tile('silver', (x, y) => { const k = (x * 2 - y + 32 + Math.floor(Math.sin(y * .9) * 2)) % 13; return k < 1 ? rgb('#f0f3f6') : k < 2 ? rgb('#a9b3bd') : rock(x, y) })
tile('crystal', (x, y) => { for (const [a, w, h] of [[3, 2, 9], [8, 3, 13], [13, 2, 7]]) { const d = Math.abs(x - a), t = 15 - y; if (d < w && t < h - d * 1.6) return rgb(x < a ? '#cfe3ea' : x === a ? '#f1fafc' : '#8fb0bf') } return rock(x, y) })
tile('lava', (x, y) => { const c = crack(x, y, 155); return c > 2.7 ? rgb('#3a1d1a') : c > 1.9 ? rgb('#7a2a18') : c > .8 ? rgb('#c4501c') : rgb('#e58a34') })
tile('thatch', (x, y) => y % 5 === 4 ? rgb('#8a6d33') : pal('#b8954a', '#c9a75a', '#d9ba6d')(hash(x, y / 5 | 0, 50)))
tile('wool', (x, y) => { const k = Math.hypot(x % 5 - 2, y % 5 - 2); return pal('#e6e2da', '#d8d3ca', '#c6c0b6', '#b2aba0')(k / 3 + hash(x, y, 51) * .2) })
tile('lamp', (x, y) => x < 2 || x > 13 || y < 2 || y > 13 || x === 7 || y === 8 ? rgb('#4a3524') : pal('#ffc75a', '#ffdd86', '#fff0b8')(1 - Math.hypot(x - 7.5, y - 7.5) / 10))
tile('soil', (x, y) => x % 4 === 0 ? rgb('#4b2c20') : pal('#643a29', '#714532', '#7f503a')(grain(x, y, 52, 2)))
tile('chest', (x, y) => y < 2 || y > 13 || x < 2 || x > 13 ? rgb('#4b2c1c') : (x + y) % 6 === 0 || (x - y + 16) % 6 === 0 ? rgb('#e0b04a') : rgb('#a3373a'))
tile('coralPink', (x, y) => hash(x, y, 53) < .2 ? NONE : pal('#b93f6a', '#d65a80', '#ec7d98', '#f8a7b3')(grain(x, y, 54, 2)))
tile('coralGold', (x, y) => hash(x, y, 55) < .2 ? NONE : pal('#c76a1f', '#e0882c', '#f2a744', '#fbc970')(grain(x, y, 56, 2)))
// The workbench: a board with a woven runner, a chisel and shavings. At its sides legs, a shelf and a turquoise drawer
tile('benchTop', (x, y) => { if (x === 0 || y === 0 || x === 15 || y === 15) return rgb('#54341f'); if (y > 5 && y < 10) { const k = (x + (y === 6 || y === 9 ? 0 : 2)) % 4; return rgb(y === 6 || y === 9 ? '#d6c7a4' : k < 2 ? '#7c3a40' : '#3f5278') } if (y === 3 && x > 2 && x < 9) return rgb(x < 6 ? '#8a5a34' : '#9aa6b2'); if (hash(x, y, 170) < .06) return rgb('#e3c793'); return pal('#a87a4c', '#b48556', '#bf9161')(hash(x >> 2, y, 171)) })
tile('benchSide', (x, y) => y < 3 ? pal('#8f6238', '#9d6e42')(hash(x, y, 172)) : y === 3 ? rgb('#3a2416') : x < 3 || x > 12 ? pal('#6d4429', '#7a4e30')(hash(x, y, 173)) : y < 9 ? x === 3 || x === 12 || y === 8 ? rgb('#3a2416') : x > 6 && x < 9 && y === 6 ? rgb('#e0b04a') : rgb(hash(x, y, 174) < .5 ? '#3a8f8d' : '#43a09c') : y === 13 ? rgb('#8f6238') : y > 13 ? rgb('#24170f') : y > 10 && x > 4 && x < 8 ? rgb('#a89c82') : y > 9 && x > 8 && x < 11 ? rgb('#87413a') : rgb('#2c1c13'))
// The furnace: mud brick around an arched mouth with embers, and a round flue on top
tile('furnaceSide', (x, y) => { const d = Math.hypot((x - 7.5) / 4.6, (y - 10) / 5.4), mouth = y > 13 ? false : y > 9 ? x > 2 && x < 13 : d < 1; if (!mouth) { if (y > 13) return rgb(y === 14 ? '#b3a585' : '#8d8168'); if (y <= 13 && (y > 9 ? x === 2 || x === 13 : d < 1.32)) return rgb('#c3b595'); const r = y / 4 | 0; return y % 4 === 3 || (x + r * 5) % 8 === 0 ? rgb('#7d5a40') : pal('#a87450', '#b5815b', '#c08d66')(hash(x, y, 180)) } return y > 11 ? pal('#e07a2a', '#f2a040', '#ffd070')(hash(x, y, 181)) : y > 9 ? pal('#5a2418', '#9c3f1c', '#d8662a')(hash(x, y, 182)) : rgb('#1e1412') })
tile('furnaceTop', (x, y) => { const d = Math.hypot(x - 7.5, y - 7.5); return d < 2.6 ? rgb('#1e1412') : d < 4 ? rgb('#6f5a48') : d < 5.2 ? rgb('#c3b595') : pal('#a87450', '#b5815b', '#c08d66')(grain(x, y, 183)) })
// Plants stand as two crossed pictures
const blades = (n, s, colors, low = 4, tip) => { const p = pal(...colors), g = {}; for (let i = 0; i < n; i++) { let x = 1 + hash(i, 0, s) * 14, lean = (hash(i, 1, s) - .5) * .5; const h = low + hash(i, 2, s) * (15 - low); for (let y = 0; y < h; y++) { g[(x | 0) + ',' + (15 - y)] = tip && y > h - 5 ? tip(i, y) : p(y / h * .8 + hash(i, y, s) * .2); x += lean * y / 9 } } return (x, y) => g[x + ',' + y] || NONE }
tile('tuft', blades(9, 60, ['#5f6535', '#777640', '#918a4d', '#aba05e'], 5)); tile('reed', blades(7, 61, ['#5c7134', '#7f8d3f', '#a9a64f'], 11, (i, y) => rgb(i % 2 ? '#8a5a34' : '#b8b05a')))
tile('wheat', blades(9, 62, ['#9c8a35', '#c8a544', '#e2bd55'], 11, (i, y) => rgb((i + y) % 2 ? '#f3d271' : '#d9a840'))); tile('kelp', blades(6, 63, ['#1f5a45', '#2f7a55', '#5b9c58'], 13))
tile('saffron', blades(6, 64, ['#55702f', '#6f8a3a'], 7, (i, y) => rgb(y % 5 === 2 ? '#ff8a2a' : (i + y) % 2 ? '#8d5bc4' : '#b184e0')))
tile('poppy', blades(5, 65, ['#5d7433', '#7a8f40'], 7, (i, y) => rgb((i + y) % 3 ? '#e23b2e' : '#ff6a4d')))

// For the house, the light and the field
tile('glass', (x, y) => x === 0 || y === 0 || x === 15 || y === 15 ? rgb(hash(x, y, 190) < .5 ? '#a9bdb9' : '#93aaa8') : (x + y === 9 || x + y === 10) && x > 1 && x < 8 ? rgb('#dfeae6') : x + y === 22 && x > 8 && x < 13 ? rgb('#cfdedb') : NONE)
tile('doorLow', (x, y) => x < 2 || x > 13 || y > 13 || y === 0 ? rgb('#4b2c1c') : x === 7 || x === 8 ? rgb('#3a2116') : Math.abs((x < 7 ? x - 4.5 : x - 10.5)) + Math.abs(y - 7) < 3 ? rgb('#8f5c36') : pal('#6d4429', '#7a4e30', '#855738')(hash(x, y >> 2, 191)))
tile('doorHigh', (x, y) => { const d = Math.hypot(x - 7.5, y - 8); return x < 2 || x > 13 || y < 2 ? rgb('#4b2c1c') : d < 4.6 ? (x + y) % 4 === 0 || (x - y + 16) % 4 === 0 ? rgb('#4b2c1c') : rgb('#2e6f78') : d < 5.6 ? rgb('#b98a4a') : y === 14 && x === 12 ? rgb('#d6c7a4') : pal('#6d4429', '#7a4e30', '#855738')(hash(x, y >> 2, 192)) })
tile('bedTop', (x, y) => x === 0 || x === 15 ? rgb('#d6c7a4') : y % 5 === 0 ? rgb('#d6c7a4') : y % 5 === 2 && (x + (y > 7 ? 2 : 0)) % 4 < 2 ? rgb('#b98a4a') : rgb(y % 10 < 5 ? '#6c3136' : '#33415f'))
tile('torchFire', (x, y) => pal('#fff0b8', '#ffd070', '#f2a040')(hash(x >> 1, y >> 1, 193) * .6 + y / 40))
tile('sprout', blades(8, 194, ['#5f7a35', '#789143', '#93a855'], 4)); tile('treelet', (x, y) => y > 8 && (x === 7 || x === 8) ? rgb('#6d472d') : y < 11 && Math.hypot(x - 7.5, (y - 5) * 1.1) + hash(x, y, 195) * 2 < 6 ? pal('#4b6a2a', '#5d7f33', '#71953d')(hash(x, y, 196)) : NONE)

const BLOCK = [null], ID = {}
const block = (id, name, top, side = top, bottom = side, more = {}) => { ID[id] = BLOCK.length; BLOCK.push({ id, name, top: TILE[top], side: TILE[side], bottom: TILE[bottom], kind: 'cube', light: 0, emi: 0, ...more }) }
block('turf', 'Steppe turf', 'turf', 'turfSide', 'clay'); block('clay', 'Red clay', 'clay'); block('slate', 'Slate', 'slate'); block('lime', 'Limestone', 'lime'); block('sand', 'Shore sand', 'sand'); block('salt', 'Salt', 'salt')
block('juniper', 'Juniper', 'juniperTop', 'juniperSide', 'juniperTop'); block('poplar', 'Poplar', 'juniperTop', 'poplarSide', 'juniperTop'); block('planks', 'Planks', 'planks'); block('darkPlanks', 'Dark planks', 'darkPlanks'); block('brick', 'Mud brick', 'brick')
block('star', 'Star tile', 'star'); block('rugRed', 'Red carpet', 'rugRed'); block('rugBlue', 'Blue carpet', 'rugBlue'); block('carved', 'Carved stone', 'carved'); block('dryMud', 'Cracked mud', 'dryMud'); block('wetMud', 'Wet mud', 'wetMud')
block('burning', 'Burning rock', 'burning', 'burning', 'burning', { light: 13, emi: 1 }); block('copper', 'Copper', 'copper'); block('iron', 'Iron', 'iron'); block('ember', 'Emberglass', 'ember', 'ember', 'ember', { light: 9, emi: 1 })
block('coal', 'Coal', 'coal'); block('silver', 'Silver', 'silver'); block('sulphur', 'Sulphur', 'sulphur'); block('turquoise', 'Turquoise', 'turquoise'); block('crystal', 'Rock crystal', 'slate', 'crystal', 'slate'); block('lava', 'Lava', 'lava', 'lava', 'lava', { light: 15, emi: 1.05 })
block('thatch', 'Thatch', 'thatch'); block('wool', 'Wool', 'wool'); block('lamp', 'Lamp', 'lamp', 'lamp', 'lamp', { light: 14, emi: 1 }); block('soil', 'Field', 'soil', 'clay', 'clay'); block('chest', 'Chest', 'darkPlanks', 'chest', 'darkPlanks')
for (const [id, name] of [['juniperLeaf', 'Juniper leaves'], ['pomLeaf', 'Pomegranate leaves'], ['poplarLeaf', 'Poplar leaves'], ['coralPink', 'Pink coral'], ['coralGold', 'Gold coral']]) block(id, name, id, id, id, { kind: 'cut' })
for (const id of ['tuft', 'reed', 'wheat', 'kelp', 'saffron', 'poppy']) block(id, id, id, id, id, { kind: 'cross' })
block('water', 'Sea', 'white', 'white', 'white', { kind: 'water' })
block('bench', 'Workbench', 'benchTop', 'benchSide', 'darkPlanks')
block('furnace', 'Furnace', 'furnaceTop', 'furnaceSide', 'lime', { light: 9, emi: .7 })
// The numbers go on as in src/land.rs. A `shape` does not fill its place
const shaped = (id, name, pic, more) => block(id, name, pic, pic, pic, { kind: 'shape', ...more })
block('glass', 'Glass', 'glass', 'glass', 'glass', { kind: 'cut' })
shaped('doorA', 'Door', 'doorLow'); shaped('doorB', 'Door', 'doorLow'); shaped('doorATop', 'Door', 'doorHigh'); shaped('doorBTop', 'Door', 'doorHigh'); shaped('pole', 'Climbing pole', 'juniperSide'); shaped('fence', 'Fence', 'planks'); shaped('bed', 'Bed', 'bedTop')
shaped('torch', 'Torch', 'juniperSide', { light: 13 }); shaped('lantern', 'Lantern', 'darkPlanks', { light: 14 })
shaped('halfPlanks', 'Half planks', 'planks'); shaped('halfSlate', 'Half slate', 'slate'); shaped('halfBrick', 'Half mud brick', 'brick'); shaped('halfLime', 'Half limestone', 'lime')
block('sprout', 'Young grain', 'sprout', 'sprout', 'sprout', { kind: 'cross' }); block('treelet', 'Young tree', 'treelet', 'treelet', 'treelet', { kind: 'cross' })
const WHOLE = [[0, 0, 0, 1, 1, 1]], HALF = [[0, 0, 0, 1, .5, 1]], EDGE_Z = [[0, 0, 0, 1, 1, .1875]], EDGE_X = [[0, 0, 0, .1875, 1, 1]]
const BED = [[.03, 0, .03, .97, .12, .97, TILE.darkPlanks], [.06, .12, .06, .94, .3, .94, TILE.bedTop], [.14, .3, .1, .86, .4, .36, TILE.wool]]
const TORCH = [[.44, 0, .44, .56, .56, .56], [.41, .5, .41, .59, .72, .59, TILE.torchFire, 1]], LANTERN = [[.3, 0, .3, .7, .08, .7], [.35, .08, .35, .65, .46, .65, TILE.lamp, 1], [.3, .46, .3, .7, .55, .7], [.46, .55, .46, .54, .7, .54]]
const POLE = [[.42, 0, .42, .58, 1, .58], [.2, .18, .45, .8, .27, .55, TILE.planks], [.45, .43, .2, .55, .52, .8, TILE.planks], [.2, .68, .45, .8, .77, .55, TILE.planks]]
/** The boxes of a shape: from, to, picture, own light. A fence reaches out to what stands beside it. */
function shapeOf(id, near) {
  switch (id) {
    case ID.doorA: case ID.doorATop: return EDGE_Z
    case ID.doorB: case ID.doorBTop: return EDGE_X
    case ID.pole: return POLE
    case ID.bed: return BED
    case ID.torch: return TORCH
    case ID.lantern: return LANTERN
    case ID.fence: { const l = [[.375, 0, .375, .625, 1, .625, TILE.juniperSide]]; for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const b = near(a, c); if (b === ID.fence || BLOCK[b]?.kind === 'cube') for (const y of [.36, .74]) l.push(a ? [a > 0 ? .6 : 0, y, .44, a > 0 ? 1 : .4, y + .16, .56] : [.44, y, c > 0 ? .6 : 0, .56, y + .16, c > 0 ? 1 : .4]) } return l }
    default: return HALF
  }
}
