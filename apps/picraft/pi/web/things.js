'use strict'
// The same numbers and recipes as in src/things.rs
const THING = { 100: { name: 'Pomegranate', food: 18, note: 'Fills 18' }, 101: { name: 'Felt hat', place: 0 }, 102: { name: 'Wool cloak', place: 1 }, 103: { name: 'Wool trousers', place: 2 }, 104: { name: 'Felt boots', place: 3 } }
const PLACES = ['Head', 'Shoulders', 'Legs', 'Feet'], RECIPES = [[101, 1, { 29: 2 }], [102, 1, { 29: 5 }], [103, 1, { 29: 4 }], [104, 1, { 29: 2 }], [9, 4, { 7: 1 }], [9, 4, { 8: 1 }], [11, 2, { 2: 2 }]]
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
/** You from the front, in what you wear. */
function figure(worn, coat) {
  const [hat, cloak, legs, boots] = worn, skin = '#c08a66', linen = '#cfc4aa', l = [[8, 5, 8, 8, skin], [9, 8, 2, 1, '#2a1d18'], [13, 8, 2, 1, '#2a1d18'], [9, 7, 2, 1, '#4a342a'], [13, 7, 2, 1, '#4a342a'], [11, 9, 2, 2, '#ab7655'], [10, 11, 4, 1, '#8c5a44']]
  l.push([7, 13, 10, 12, linen], [4, 14, 3, 10, linen], [17, 14, 3, 10, linen], [4, 24, 3, 2, skin], [17, 24, 3, 2, skin], [7, 23, 10, 2, coat], [11, 13, 2, 5, '#b3a78d'])
  l.push([8, 25, 3, 11, legs ? '#3f4a63' : '#a89c82'], [13, 25, 3, 11, legs ? '#3f4a63' : '#a89c82']); if (legs) l.push([8, 26, 1, 9, '#54607c'], [13, 26, 1, 9, '#54607c'])
  l.push(...(boots ? [[7, 32, 4, 6, '#6b4a34'], [13, 32, 4, 6, '#6b4a34'], [7, 32, 4, 1, '#d6c7a4'], [13, 32, 4, 1, '#d6c7a4']] : [[8, 36, 3, 2, skin], [13, 36, 3, 2, skin]]))
  if (cloak) l.push([4, 13, 16, 4, coat], [3, 16, 4, 9, coat], [17, 16, 4, 9, coat], [5, 25, 2, 6, coat], [17, 25, 2, 6, coat], [3, 24, 4, 1, '#d6c7a4'], [17, 24, 4, 1, '#d6c7a4'], [5, 31, 2, 1, '#d6c7a4'], [17, 31, 2, 1, '#d6c7a4'], [9, 13, 6, 2, '#b98a4a'])
  l.push(...(hat ? [[7, 0, 10, 6, '#3b302b'], [8, 1, 2, 3, '#5d4e45'], [7, 5, 10, 1, '#b98a4a']] : [[8, 3, 8, 3, '#3a271c'], [7, 4, 1, 5, '#3a271c'], [16, 4, 1, 5, '#3a271c']])); return drawn(24, 38, l, 6)
}
