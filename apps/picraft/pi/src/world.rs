//! One world while somebody plays in it: what players changed, who is there, the animals and the time. The land itself comes
//! from land.rs, so the memory card holds only the changes, six bytes each, one after the other.
use crate::{land::{self, Chunk, EDGE, HIGH, SEA, block, loose, place, solid}, line::Line, things};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
};

/// Steps of the world in a second.
pub const PACE: u32 = 10;
const SAVE_EVERY: u32 = 30 * PACE;
/// Seconds: 20 minutes of light and 10 of dark.
pub const DAY: f64 = 1800.0;
/// Blocks. Whoever is further away is not drawn, so nobody hears of them.
const SIGHT: f32 = 170.0;
const REACH: f32 = 7.5;
/// The land that creatures walk on, 24 KB each.
const MOST_CHUNKS: usize = 64;
const MOST_ANIMALS: usize = 40;
const KINDS: u8 = 6;

#[derive(Clone, Serialize, Deserialize)]
pub struct About { pub name: String, pub seed: u32, #[serde(default)] pub clock: f64 }

/// What is kept of a player.
#[derive(Clone, Serialize, Deserialize)]
pub struct Kept { pub name: String, pub at: Option<[f32; 3]>, #[serde(default)] pub turn: [i8; 2], #[serde(default)] pub bag: BTreeMap<u8, u32>, #[serde(default = "full")] pub health: f32, #[serde(default = "full")] pub food: f32, #[serde(default)] pub worn: [u8; 4] }
fn full() -> f32 { 100.0 }

pub struct Player { pub id: u16, pub kept: Kept, /** With it the same browser may come back at once. */ pub ticket: String, file: PathBuf, line: Arc<Line>, at: [f32; 3], turn: [i8; 2], does: u8, /** What is in the hand. */ held: u8, moved: bool, dirty: bool, /** The highest point since the feet last touched something. */ peak: f32, air: f32, /** What the browser shows now. */ told: [u8; 3] }
struct Animal { id: u16, kind: u8, at: [f32; 3], way: u8, walks: u16, moved: bool, /** A sheep has no wool until this step. */ bare: u32 }

pub struct World {
    folder: PathBuf, pub about: About, start: (i32, i32, i32),
    changes: HashMap<(i16, i16), Vec<(u16, u8)>>, log: File, unsaved: Vec<u8>,
    near: HashMap<(i32, i32), (Box<Chunk>, u32)>,
    pub players: Vec<Player>, animals: Vec<Animal>, flows: VecDeque<(i32, i32, i32)>,
    ticks: u32, last: u16, dice: u32,
}

/// 16 steps for each block, so all of the world fits into two bytes.
fn small(v: f32) -> [u8; 2] { ((v * 16.0) as i32).clamp(-32_768, 32_767).to_be_bytes()[2..].try_into().unwrap() }
fn far(a: &[f32; 3], b: &[f32; 3]) -> f32 { (a[0] - b[0]).abs().max((a[2] - b[2]).abs()) }

pub fn write_whole(at: &Path, body: &[u8]) -> Result<()> {
    let part = at.with_extension("part");
    let mut f = File::create(&part)?;
    f.write_all(body)?;
    f.sync_all()?;
    fs::rename(&part, at).with_context(|| format!("cannot keep {}", at.display()))
}

impl World {
    pub fn open(folder: &Path, about: About) -> Result<World> {
        let at = folder.join("changes");
        let old = fs::read(&at).unwrap_or_default();
        let mut changes: HashMap<_, Vec<(u16, u8)>> = HashMap::new();
        for c in old.as_chunks::<6>().0 {
            let (x, z) = (i16::from_be_bytes([c[0], c[1]]) as i32, i16::from_be_bytes([c[3], c[4]]) as i32);
            if (c[2] as usize) < HIGH && c[5] <= block::LAST { note(&mut changes, x, c[2] as i32, z, c[5]) }
        }
        let many: usize = changes.values().map(Vec::len).sum();
        // A block that changed often is in there often. A power cut may also have left half an entry.
        if !old.len().is_multiple_of(6) || old.len() / 6 > many * 2 + 1000 {
            let mut body = Vec::with_capacity(many * 6);
            for ((cx, cz), list) in &changes { for (p, b) in list { body.extend(entry(*cx as i32 * 16 + (p & 15) as i32, (p >> 8) as i32, *cz as i32 * 16 + (p >> 4 & 15) as i32, *b)) } }
            write_whole(&at, &body)?;
        }
        for list in changes.values_mut() { list.shrink_to_fit() }
        let log = OpenOptions::new().create(true).append(true).open(&at).with_context(|| format!("cannot open {}", at.display()))?;
        let dice = about.seed | 1;
        Ok(World { start: land::start(about.seed), folder: folder.into(), about, changes, log, unsaved: Vec::new(), near: HashMap::new(), players: Vec::new(), animals: Vec::new(), flows: VecDeque::new(), ticks: 0, last: 0, dice })
    }

