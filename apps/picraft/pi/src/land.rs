//! The land, made from one number. The Pi and the browser both run this file, so they always agree and the land never has to
//! be stored or sent. Only whole numbers in here: fractions could differ between the two.
#![allow(dead_code)] // the browser needs less of it than the Pi

pub const HIGH: usize = 96;
pub const SEA: i32 = 32;
pub const SIZE: usize = 16 * 16 * HIGH;
/// The world ends this many blocks from its middle.
pub const EDGE: i32 = 2048;
pub type Chunk = [u8; SIZE];

/// The numbers of the blocks, in the order of web/blocks.js. They are in every saved world, so they never change.
pub mod block {
    pub const AIR: u8 = 0;
    pub const TURF: u8 = 1;
    pub const CLAY: u8 = 2;
    pub const SLATE: u8 = 3;
    pub const LIME: u8 = 4;
    pub const SAND: u8 = 5;
    pub const SALT: u8 = 6;
    pub const JUNIPER: u8 = 7;
    pub const POPLAR: u8 = 8;
    pub const BURNING: u8 = 18;
    pub const COPPER: u8 = 19;
    pub const IRON: u8 = 20;
    pub const EMBER: u8 = 21;
    pub const COAL: u8 = 22;
    pub const SILVER: u8 = 23;
    pub const SULPHUR: u8 = 24;
    pub const TURQUOISE: u8 = 25;
    pub const CRYSTAL: u8 = 26;
    pub const LAVA: u8 = 27;
    pub const JUNIPER_LEAF: u8 = 33;
    pub const POM_LEAF: u8 = 34;
    pub const POPLAR_LEAF: u8 = 35;
    pub const TUFT: u8 = 38;
    pub const REED: u8 = 39;
    pub const POPPY: u8 = 43;
    pub const WATER: u8 = 44;
    /// The workbench. Blocks from here on came later, so they stand after the water.
    pub const BENCH: u8 = 45;
    pub const FURNACE: u8 = 46;
    pub const GLASS: u8 = 47;
    /// A door is two blocks high. A and B are its two positions, so opening it swaps one for the other.
    pub const DOOR_A: u8 = 48;
    pub const DOOR_B: u8 = 49;
    pub const DOOR_A_TOP: u8 = 50;
    pub const DOOR_B_TOP: u8 = 51;
    pub const POLE: u8 = 52;
    pub const FENCE: u8 = 53;
    pub const BED: u8 = 54;
    pub const TORCH: u8 = 55;
    pub const LANTERN: u8 = 56;
    pub const HALF_PLANKS: u8 = 57;
    pub const HALF_SLATE: u8 = 58;
    pub const HALF_BRICK: u8 = 59;
    pub const HALF_LIME: u8 = 60;
    pub const SPROUT: u8 = 61;
    pub const TREELET: u8 = 62;
    pub const WHEAT: u8 = 40;
    pub const SOIL: u8 = 31;
    pub const CHEST: u8 = 32;
    pub const LAMP: u8 = 30;
    pub const LAST: u8 = 62;
}
use block::*;

/// Nobody can stand in it.
pub fn solid(b: u8) -> bool { (b != AIR && b < TUFT && b != LAVA) || ((BENCH..=LAST).contains(&b) && !matches!(b, POLE | TORCH | LANTERN | SPROUT | TREELET)) }
/// It takes all of its place, so nobody fits in beside it.
pub fn full(b: u8) -> bool { solid(b) && b <= GLASS }
/// Grows on something, and goes when that goes.
pub fn plant(b: u8) -> bool { (TUFT..WATER).contains(&b) || b == SPROUT || b == TREELET }
/// Monsters keep away from it.
pub fn shines(b: u8) -> bool { matches!(b, LAMP | TORCH | LANTERN | FURNACE | BURNING) }
/// Somebody can dig it and carry it.
pub fn loose(b: u8) -> bool { b != AIR && b != LAVA && b != WATER && b <= LAST }
pub fn place(x: i32, y: i32, z: i32) -> usize { ((y as usize) << 8) | ((z as usize & 15) << 4) | (x as usize & 15) }

