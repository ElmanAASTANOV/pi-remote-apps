'use strict'
// The same numbers and recipes as in src/things.rs
const THING = { 100: { name: 'Pomegranate', food: 18 }, 101: { name: 'Felt hat', place: 0 }, 102: { name: 'Wool cloak', place: 1 }, 103: { name: 'Wool trousers', place: 2 }, 104: { name: 'Felt boots', place: 3 }, 105: { name: 'Handle' }, 106: { name: 'Cord' }, 107: { name: 'Copper bar' }, 108: { name: 'Iron bar' }, 109: { name: 'Steel bar' }, 110: { name: 'Straw' }, 111: { name: 'Grain' }, 112: { name: 'Bread', food: 35 }, 113: { name: 'Pomegranate stew', food: 50 } }
const STUFF = ['slate', 'copper', 'iron', 'steel'], TOOLS = ['pick', 'axe', 'spade'], FASTER = [2.4, 3.4, 5, 8], PLACES = ['Head', 'Shoulders', 'Legs', 'Feet'], STATION = [null, 'bench', 'furnace']
TOOLS.forEach((tool, t) => STUFF.forEach((of, l) => { THING[120 + t * 4 + l] = { name: `${of[0].toUpperCase()}${of.slice(1)} ${tool}`, tool, of, level: l + 1 } }))
// Both come from the Pi when you join
let RECIPES = [], NEEDS = {}
/** Which tool helps with a block. */
const SPADE_FOR = new Set(['turf', 'clay', 'sand', 'salt', 'soil', 'wetMud', 'dryMud']), AXE_FOR = new Set(['juniper', 'poplar', 'planks', 'darkPlanks', 'bench', 'chest', 'juniperLeaf', 'pomLeaf', 'poplarLeaf', 'thatch']), SOFT = new Set(['wool', 'rugRed', 'rugBlue', 'lamp'])
const toolFor = b => { const id = BLOCK[b].id; return BLOCK[b].kind === 'cross' || SOFT.has(id) ? '' : SPADE_FOR.has(id) ? 'spade' : AXE_FOR.has(id) ? 'axe' : 'pick' }
const nameOf = id => THING[id]?.name || BLOCK[id]?.name || 'Something'
// Painted as rectangles on 16 x 16: x, y, width, height, colour
const PAINT = {
  100: [[6, 1, 1, 2, '#6b7a3c'], [8, 1, 1, 2, '#6b7a3c'], [7, 2, 1, 2, '#8a4a34'], [4, 4, 7, 1, '#8f2f35'], [3, 5, 10, 7, '#a33a3c'], [4, 12, 8, 1, '#8f2f35'], [6, 13, 4, 1, '#722730'], [4, 6, 2, 2, '#c4625a'], [9, 7, 3, 4, '#5f1f28'], [10, 8, 1, 1, '#e08a80'], [9, 10, 1, 1, '#e08a80'], [11, 9, 1, 1, '#e08a80']],
  101: [[5, 3, 6, 2, '#4a3d36'], [4, 5, 8, 6, '#3b302b'], [3, 11, 10, 2, '#54463d'], [5, 6, 2, 3, '#5d4e45'], [4, 10, 8, 1, '#b98a4a']],
  102: [[6, 2, 4, 2, '#b98a4a'], [4, 4, 8, 2, '#7a3a3a'], [3, 6, 10, 6, '#6c3136'], [2, 10, 12, 2, '#6c3136'], [2, 12, 12, 1, '#d6c7a4'], [2, 13, 12, 1, '#33415f'], [7, 5, 2, 7, '#54262b']],
  103: [[4, 2, 8, 2, '#b98a4a'], [4, 4, 8, 4, '#3f4a63'], [4, 8, 3, 6, '#3f4a63'], [9, 8, 3, 6, '#3f4a63'], [5, 5, 1, 8, '#54607c']],
  104: [[3, 4, 3, 7, '#6b4a34'], [2, 11, 5, 2, '#6b4a34'], [2, 13, 5, 1, '#3a271c'], [10, 4, 3, 7, '#6b4a34'], [9, 11, 5, 2, '#6b4a34'], [9, 13, 5, 1, '#3a271c'], [3, 4, 3, 1, '#d6c7a4'], [10, 4, 3, 1, '#d6c7a4']] }