    fn roll(&mut self, n: u32) -> u32 { self.dice ^= self.dice << 13; self.dice ^= self.dice >> 17; self.dice ^= self.dice << 5; self.dice % n }

    fn chunk(&mut self, cx: i32, cz: i32) -> &mut Chunk {
        if !self.near.contains_key(&(cx, cz)) {
            if self.near.len() >= MOST_CHUNKS + self.players.len() * 2 && let Some(old) = self.near.iter().min_by_key(|(_, c)| c.1).map(|(k, _)| *k) { self.near.remove(&old); }
            let mut c: Box<Chunk> = vec![0; land::SIZE].into_boxed_slice().try_into().unwrap();
            land::make(self.about.seed, cx, cz, &mut c);
            for (p, b) in self.changes.get(&(cx as i16, cz as i16)).into_iter().flatten() { c[*p as usize] = *b }
            self.near.insert((cx, cz), (c, 0));
        }
        let c = self.near.get_mut(&(cx, cz)).unwrap();
        c.1 = self.ticks;
        &mut c.0
    }
    pub fn get(&mut self, x: i32, y: i32, z: i32) -> u8 {
        if y < 0 { return block::SLATE } else if y >= HIGH as i32 { return block::AIR }
        self.chunk(x >> 4, z >> 4)[place(x, y, z)]
    }
    fn set(&mut self, x: i32, y: i32, z: i32, b: u8) {
        self.chunk(x >> 4, z >> 4)[place(x, y, z)] = b;
        note(&mut self.changes, x, y, z, b);
        self.unsaved.extend(entry(x, y, z, b));
        let mut news = vec![2];
        news.extend(entry(x, y, z, b));
        let at = [x as f32, 0.0, z as f32];
        for p in &self.players { if far(&p.at, &at) < SIGHT + 30.0 { p.line.bytes(&news) } }
    }

    pub fn names(&self) -> Vec<&str> { self.players.iter().map(|p| p.kept.name.as_str()).collect() }
    fn tell(&self, what: serde_json::Value) { let text = what.to_string(); for p in &self.players { p.line.text(&text) } }

    pub fn join(&mut self, kept: Kept, file: PathBuf, ticket: String, line: Arc<Line>) -> u16 {
        loop { self.last = self.last.wrapping_add(1).max(1); if !self.players.iter().any(|p| p.id == self.last) { break } }
        let id = self.last;
        let (x, y, z) = self.start;
        let mut at = kept.at.unwrap_or([x as f32 + 0.5, y as f32, z as f32 + 0.5]);
        // somebody may have built there in the meantime
        while at[1] < HIGH as f32 && (0..2).any(|h| solid(self.get(at[0].floor() as i32, at[1].floor() as i32 + h, at[2].floor() as i32))) { at[1] = at[1].floor() + 1.0 }
        let who: Vec<_> = self.players.iter().map(|p| json!([p.id, p.kept.name, p.kept.worn])).collect();
        line.text(&json!({ "hello": { "version": crate::server::VERSION, "id": id, "ticket": ticket, "world": self.about.name, "seed": self.about.seed, "at": at, "turn": kept.turn, "book": things::for_page(), "bag": kept.bag, "worn": kept.worn, "clock": self.about.clock, "day": DAY, "players": who } }).to_string());
        self.tell(json!({ "came": [id, kept.name, kept.worn] }));
        let mut new = Player { id, turn: kept.turn, kept, ticket, file, line, at, does: 0, held: 0, moved: true, dirty: true, peak: at[1], air: 100.0, told: [255; 3] };
        // at once, so that the name is there after a power cut too
        if let Err(e) = keep(&mut new) { eprintln!("{e:#}") }
        self.players.push(new);
        id
    }
    pub fn leave(&mut self, id: u16) {
        let Some(i) = self.players.iter().position(|p| p.id == id) else { return };
        let mut p = self.players.swap_remove(i);
        p.line.close();
        if let Err(e) = keep(&mut p) { eprintln!("{e:#}") }
        self.tell(json!({ "left": id }));
    }

