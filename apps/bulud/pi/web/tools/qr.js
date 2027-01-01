const ROOM = [19, 34, 55, 80, 108];
const EXTRA = [7, 10, 15, 20, 26];
const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i++, x = x << 1 ^ (x > 127 ? 285 : 0)) {
  EXP[i] = x;
  LOG[x] = i;
}
const times = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
function repair(data, n) {
  let poly = [1];
  for (let i = 0; i < n; i++) poly = [...poly, 0].map((c, k) => c ^ times(k ? poly[k - 1] : 0, EXP[i]));
  const rest = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const by = rest[i];
    poly.forEach((c, k) => {
      rest[i + k] ^= times(c, by);
    });
  }
  return rest.slice(data.length);
}
const MASKS = [(x, y) => (x + y) % 2, (_, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = ROOM.findIndex((room2) => bytes.length + 2 <= room2);
  if (v < 0) return null;
  const [room, size] = [ROOM[v], 21 + v * 4];
  const bits = [0, 1, 0, 0];
  const put = (n, long) => {
    for (let i = long - 1; i >= 0; i--) bits.push(n >> i & 1);
  };
  put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let i = 0; bits.length < room * 8; i++) put(i % 2 ? 17 : 236, 8);
  const data = Array.from({ length: room }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(""), 2));
  const all = [...data, ...repair(data, EXTRA[v])].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => b >> i & 1));
  const fixed = Array.from({ length: size }, () => Array(size).fill(null));
  const set = (x, y, on) => {
    if (x >= 0 && y >= 0 && x < size && y < size) fixed[y][x] = on;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
    const far = Math.max(Math.abs(x), Math.abs(y));
    set(cx + x, cy + y, far !== 2 && far !== 4);
  }
  if (v) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(size - 7 + x, size - 7 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  const sign = (mask) => {
    let rest = 8 | mask;
    for (let i = 0; i < 10; i++) rest = rest << 1 ^ (rest >> 9) * 1335;
    const word = ((8 | mask) << 10 | rest) ^ 21522;
    const bit = (i) => (word >> i & 1) === 1;
    for (let i = 0; i < 6; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  const made = MASKS.map((hides, mask) => {
    sign(mask);
    const rows = fixed.map((row) => [...row]);
    let n = 0;
    for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right = 5;
      for (let i = 0; i < size; i++) for (const x of [right, right - 1]) {
        const y = up ? size - 1 - i : i;
        if (rows[y][x] === null) rows[y][x] = (all[n++] ?? 0) === 1 !== (hides(x, y) === 0);
      }
    }
    return rows;
  });
  return made.reduce((best, one) => noise(one) < noise(best) ? one : best);
}
function noise(rows) {
  let sum = 0;
  for (const lines of [rows, rows.map((_, x) => rows.map((row) => row[x]))]) for (const line of lines) for (let i = 1, run = 1; i <= line.length; i++) {
    if (line[i] === line[i - 1]) run++;
    else {
      if (run > 4) sum += run - 2;
      run = 1;
    }
  }
  for (let y = 1; y < rows.length; y++) for (let x = 1; x < rows.length; x++) {
    const c = rows[y][x];
    if (c === rows[y - 1][x] && c === rows[y][x - 1] && c === rows[y - 1][x - 1]) sum += 3;
  }
  return sum;
}
export {
  qr
};
