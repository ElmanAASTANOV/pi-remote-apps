'use strict'
// The same numbers and recipes as in src/things.rs
const THING = { 100: { name: 'Pomegranate', food: 18, note: 'Fills 18' }, 101: { name: 'Felt hat', place: 0 }, 102: { name: 'Wool cloak', place: 1 }, 103: { name: 'Wool trousers', place: 2 }, 104: { name: 'Felt boots', place: 3 } }
const PLACES = ['Head', 'Shoulders', 'Legs', 'Feet'], RECIPES = [[101, 1, { 29: 2 }], [102, 1, { 29: 5 }], [103, 1, { 29: 4 }], [104, 1, { 29: 2 }], [9, 4, { 7: 1 }], [9, 4, { 8: 1 }], [11, 2, { 2: 2 }], [45, 1, { 7: 4 }], [45, 1, { 8: 4 }], [13, 3, { 29: 3 }, 1], [14, 3, { 29: 3, 25: 1 }, 1], [30, 2, { 21: 1, 9: 1 }, 1], [12, 4, { 25: 1, 2: 2 }, 1], [15, 2, { 4: 2 }, 1]]
const nameOf = id => THING[id]?.name || BLOCK[id]?.name || 'Something'
// Painted as rectangles on 16 x 16: x, y, width, height, colour
const PAINT = {
  100: [[6, 1, 1, 2, '#6b7a3c'], [8, 1, 1, 2, '#6b7a3c'], [7, 2, 1, 2, '#8a4a34'], [4, 4, 7, 1, '#8f2f35'], [3, 5, 10, 7, '#a33a3c'], [4, 12, 8, 1, '#8f2f35'], [6, 13, 4, 1, '#722730'], [4, 6, 2, 2, '#c4625a'], [9, 7, 3, 4, '#5f1f28'], [10, 8, 1, 1, '#e08a80'], [9, 10, 1, 1, '#e08a80'], [11, 9, 1, 1, '#e08a80']],
  101: [[5, 3, 6, 2, '#4a3d36'], [4, 5, 8, 6, '#3b302b'], [3, 11, 10, 2, '#54463d'], [5, 6, 2, 3, '#5d4e45'], [4, 10, 8, 1, '#b98a4a']],
  102: [[6, 2, 4, 2, '#b98a4a'], [4, 4, 8, 2, '#7a3a3a'], [3, 6, 10, 6, '#6c3136'], [2, 10, 12, 2, '#6c3136'], [2, 12, 12, 1, '#d6c7a4'], [2, 13, 12, 1, '#33415f'], [7, 5, 2, 7, '#54262b']],
  103: [[4, 2, 8, 2, '#b98a4a'], [4, 4, 8, 4, '#3f4a63'], [4, 8, 3, 6, '#3f4a63'], [9, 8, 3, 6, '#3f4a63'], [5, 5, 1, 8, '#54607c']],
  104: [[3, 4, 3, 7, '#6b4a34'], [2, 11, 5, 2, '#6b4a34'], [2, 13, 5, 1, '#3a271c'], [10, 4, 3, 7, '#6b4a34'], [9, 11, 5, 2, '#6b4a34'], [9, 13, 5, 1, '#3a271c'], [3, 4, 3, 1, '#d6c7a4'], [10, 4, 3, 1, '#d6c7a4']] }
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