    /// What somebody asks for in words: talk, eat, wear, take off, make, or touch an animal.
    pub fn wish(&mut self, id: u16, w: &serde_json::Value) {
        let Some(i) = self.players.iter().position(|p| p.id == id) else { return };
        if let Some(text) = w["say"].as_str() { return self.chat(id, text) }
        let number = |k: &str| w[k].as_u64().and_then(|n| u8::try_from(n).ok());
        let place = number("make").and_then(|n| things::RECIPES.get(n as usize)).and_then(|r| things::station(r.3));
        if let Some(b) = place && !self.is_near(self.players[i].at, b) { return self.show_bag(i) }
        let k = &mut self.players[i].kept;
        let mut dressed = false;
        if let Some(what) = number("eat") && let Some(fills) = things::food(what) && k.food < 99.5 && take(&mut k.bag, what, 1) { k.food = (k.food + fills).min(100.0) }
        else if let Some(what) = number("wear") && let Some(on) = things::worn_on(what) && take(&mut k.bag, what, 1) {
            let old = std::mem::replace(&mut k.worn[on], what);
            if old != 0 { *k.bag.entry(old).or_default() += 1 }
            dressed = true;
        } else if let Some(on) = number("off") && let Some(place) = k.worn.get_mut(on as usize) && *place != 0 { *k.bag.entry(std::mem::take(place)).or_default() += 1; dressed = true }
        else if let Some(n) = number("make") && let Some((what, many, needs, _)) = things::RECIPES.get(n as usize) && needs.iter().all(|(b, n)| k.bag.get(b).is_some_and(|h| h >= n)) {
            for (b, n) in *needs { take(&mut k.bag, *b, *n); }
            *k.bag.entry(*what).or_default() += many;
        } else if let Some(beast) = w["touch"].as_u64() {
            let (at, now) = (self.players[i].at, self.ticks);
            let Some(a) = self.animals.iter_mut().find(|a| a.id as u64 == beast && (a.kind == 1 || a.kind == 2) && a.bare <= now && far(&a.at, &at) < 5.0) else { return };
            // it grows again in five minutes
            (a.bare, a.moved) = (now + 300 * PACE, true);
            *self.players[i].kept.bag.entry(29).or_default() += 2;
        } else { return }
        self.players[i].dirty = true;
        if dressed { let worn = self.players[i].kept.worn; self.tell(json!({ "wears": [id, worn] })) }
        self.show_bag(i);
    }

    fn is_near(&mut self, at: [f32; 3], what: u8) -> bool {
        let [x, y, z] = at.map(|v| v.floor() as i32);
        (y - 2..=y + 3).any(|b| (z - 4..=z + 4).any(|c| (x - 4..=x + 4).any(|a| self.get(a, b, c) == what)))
    }