fn hash(x: i32, y: i32, z: i32, s: u32) -> i32 {
    let mut h = (x as u32).wrapping_mul(0x9E37_79B1) ^ (y as u32).wrapping_mul(0x85EB_CA77) ^ (z as u32).wrapping_mul(0xC2B2_AE3D) ^ s.wrapping_mul(0x27D4_EB2F);
    h ^= h >> 15; h = h.wrapping_mul(0x2C1B_3C6D); h ^= h >> 12; h = h.wrapping_mul(0x297A_2D39); h ^= h >> 15;
    (h & 0xffff) as i32
}
fn ease(t: i32) -> i32 { let t = t as i64; ((t * t * (3 * 65536 - 2 * t)) >> 32) as i32 }
fn mix(a: i32, b: i32, t: i32) -> i32 { a + (((b - a) as i64 * t as i64) >> 16) as i32 }
/// Soft noise from 0 to 65535, with hills `1 << p` blocks apart.
fn flat(x: i32, z: i32, p: u32, s: u32) -> i32 {
    let (cx, cz, m) = (x >> p, z >> p, (1 << p) - 1);
    let (tx, tz) = (ease(((x & m) << 16) >> p), ease(((z & m) << 16) >> p));
    mix(mix(hash(cx, 0, cz, s), hash(cx + 1, 0, cz, s), tx), mix(hash(cx, 0, cz + 1, s), hash(cx + 1, 0, cz + 1, s), tx), tz)
}
/// The same in all three directions, for a whole column at once: it asks for each corner only once.
struct Deep { x: i32, z: i32, p: u32, s: u32, tx: i32, tz: i32, at: i32, low: i32, high: i32 }
impl Deep {
    fn new(x: i32, z: i32, p: u32, s: u32) -> Deep {
        let m = (1 << p) - 1;
        Deep { x: x >> p, z: z >> p, p, s, tx: ease(((x & m) << 16) >> p), tz: ease(((z & m) << 16) >> p), at: i32::MIN, low: 0, high: 0 }
    }
    fn level(&self, y: i32) -> i32 {
        let h = |x, z| hash(self.x + x, y, self.z + z, self.s);
        mix(mix(h(0, 0), h(1, 0), self.tx), mix(h(0, 1), h(1, 1), self.tx), self.tz)
    }
    fn get(&mut self, y: i32) -> i32 {
        let cell = y >> self.p;
        if cell != self.at { self.low = self.level(cell); self.high = self.level(cell + 1); self.at = cell }
        mix(self.low, self.high, ease(((y & ((1 << self.p) - 1)) << 16) >> self.p))
    }
}

/// How high the ground is: the first free block above it, without caves.
pub fn ground(seed: u32, x: i32, z: i32) -> i32 {
    let far = (flat(x, z, 8, seed) * 5 + flat(x, z, 6, seed ^ 11) * 2 + flat(x, z, 4, seed ^ 12) / 2) / 7;
    let e = far - 26_500;
    if e < 0 { return (SEA - 1 + e / 800).max(8) }
    let shore = SEA + (e / 1500).min(5);
    let k = ((e - 6_000).clamp(0, 15_000) << 16) / 15_000;
    let peak = (flat(x, z, 6, seed ^ 13) * 3 + flat(x, z, 4, seed ^ 14)) / 4;
    let hill = mix(0, 6 + ((peak * 44) >> 16), ease(k));
    // the highlands fall in steps of four, with rough edges
    let step = ((hill + 2) / 4) * 4 + ((flat(x, z, 2, seed ^ 15) * 2) >> 16) - 1;
    (shore + if hill > 5 { (hill + step * 3) / 4 } else { hill }).min(HIGH as i32 - 14)
}

fn mineral(seed: u32, x: i32, y: i32, z: i32) -> u8 {
    let (cx, cy, cz) = (x.div_euclid(5), y.div_euclid(4), z.div_euclid(5));
    let kind = hash(cx, cy, cz, seed ^ 21);
    if kind > 13_000 || hash(x, y, z, seed ^ 22) < 26_000 { return SLATE }
    match kind {
        0..4_200 => COAL,
        4_200..6_800 if y < 60 => IRON,
        6_800..9_000 => COPPER,
        9_000..10_000 if y < 34 => SULPHUR,
        10_000..10_900 if y < 40 => TURQUOISE,
        10_900..11_600 if y < 26 => SILVER,
        11_600..12_400 if y < 30 => CRYSTAL,
        12_400..13_000 if y < 20 => EMBER,
        _ => SLATE,
    }
}

/// Which tree stands on this column, if one does.
fn tree(seed: u32, x: i32, z: i32) -> Option<(u8, i32, i32)> {
    let r = hash(x, 0, z, seed ^ 31);
    if r > 1_500 { return None }
    let wood = flat(x, z, 5, seed ^ 32);
    if r > if wood > 38_000 { 1_500 } else { 190 } { return None }
    let y = ground(seed, x, z);
    if !(SEA + 3..=74).contains(&y) { return None }
    let pick = hash(z, 1, x, seed ^ 33);
    let kind = if y > 54 { JUNIPER_LEAF } else if wood > 44_000 { POPLAR_LEAF } else if pick < 32_768 { POM_LEAF } else { JUNIPER_LEAF };
    let r = hash(x, 2, z, seed ^ 34);
    Some((kind, y, match kind { POPLAR_LEAF => 10 + r * 5 / 65_536, POM_LEAF => 3 + r * 2 / 65_536, _ => 6 + r * 4 / 65_536 }))
}
fn leaf(kind: u8, a: i32, i: i32, b: i32, tall: i32, r: i32) -> bool {
    let d = (a * a + b * b) * 16; // all in quarters of a block
    let wide = match kind {
        POPLAR_LEAF => if i < 3 || i > tall + 1 { return false } else if i > tall - 1 { 0 } else if i < 5 || i * 4 > tall * 3 { 4 } else { 6 },
        POM_LEAF => { let c = i - tall; if !(-1..=2).contains(&c) { return false } match c { 0 | 1 => 11, -1 => 9, _ => 6 } }
        _ => if i < 1 || i > tall + 1 { return false } else if i > tall - 1 { 0 } else if i * 5 < tall * 3 { 7 } else { 4 },
    } + ((r * 2) >> 16);
    d <= wide * wide
}

