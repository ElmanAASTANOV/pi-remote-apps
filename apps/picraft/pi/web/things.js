'use strict'
// The same numbers and recipes as in src/things.rs
const THING = { 100: { name: 'Pomegranate', food: 18 }, 101: { name: 'Felt hat', place: 0 }, 102: { name: 'Wool cloak', place: 1 }, 103: { name: 'Wool trousers', place: 2 }, 104: { name: 'Felt boots', place: 3 }, 105: { name: 'Handle' }, 106: { name: 'Cord' }, 107: { name: 'Copper bar' }, 108: { name: 'Iron bar' }, 109: { name: 'Steel bar' }, 110: { name: 'Straw' }, 111: { name: 'Grain' }, 112: { name: 'Bread', food: 35 }, 113: { name: 'Pomegranate stew', food: 50 } }
const STUFF = ['slate', 'copper', 'iron', 'steel'], TOOLS = ['pick', 'axe', 'spade'], FASTER = [2.4, 3.4, 5, 8], PLACES = ['Head', 'Shoulders', 'Legs', 'Feet', 'Shield'], STATION = [null, 'bench', 'furnace']
TOOLS.forEach((tool, t) => STUFF.forEach((of, l) => { THING[120 + t * 4 + l] = { name: `${of[0].toUpperCase()}${of.slice(1)} ${tool}`, tool, of, level: l + 1 } }))
STUFF.forEach((of, l) => { THING[132 + l] = { name: `${of[0].toUpperCase()}${of.slice(1)} spear`, tool: 'spear', of, level: l + 1 } })
Object.assign(THING, { 136: { name: 'Bow', tool: 'bow' }, 137: { name: 'Arrow' }, 138: { name: 'Fishing net', tool: 'net' }, 139: { name: 'Boat', tool: 'boat' }, 140: { name: 'Fish', food: 8 }, 141: { name: 'Grilled fish', food: 40 }, 142: { name: 'Shield', place: 4 }, 151: { name: 'Raw meat', food: 12 }, 152: { name: 'Roast meat', food: 48 } })
for (const [i, of] of [[143, 'Iron'], [147, 'Steel']]) ['helmet', 'coat', 'leggings', 'boots'].forEach((n, place) => { THING[i + place] = { name: `${of} ${n}`, place, of: of.toLowerCase() } })
const GRAIN = 111, FRUIT = 100, ARROW = 137, SAIL = 139
// All three come from the Pi when you join
let RECIPES = [], NEEDS = {}, GUARD = {}
/** Which tool helps with a block. */
const SPADE_FOR = new Set(['turf', 'clay', 'sand', 'salt', 'soil', 'wetMud', 'dryMud']), AXE_FOR = new Set(['juniper', 'poplar', 'planks', 'darkPlanks', 'bench', 'chest', 'juniperLeaf', 'pomLeaf', 'poplarLeaf', 'thatch', 'doorA', 'doorB', 'doorATop', 'doorBTop', 'pole', 'fence', 'halfPlanks']), SOFT = new Set(['wool', 'rugRed', 'rugBlue', 'lamp', 'bed', 'torch', 'lantern', 'glass'])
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
for (const [id, t] of Object.entries(THING)) if (TOOLS.includes(t.tool)) { const [a, b, c] = SHADE[t.of], stick = [...Array(9)].map((_, i) => [2 + i, 13 - i, 2, 2, i === 1 ? '#a04a40' : '#8a5f3a']); PAINT[id] = [...stick, ...(t.tool === 'pick' ? [[4, 1, 6, 2, b], [2, 2, 3, 2, a], [9, 2, 4, 3, a], [12, 4, 2, 4, a], [13, 7, 2, 4, b], [9, 4, 2, 2, c]] : t.tool === 'axe' ? [[7, 1, 4, 3, c], [9, 2, 4, 6, a], [12, 1, 2, 8, b], [8, 4, 2, 2, a]] : [[9, 2, 5, 5, a], [11, 1, 4, 4, b], [8, 5, 3, 3, c], [13, 2, 2, 2, b]])] }
const diagonal = (n, c, d = c) => [...Array(n)].map((_, i) => [2 + i, 13 - i, 2, 2, i % 5 === 1 ? d : c])
STUFF.forEach((of, l) => { const [a, b, c] = SHADE[of]; PAINT[132 + l] = [...diagonal(9, '#8a5f3a', '#a04a40'), [9, 4, 3, 3, c], [10, 2, 4, 4, a], [12, 1, 3, 3, b], [8, 6, 2, 2, '#a04a40'], [10, 7, 1, 3, '#d6c7a4']] })
;[[143, 'iron'], [147, 'steel']].forEach(([i, of]) => { const [a, b, c] = SHADE[of]
  PAINT[i] = [[5, 2, 6, 2, b], [3, 4, 10, 6, a], [3, 10, 3, 4, a], [10, 10, 3, 4, a], [3, 8, 10, 1, c], [7, 8, 2, 4, c], [5, 5, 2, 2, b], [7, 1, 2, 2, '#a04a40']]
  PAINT[i + 1] = [[2, 3, 4, 4, a], [10, 3, 4, 4, a], [4, 4, 8, 9, a], [6, 3, 4, 2, '#d6c7a4'], [4, 7, 8, 1, c], [4, 10, 8, 1, c], [5, 5, 2, 1, b], [9, 5, 2, 1, b], [7, 6, 2, 7, c], [2, 3, 4, 1, b], [10, 3, 4, 1, b]]
  PAINT[i + 2] = [[4, 2, 8, 2, '#a04a40'], [4, 4, 8, 3, a], [4, 7, 3, 7, a], [9, 7, 3, 7, a], [4, 9, 3, 1, c], [9, 9, 3, 1, c], [5, 5, 1, 4, b], [10, 5, 1, 4, b]]
  PAINT[i + 3] = [[3, 4, 3, 7, a], [2, 11, 5, 3, a], [10, 4, 3, 7, a], [9, 11, 5, 3, a], [3, 4, 3, 1, b], [10, 4, 3, 1, b], [2, 13, 5, 1, c], [9, 13, 5, 1, c], [3, 8, 3, 1, c], [10, 8, 3, 1, c]] })