    /// Hunger, falls, water, lava, and getting well again.
    fn bodies(&mut self) {
        let dt = 1.0 / PACE as f32;
        for i in 0..self.players.len() {
            let ([x, y, z], moved) = (self.players[i].at, self.players[i].moved);
            let (fx, fz) = (x.floor() as i32, z.floor() as i32);
            let feet = self.get(fx, (y + 0.3).floor() as i32, fz);
            let head = self.get(fx, (y + 1.6).floor() as i32, fz);
            // the feet are wider than one column
            let stands = [(-0.28, -0.28), (0.28, -0.28), (-0.28, 0.28), (0.28, 0.28)].iter().any(|(a, b)| solid(self.get((x + a).floor() as i32, (y - 0.1).floor() as i32, (z + b).floor() as i32)));
            let p = &mut self.players[i];
            let (mut hurt, mut why) = (0.0, "");
            p.peak = p.peak.max(y);
            if feet == block::WATER { p.peak = y } else if stands {
                let fell = p.peak - y - 3.5;
                if fell > 0.0 { hurt = fell * 7.0 * if p.kept.worn[3] != 0 { 0.7 } else { 1.0 }; why = "You fell too far" }
                p.peak = y;
            }
            if feet == block::LAVA { hurt += 25.0 * dt; why = "The lava was too hot" }
            hurt *= 1.0 - things::guard(&p.kept.worn);
            p.air = if head == block::WATER { p.air - 6.5 * dt } else { (p.air + 40.0 * dt).min(100.0) };
            if p.air < 0.0 { p.air = 0.0; hurt += 10.0 * dt; why = "You had no air left" }
            let k = &mut p.kept;
            k.food = (k.food - if moved { 0.07 } else { 0.025 } * dt).max(0.0);
            if k.food <= 0.0 && k.health > 5.0 { hurt += 0.4 * dt } else if k.food > 50.0 && hurt == 0.0 { k.health = (k.health + 0.6 * dt).min(100.0) }
            k.health -= hurt;
            if k.health <= 0.0 {
                let s = self.start;
                (k.health, k.food, p.air) = (100.0, k.food.max(50.0), 100.0);
                p.at = [s.0 as f32 + 0.5, s.1 as f32, s.2 as f32 + 0.5];
                (p.peak, p.moved, p.dirty) = (p.at[1], true, true);
                p.line.text(&json!({ "woke": why, "back": p.at }).to_string());
            }
            let now = [p.kept.health, p.kept.food, p.air].map(|v| v.ceil() as u8);
            if now != p.told { p.told = now; p.dirty = true; p.line.text(&json!({ "body": now }).to_string()) }
        }
    }

    pub fn chat(&mut self, id: u16, text: &str) {
        let text: String = text.chars().filter(|c| !c.is_control()).take(200).collect();
        if !text.trim().is_empty() { self.tell(json!({ "says": [id, text.trim()] })) }
    }

    /// What a browser sends often: 1 where it is, 2 a block, 3 the land it needs.
    pub fn hear(&mut self, id: u16, said: &[u8]) -> Option<()> {
        let i = self.players.iter().position(|p| p.id == id)?;
        let two = |at: usize| Some(i16::from_be_bytes([*said.get(at)?, *said.get(at + 1)?]));
        match said.first()? {
            1 if said.len() == 10 || said.len() == 11 => {
                let new = [two(1)? as f32 / 16.0, two(3)? as f32 / 16.0, two(5)? as f32 / 16.0];
                let p = &mut self.players[i];
                // Nobody runs this fast. The browser goes back to where the Pi has it.
                if far(&p.at, &new) > 12.0 || new[1] - p.at[1] > 12.0 { p.line.text(&json!({ "back": p.at }).to_string()); return Some(()) }
                let turn = [said[7] as i8, said[8] as i8];
                if new != p.at || turn != p.turn || said[9] != p.does || said.get(10).is_some_and(|h| *h != p.held) { (p.at, p.turn, p.does, p.held, p.moved, p.dirty) = (new, turn, said[9], said.get(10).copied().unwrap_or(0), true, true) }
            }
            2 if said.len() == 7 => {
                let (x, y, z, b) = (two(1)? as i32, said[3] as i32, two(4)? as i32, said[6]);
                if !self.change(i, x, y, z, b) && y < HIGH as i32 {
                    // it was not to be: this browser shows it already, so tell it how it really is
                    let was = self.get(x, y, z);
                    let p = &self.players[i];
                    let mut news = vec![2]; news.extend(entry(x, y, z, was)); p.line.bytes(&news);
                }
                self.show_bag(i);
            }
            3 => {
                let mut news = vec![3];
                for c in said[1..].as_chunks::<4>().0.iter().take(64) {
                    let at = (i16::from_be_bytes([c[0], c[1]]), i16::from_be_bytes([c[2], c[3]]));
                    let list = self.changes.get(&at).map_or(&[][..], |l| l);
                    news.extend(c); news.extend((list.len() as u16).to_be_bytes());
                    for (p, b) in list { news.extend(p.to_be_bytes()); news.push(*b) }
                }
                self.players[i].line.bytes(&news);
            }
            _ => return None,
        }
        Some(())
    }
    fn show_bag(&self, i: usize) { let p = &self.players[i]; p.line.text(&json!({ "bag": p.kept.bag }).to_string()) }