pub fn make(seed: u32, cx: i32, cz: i32, c: &mut Chunk) {
    c.fill(AIR);
    for dz in 0..16 { for dx in 0..16 {
        let (x, z) = (cx * 16 + dx, cz * 16 + dz);
        if x.abs() >= EDGE || z.abs() >= EDGE { for y in 0..SEA { c[place(dx, y, dz)] = WATER } continue }
        let top = ground(seed, x, z);
        let (mut a, mut b, mut wide) = (Deep::new(x, z, 4, seed ^ 41), Deep::new(x, z, 4, seed ^ 42), Deep::new(x, z, 5, seed ^ 43));
        let bend = (flat(x, z, 5, seed ^ 44) * 4) >> 16;
        // caves may open to the sky, but never to the sea
        let roof = if top > SEA + 5 && flat(x, z, 4, seed ^ 45) > 40_000 { top } else { top - 5 };
        for y in 0..top {
            let deep = top - y;
            let hollow = y > 1 && y < roof && {
                let (p, q) = (a.get(y) - 32_768, b.get(y) - 32_768);
                (p.abs() < 4_600 && q.abs() < 4_600) || (y < 40 && wide.get(y) > 47_000)
            };
            c[place(dx, y, dz)] = if hollow { if y < 9 { LAVA } else { AIR } }
                else if top <= SEA + 1 && deep < 5 { SAND }
                else if y == 0 { SLATE }
                else if deep == 1 { if top > 78 { SALT } else { TURF } }
                else if deep < 9 { if (y + bend) % 11 < 2 { LIME } else if y < 54 { CLAY } else { SLATE } }
                else if (y + bend) % 13 < 2 { LIME } else { mineral(seed, x, y, z) };
        }
        for y in top.max(0)..SEA { c[place(dx, y, dz)] = WATER }
        if top > SEA + 1 && c[place(dx, top - 1, dz)] == TURF {
            let r = hash(x, 3, z, seed ^ 46);
            if r < 7_000 { c[place(dx, top, dz)] = TUFT } else if r < 7_500 { c[place(dx, top, dz)] = POPPY }
        } else if top == SEA + 1 && hash(x, 3, z, seed ^ 47) < 5_000 { c[place(dx, top, dz)] = REED }
    } }
    // Trees may reach over from the chunks beside
    for tz in cz * 16 - 3..cz * 16 + 19 { for tx in cx * 16 - 3..cx * 16 + 19 {
        let Some((kind, y, tall)) = tree(seed, tx, tz) else { continue };
        for i in 0..=tall + 2 { for b in -3..=3 { for a in -3..=3 {
            let (x, z) = (tx + a, tz + b);
            if x >> 4 != cx || z >> 4 != cz || y + i >= HIGH as i32 { continue }
            let trunk = a == 0 && b == 0 && i < tall;
            let at = place(x, y + i, z);
            if trunk { c[at] = if kind == POPLAR_LEAF { POPLAR } else { JUNIPER } }
            else if (c[at] == AIR || c[at] >= TUFT) && leaf(kind, a, i, b, tall, hash(x, y + i, z, seed ^ 35)) { c[at] = kind }
        } } }
    } }
}

/// Where everybody begins: open, wild land near the middle, a little above the sea.
pub fn start(seed: u32) -> (i32, i32, i32) {
    for r in 0..120 { for i in -r..=r { for (x, z) in [(i, -r), (i, r), (-r, i), (r, i)] {
        let (x, z) = (x * 8, z * 8);
        let y = ground(seed, x, z);
        let open = || (-4..=4).all(|a| (-4..=4).all(|b| tree(seed, x + a, z + b).is_none()));
        let even = || (-2..=2).all(|a| (ground(seed, x + a, z) - y).abs() < 3 && (ground(seed, x, z + a) - y).abs() < 3);
        // a cave may open here
        if (SEA + 3..SEA + 9).contains(&y) && even() && open() && flat(x, z, 4, seed ^ 45) < 30_000 { return (x, y, z) }
    } } }
    (0, HIGH as i32 - 2, 0)
}