const bar = (a, b, c) => [[4, 6, 9, 1, b], [3, 7, 10, 3, a], [2, 10, 11, 2, c], [5, 7, 3, 1, b], [3, 10, 9, 1, a]], SHADE = { slate: ['#5f6d7c', '#8592a0', '#3f4a57'], copper: ['#b8683c', '#dc9468', '#7f4329'], iron: ['#8d8f94', '#c3c5c9', '#5f6166'], steel: ['#7f93a8', '#d0dce8', '#4c5c6e'] }
Object.assign(PAINT, {
  105: [...Array(11)].flatMap((_, i) => [[2 + i, 13 - i, 2, 2, i % 5 === 1 ? '#a04a40' : '#8a5f3a']]), 106: [[4, 3, 8, 2, '#d8c9a4'], [3, 5, 2, 6, '#c3b38c'], [11, 5, 2, 6, '#c3b38c'], [4, 11, 8, 2, '#a8976f'], [6, 6, 4, 1, '#d8c9a4'], [6, 8, 4, 1, '#a8976f'], [12, 11, 2, 3, '#c3b38c']],
  107: bar(...SHADE.copper), 108: bar(...SHADE.iron), 109: bar(...SHADE.steel), 110: [[4, 2, 1, 12, '#c9b070'], [6, 1, 1, 13, '#b89c58'], [8, 2, 1, 12, '#d8c284'], [10, 1, 1, 13, '#c9b070'], [12, 3, 1, 10, '#b89c58'], [3, 7, 11, 2, '#8a4a40']],
  111: [[7, 5, 1, 10, '#a08a4c'], [6, 1, 3, 2, '#e0bd68'], [4, 3, 3, 2, '#d0aa54'], [8, 3, 3, 2, '#e0bd68'], [4, 6, 3, 2, '#d0aa54'], [8, 6, 3, 2, '#e0bd68'], [5, 9, 2, 1, '#d0aa54'], [8, 9, 2, 1, '#e0bd68']],
  112: [[4, 4, 8, 1, '#8a5a2c'], [2, 5, 12, 6, '#c08a48'], [4, 11, 8, 1, '#8a5a2c'], [4, 6, 2, 1, '#e8c88c'], [7, 6, 2, 1, '#e8c88c'], [10, 6, 2, 1, '#e8c88c'], [5, 8, 2, 1, '#e8c88c'], [8, 8, 2, 1, '#e8c88c'], [3, 10, 10, 1, '#9e6c36']],
  113: [[2, 6, 12, 2, '#3a8f8d'], [3, 8, 10, 4, '#2f7678'], [5, 12, 6, 1, '#235a5c'], [3, 5, 10, 2, '#9c4038'], [5, 5, 1, 1, '#e0a090'], [8, 5, 2, 1, '#e0bd68'], [11, 6, 1, 1, '#e0a090'], [3, 9, 10, 1, '#d6c7a4']] })
for (const [id, t] of Object.entries(THING)) if (t.tool) { const [a, b, c] = SHADE[t.of], stick = [...Array(9)].map((_, i) => [2 + i, 13 - i, 2, 2, i === 1 ? '#a04a40' : '#8a5f3a']); PAINT[id] = [...stick, ...(t.tool === 'pick' ? [[4, 1, 6, 2, b], [2, 2, 3, 2, a], [9, 2, 4, 3, a], [12, 4, 2, 4, a], [13, 7, 2, 4, b], [9, 4, 2, 2, c]] : t.tool === 'axe' ? [[7, 1, 4, 3, c], [9, 2, 4, 6, a], [12, 1, 2, 8, b], [8, 4, 2, 2, a]] : [[9, 2, 5, 5, a], [11, 1, 4, 4, b], [8, 5, 3, 3, c], [13, 2, 2, 2, b]])] }
const drawn = (w, h, list, k) => { const c = document.createElement('canvas'); c.width = w * k; c.height = h * k; const x = c.getContext('2d'); for (const [a, b, p, q, f] of list) { x.fillStyle = f; x.fillRect(a * k, b * k, p * k, q * k) } return c }
const pictureOf = id => PAINT[id] ? drawn(16, 16, PAINT[id], 3) : icon(id)

// The rows above the belt: ten signs each, 9 x 9 pixels. A letter is a colour, and an empty sign keeps only its dark shape
const SIGN = {
  flame: [['....a....', '...aa....', '...aba...', '..abba.a.', '.aabbaaa.', '.abbcbba.', '.abcccba.', '.abcccba.', '..abbba..'], { a: '#b8443a', b: '#e08a3c', c: '#f6dc92' }],
  bread: [['..aaaaa..', '.abbbbba.', 'abcbbbcba', 'abbbcbbba', 'abbcbcbba', 'abbbcbbba', 'abcbbbcba', '.abbbbba.', '..aaaaa..'], { a: '#8a5a2c', b: '#cf9a50', c: '#f0d49a' }],
  weave: [['....a....', '...aba...', '..abcba..', '.abcdcba.', 'abcdadcba', '.abcdcba.', '..abcba..', '...aba...', '....a....'], { a: '#d6c7a4', b: '#7c3a40', c: '#c2924e', d: '#3f5278' }],
  bubble: [['..aaaaa..', '.a.....a.', 'a..cc...a', 'a.c.....a', 'a.......a', 'a.......a', 'a......ba', '.a....ba.', '..aaaaa..'], { a: '#8fc4cb', b: '#5d9aa5', c: '#eef8f8' }] }
/** `part` of 100 fills the row from its outer end, so that health and food both shrink towards the middle. */
function drawRow(c, sign, part, mirrored) {
  const [shape, colors] = SIGN[sign], x = c.getContext('2d'); c.width = 105; c.height = 11
  for (let i = 0; i < 10; i++) { const full = clamp(part / 10 - i), wide = part > 0 && i === 0 ? Math.max(2, Math.round(full * 9)) : Math.round(full * 9), at = mirrored ? 9 - i : i, on = (u, v) => shape[v]?.[u] && shape[v][u] !== '.'
    for (let v = -1; v < 10; v++) for (let u = -1; u < 10; u++) { const here = on(u, v), rim = !here && (on(u - 1, v) || on(u + 1, v) || on(u, v - 1) || on(u, v + 1)); if (!here && !rim) continue; x.fillStyle = rim ? '#120d0b' : (mirrored ? 8 - u : u) < wide ? colors[shape[v][u]] : '#3b322d'; x.fillRect(at * 10.5 + 1 + u | 0, v + 1, 1, 1) } }
}