    fn change(&mut self, i: usize, x: i32, y: i32, z: i32, b: u8) -> bool {
        let at = self.players[i].at;
        let eye = [at[0], at[1] + 1.6, at[2]];
        let d = [x as f32 + 0.5 - eye[0], y as f32 + 0.5 - eye[1], z as f32 + 0.5 - eye[2]];
        if !(1..HIGH as i32 - 1).contains(&y) || x.abs() >= EDGE - 1 || z.abs() >= EDGE - 1 || d.iter().map(|v| v * v).sum::<f32>() > REACH * REACH { return false }
        let old = self.get(x, y, z);
        if b == block::AIR {
            if !loose(old) { return false }
            self.set(x, y, z, block::AIR);
            let held = self.players[i].held;
            let held = if self.players[i].kept.bag.contains_key(&held) { held } else { 0 };
            if solid(old) && things::yields(old, held) { *self.players[i].kept.bag.entry(old).or_default() += 1 }
            if old == block::TUFT || old == block::REED {
                *self.players[i].kept.bag.entry(things::STRAW).or_default() += 1;
                if self.roll(100) < 35 { *self.players[i].kept.bag.entry(things::GRAIN).or_default() += 1 }
            }
            if old == block::POM_LEAF && self.roll(100) < 45 { *self.players[i].kept.bag.entry(things::POMEGRANATE).or_default() += 1 }
            // a plant can't stand on nothing
            let above = self.get(x, y + 1, z);
            if (block::TUFT..block::WATER).contains(&above) { self.set(x, y + 1, z, block::AIR) }
            self.flows.push_back((x, y, z));
        } else {
            let beside = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)];
            if solid(old) || !solid(b) || !beside.iter().any(|(a, c, e)| { let n = self.get(x + a, y + c, z + e); solid(n) }) { return false }
            let inside = |p: &[f32; 3]| (p[0] - x as f32 - 0.5).abs() < 0.78 && (p[2] - z as f32 - 0.5).abs() < 0.78 && p[1] < y as f32 + 0.95 && p[1] + 1.75 > y as f32;
            if self.players.iter().any(|p| inside(&p.at)) { return false }
            if !take(&mut self.players[i].kept.bag, b, 1) { return false }
            self.set(x, y, z, b);
        }
        self.players[i].dirty = true;
        true
    }

    /// The sea runs into what somebody dug beside it, a few blocks at a time.
    fn flow(&mut self) {
        for _ in 0..6 {
            let Some((x, y, z)) = self.flows.pop_front() else { return };
            let now = self.get(x, y, z);
            if y >= SEA || (now != block::AIR && !(block::TUFT..block::WATER).contains(&now)) { continue }
            if ![(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, 0, 1), (0, 0, -1)].iter().any(|(a, b, c)| self.get(x + a, y + b, z + c) == block::WATER) { continue }
            self.set(x, y, z, block::WATER);
            for (a, b, c) in [(1, 0, 0), (-1, 0, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)] { if self.flows.len() < 4096 { self.flows.push_back((x + a, y + b, z + c)) } }
        }
    }