Object.assign(PAINT, {
  136: [[4, 1, 5, 2, '#7a4a2a'], [8, 3, 3, 2, '#7a4a2a'], [10, 5, 2, 6, '#a04a40'], [8, 11, 3, 2, '#7a4a2a'], [4, 13, 5, 2, '#7a4a2a'], [4, 3, 1, 10, '#e6dcc0'], [3, 7, 9, 1, '#b98a4a']],
  137: [...diagonal(10, '#a87a4a'), [11, 1, 4, 2, '#8592a0'], [13, 3, 2, 2, '#5f6d7c'], [1, 11, 3, 2, '#a04a40'], [3, 13, 2, 2, '#d6c7a4']],
  138: [...diagonal(6, '#8a5f3a', '#a04a40'), [7, 1, 7, 1, '#b98a4a'], [6, 2, 1, 7, '#b98a4a'], [14, 2, 1, 7, '#b98a4a'], [7, 9, 7, 1, '#b98a4a'], [8, 2, 1, 7, '#d8c9a4'], [10, 2, 1, 7, '#d8c9a4'], [12, 2, 1, 7, '#d8c9a4'], [7, 4, 7, 1, '#d8c9a4'], [7, 6, 7, 1, '#d8c9a4']],
  139: [[1, 6, 14, 1, '#2f7678'], [1, 7, 14, 2, '#a36f44'], [2, 9, 12, 2, '#7f5536'], [4, 11, 8, 1, '#5b3a25'], [0, 5, 2, 2, '#a36f44'], [14, 5, 2, 2, '#a36f44'], [7, 2, 1, 9, '#8a5f3a'], [6, 11, 3, 3, '#8a5f3a']],
  140: [[4, 5, 7, 6, '#7d8f93'], [2, 6, 10, 4, '#7d8f93'], [4, 9, 7, 2, '#c9ccc0'], [12, 4, 2, 3, '#5d6f74'], [12, 9, 2, 3, '#5d6f74'], [11, 6, 2, 4, '#5d6f74'], [3, 7, 1, 1, '#1a1412'], [6, 6, 1, 3, '#5d6f74'], [6, 3, 3, 2, '#5d6f74']],
  141: [[4, 5, 7, 6, '#a86a38'], [2, 6, 10, 4, '#a86a38'], [4, 9, 7, 2, '#d2a064'], [12, 4, 2, 3, '#7a4424'], [12, 9, 2, 3, '#7a4424'], [11, 6, 2, 4, '#7a4424'], [3, 7, 1, 1, '#1a1412'], [5, 6, 1, 4, '#5b2f1a'], [8, 6, 1, 4, '#5b2f1a'], [6, 3, 3, 2, '#7a4424']],
  151: [[3, 4, 9, 7, '#a8484a'], [2, 6, 11, 4, '#a8484a'], [4, 5, 5, 2, '#c96f6c'], [3, 10, 9, 2, '#d9c3a8'], [2, 8, 2, 3, '#d9c3a8'], [10, 3, 3, 3, '#d9c3a8'], [6, 7, 3, 2, '#d9a59a'], [12, 2, 2, 2, '#efe6d4']],
  152: [[3, 4, 9, 7, '#8a4f2a'], [2, 6, 11, 4, '#8a4f2a'], [4, 5, 5, 2, '#b97843'], [3, 10, 9, 2, '#5f3219'], [5, 6, 1, 5, '#5f3219'], [8, 5, 1, 6, '#5f3219'], [10, 3, 3, 3, '#b97843'], [12, 2, 2, 2, '#efe6d4'], [13, 1, 2, 2, '#efe6d4']],
  142: [[3, 2, 10, 8, '#6c3136'], [4, 10, 8, 2, '#6c3136'], [6, 12, 4, 2, '#6c3136'], [3, 2, 10, 1, '#c3c5c9'], [2, 2, 1, 8, '#8d8f94'], [13, 2, 1, 8, '#8d8f94'], [6, 5, 4, 4, '#b98a4a'], [7, 6, 2, 2, '#c3c5c9'], [4, 4, 1, 1, '#d6c7a4'], [11, 4, 1, 1, '#d6c7a4'], [7, 11, 2, 1, '#d6c7a4']],
  [ID.doorA]: [[4, 0, 8, 16, '#4b2c1c'], [5, 1, 6, 6, '#7a4e30'], [6, 2, 4, 4, '#2e6f78'], [5, 8, 6, 7, '#7a4e30'], [6, 10, 4, 3, '#8f5c36'], [10, 8, 1, 1, '#d6c7a4']],
  [ID.pole]: [[7, 0, 2, 16, '#7f5536'], [3, 2, 10, 1, '#a36f44'], [3, 6, 10, 1, '#a36f44'], [3, 10, 10, 1, '#a36f44'], [3, 14, 10, 1, '#a36f44']],
  [ID.fence]: [[2, 1, 3, 14, '#785138'], [11, 1, 3, 14, '#785138'], [0, 4, 16, 2, '#a36f44'], [0, 9, 16, 2, '#a36f44']],
  [ID.bed]: [[1, 5, 14, 6, '#6c3136'], [1, 7, 14, 1, '#d6c7a4'], [1, 9, 14, 1, '#33415f'], [1, 3, 5, 4, '#e6e2da'], [1, 11, 14, 2, '#4b2c1c'], [1, 13, 2, 2, '#4b2c1c'], [13, 13, 2, 2, '#4b2c1c']],
  [ID.torch]: [[7, 7, 2, 8, '#8a5f3a'], [6, 3, 4, 4, '#f2a040'], [7, 1, 2, 3, '#ffd070'], [7, 4, 2, 2, '#fff0b8']],
  [ID.lantern]: [[7, 0, 2, 2, '#4a3524'], [4, 2, 8, 2, '#4a3524'], [5, 4, 6, 8, '#ffdd86'], [5, 4, 1, 8, '#8a6a3a'], [10, 4, 1, 8, '#8a6a3a'], [7, 6, 2, 4, '#fff0b8'], [4, 12, 8, 2, '#4a3524']] })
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