    /// The height at which an animal can stand on this column, close to `y`.
    fn stand(&mut self, x: i32, y: i32, z: i32) -> Option<i32> {
        (y - 2..=y + 1).rev().find(|h| solid(self.get(x, h - 1, z)) && !solid(self.get(x, *h, z)) && !solid(self.get(x, h + 1, z)) && !matches!(self.get(x, *h, z), block::WATER | block::LAVA))
    }
    fn animals(&mut self) {
        let at: Vec<_> = self.players.iter().map(|p| p.at).collect();
        self.animals.retain(|a| at.iter().any(|p| far(p, &a.at) < 90.0));
        if self.ticks.is_multiple_of(2 * PACE) && self.animals.len() < (at.len() * 10).min(MOST_ANIMALS) {
            let p = at[self.roll(at.len() as u32) as usize];
            let (dx, dz) = (self.roll(100) as i32 - 50, self.roll(100) as i32 - 50);
            let (x, z) = (p[0] as i32 + dx, p[2] as i32 + dz);
            let y = land::ground(self.about.seed, x, z);
            if dx.abs().max(dz.abs()) > 18 && self.get(x, y - 1, z) == block::TURF && self.stand(x, y, z) == Some(y) {
                self.last = self.last.wrapping_add(1).max(1);
                let kind = self.roll(KINDS as u32) as u8;
                let way = self.roll(256) as u8;
                self.animals.push(Animal { id: self.last, kind, at: [x as f32 + 0.5, y as f32, z as f32 + 0.5], way, walks: 0, moved: true, bare: 0 });
            }
        }
        for i in 0..self.animals.len() {
            let luck = self.roll(100);
            let a = &mut self.animals[i];
            if a.walks == 0 { if luck < 3 { a.walks = 10 + luck as u16 * 12; a.way = a.way.wrapping_add((self.dice >> 9) as u8); a.moved = true } continue }
            a.walks -= 1;
            let (r, [x, y, z]) = (a.way as f32 / 256.0 * std::f32::consts::TAU, a.at);
            let (x, z) = (x + r.sin() * 0.26, z + r.cos() * 0.26);
            // a step up needs room ahead, so it looks a little further than it goes
            let (fx, fz) = ((x + r.sin() * 0.5).floor() as i32, (z + r.cos() * 0.5).floor() as i32);
            let fits = self.stand(fx, y as i32, fz).and_then(|_| self.stand(x.floor() as i32, y as i32, z.floor() as i32));
            let a = &mut self.animals[i];
            a.moved = true;
            match fits { Some(h) => a.at = [x, h as f32, z], None => { a.way = a.way.wrapping_add(90); a.walks = a.walks.min(8) } }
        }
    }

    /// One step. Says whether anybody is still there.
    pub fn step(&mut self) -> bool {
        if self.players.is_empty() { return false }
        self.ticks += 1;
        self.about.clock = (self.about.clock + 1.0 / PACE as f64) % (DAY * 100_000.0);
        self.flow();
        self.bodies();
        let creatures = self.ticks.is_multiple_of(2);
        if creatures { self.animals() }
        // Now and then all that is near, so that a browser finds out who went too far away
        let all = self.ticks.is_multiple_of(2 * PACE);
        for p in &self.players {
            let mut news = vec![1];
            for q in &self.players { if q.id != p.id && (q.moved || all) && far(&p.at, &q.at) < SIGHT { news.extend(q.id.to_be_bytes()); for v in q.at { news.extend(small(v)) } news.extend([q.turn[0] as u8, q.turn[1] as u8, q.does, q.held]) } }
            if news.len() > 1 { p.line.bytes(&news) } else { p.line.flush() }
            if creatures {
                let mut news = vec![4];
                for a in &self.animals { if (a.moved || all) && far(&p.at, &a.at) < 100.0 { news.extend(a.id.to_be_bytes()); news.push(a.kind | if a.bare > self.ticks { 128 } else { 0 }); for v in a.at { news.extend(small(v)) } news.push(a.way) } }
                if news.len() > 1 { p.line.bytes(&news) }
            }
        }
        for p in &mut self.players { p.moved = false }
        if creatures { for a in &mut self.animals { a.moved = false } }
        if self.ticks.is_multiple_of(20 * PACE) { self.tell(json!({ "clock": self.about.clock })) }
        if self.ticks.is_multiple_of(SAVE_EVERY) && let Err(e) = self.save() { eprintln!("{e:#}") }
        true
    }

    pub fn save(&mut self) -> Result<()> {
        if !self.unsaved.is_empty() { self.log.write_all(&self.unsaved).and_then(|()| self.log.sync_data()).context("cannot keep the changes")?; self.unsaved = Vec::new() }
        for p in &mut self.players { if p.dirty { keep(p)? } }
        write_whole(&self.folder.join("world.json"), &serde_json::to_vec(&self.about)?)
    }
}

fn keep(p: &mut Player) -> Result<()> {
    (p.kept.at, p.kept.turn) = (Some(p.at), p.turn);
    write_whole(&p.file, &serde_json::to_vec(&p.kept)?)?;
    p.dirty = false;
    Ok(())
}
fn take(bag: &mut BTreeMap<u8, u32>, what: u8, many: u32) -> bool {
    match bag.get_mut(&what) { Some(n) if *n > many => *n -= many, Some(n) if *n == many => { bag.remove(&what); } _ => return false }
    true
}
fn entry(x: i32, y: i32, z: i32, b: u8) -> [u8; 6] { let (x, z) = ((x as i16).to_be_bytes(), (z as i16).to_be_bytes()); [x[0], x[1], y as u8, z[0], z[1], b] }
fn note(changes: &mut HashMap<(i16, i16), Vec<(u16, u8)>>, x: i32, y: i32, z: i32, b: u8) {
    let list = changes.entry(((x >> 4) as i16, (z >> 4) as i16)).or_default();
    let at = place(x, y, z) as u16;
    match list.binary_search_by_key(&at, |c| c.0) { Ok(i) => list[i].1 = b, Err(i) => list.insert(i, (at, b)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{TcpListener, TcpStream};

    /// A world in a folder of its own, with one player. The other end of the line has to stay open.
    fn world(name: &str) -> (World, TcpStream, PathBuf) {
        let dir = std::env::temp_dir().join(format!("picraft-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("players")).unwrap();
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let end = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        let mut w = World::open(&dir, About { name: name.into(), seed: 7, clock: 0.0 }).unwrap();
        let kept = Kept { name: "Anna".into(), at: None, turn: [0; 2], bag: BTreeMap::new(), health: 100.0, food: 100.0, worn: [0; 4] };
        w.join(kept, dir.join("players/a.json"), String::new(), Arc::new(Line::new(l.accept().unwrap().0)));
        (w, end, dir)
    }
    fn walk(w: &mut World, steps: u32) { for _ in 0..steps { w.step(); } }

    #[test]
    fn a_long_fall_hurts_and_boots_help() {
        let mut lost = Vec::new();
        for boots in [0, things::BOOTS] {
            let (mut w, _end, dir) = world(&format!("fall{boots}"));
            w.players[0].kept.worn[3] = boots;
            walk(&mut w, 1);
            let ground = w.players[0].at[1];
            w.players[0].at[1] = ground + 9.0; walk(&mut w, 1);
            assert_eq!(w.players[0].kept.health, 100.0, "nothing hurts in the air");
            w.players[0].at[1] = ground; walk(&mut w, 1);
            lost.push(100.0 - w.players[0].kept.health);
            w.players[0].at[1] = ground + 3.0; walk(&mut w, 1); w.players[0].at[1] = ground;
            let before = w.players[0].kept.health; walk(&mut w, 1);
            assert!(w.players[0].kept.health >= before, "a jump from three blocks is fine");
            fs::remove_dir_all(dir).unwrap();
        }
        assert!(lost[0] > 30.0 && lost[1] < lost[0] * 0.75, "{lost:?}");
    }

    #[test]
    fn makes_wears_eats_and_keeps_it() {
        let (mut w, _end, dir) = world("wear");
        let id = w.players[0].id;
        w.wish(id, &json!({ "make": 9 }));
        assert!(w.players[0].kept.bag.is_empty(), "no wool, no cloak");
        w.players[0].kept.bag = BTreeMap::from([(29, 6), (things::POMEGRANATE, 1)]);
        w.wish(id, &json!({ "make": 9 })); w.wish(id, &json!({ "wear": things::CLOAK }));
        assert_eq!((w.players[0].kept.worn, w.players[0].kept.bag.get(&29)), ([0, things::CLOAK, 0, 0], Some(&1)));
        w.wish(id, &json!({ "eat": things::POMEGRANATE }));
        assert_eq!(w.players[0].kept.bag.get(&things::POMEGRANATE), Some(&1), "nobody eats when full");
        w.players[0].kept.food = 40.0; w.wish(id, &json!({ "eat": things::POMEGRANATE }));
        assert_eq!((w.players[0].kept.food, w.players[0].kept.bag.get(&things::POMEGRANATE)), (58.0, None));
        for odd in [json!({ "off": 9 }), json!({ "wear": 3 }), json!({ "make": 200 }), json!({ "eat": -1 }), json!([])] { w.wish(id, &odd) }
        w.leave(id);
        let kept: Kept = serde_json::from_slice(&fs::read(dir.join("players/a.json")).unwrap()).unwrap();
        assert_eq!((kept.worn[1], kept.food), (things::CLOAK, 58.0));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn four_planks_make_a_workbench_and_it_opens_more() {
        let (mut w, _end, dir) = world("bench");
        let id = w.players[0].id;
        let recipe = |what: u8, of: u8| things::RECIPES.iter().position(|r| r.0 == what && r.2[0].0 == of).unwrap();
        let has = |w: &World, b: u8| w.players[0].kept.bag.get(&b).copied().unwrap_or(0);
        w.players[0].kept.bag = BTreeMap::from([(9, 4), (block::SLATE, 3), (things::HANDLE, 1), (things::CORD, 1)]);
        w.wish(id, &json!({ "make": recipe(things::PICK, block::SLATE) }));
        assert_eq!(has(&w, things::PICK), 0, "no pick without a workbench");
        w.wish(id, &json!({ "make": recipe(block::BENCH, 9) }));
        assert_eq!((has(&w, block::BENCH), has(&w, 9)), (1, 0));
        let [x, y, z] = w.players[0].at.map(|v| v.floor() as i32);
        w.set(x + 2, y, z, block::AIR);
        assert!(solid(w.get(x + 2, y - 1, z)) && w.change(0, x + 2, y, z, block::BENCH));
        w.wish(id, &json!({ "make": recipe(things::PICK, block::SLATE) }));
        assert_eq!((has(&w, things::PICK), has(&w, block::SLATE)), (1, 0));
        // iron comes along only with the pick in the hand
        for (held, gets) in [(0, 0), (things::PICK, 1), (things::PICK + 3, 1)] {
            w.set(x, y, z + 2, block::IRON);
            w.players[0].held = held;
            assert!(w.change(0, x, y, z + 2, block::AIR));
            assert_eq!(has(&w, block::IRON), gets, "a steel pick that nobody has counts as none");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn somebody_from_an_older_version_is_well_and_fed() {
        let k: Kept = serde_json::from_str(r#"{"name":"A","salt":"","code":"","at":null,"bag":{"2":3}}"#).unwrap();
        assert_eq!((k.health, k.food, k.worn, k.bag[&2]), (100.0, 100.0, [0; 4], 3));
    }

    #[test]
    fn whoever_has_no_health_left_wakes_at_the_start() {
        let (mut w, _end, dir) = world("wake");
        w.players[0].kept.health = 1.0;
        walk(&mut w, 1);
        w.players[0].at[1] += 20.0; walk(&mut w, 1); w.players[0].at[1] -= 20.0; walk(&mut w, 1);
        assert_eq!((w.players[0].kept.health, w.players[0].at[1]), (100.0, w.start.1 as f32));
        fs::remove_dir_all(dir).unwrap();
    }
}
