//! What somebody can carry besides blocks, and what they can make of it. The numbers are in saved worlds, so they never change.
use crate::land::block::{BENCH, CLAY, EMBER, JUNIPER, LIME, POPLAR, TURQUOISE};
pub const POMEGRANATE: u8 = 100;
pub const HAT: u8 = 101;
pub const CLOAK: u8 = 102;
pub const TROUSERS: u8 = 103;
pub const BOOTS: u8 = 104;
const WOOL: u8 = 29;
const PLANKS: u8 = 9;
const BRICK: u8 = 11;
const STAR: u8 = 12;
const RUG_RED: u8 = 13;
const RUG_BLUE: u8 = 14;
const CARVED: u8 = 15;
const LAMP: u8 = 30;

/// How much of 100 it fills.
pub fn food(id: u8) -> Option<f32> { (id == POMEGRANATE).then_some(18.0) }
/// Head, shoulders, legs, feet.
pub fn worn_on(id: u8) -> Option<usize> { (HAT..=BOOTS).contains(&id).then(|| (id - HAT) as usize) }
/// The part of a blow that clothes take away.
pub fn guard(worn: &[u8; 4]) -> f32 { worn.iter().zip([0.05, 0.15, 0.10, 0.05]).filter(|(w, _)| **w != 0).map(|(_, g)| g).sum() }

/// What comes out, how many, what it takes, and whether it needs a workbench near by.
type Recipe = (u8, u32, &'static [(u8, u32)], bool);
/// The page shows the same list in the same order, see web/things.js.
pub const RECIPES: [Recipe; 14] = [
    (HAT, 1, &[(WOOL, 2)], false), (CLOAK, 1, &[(WOOL, 5)], false), (TROUSERS, 1, &[(WOOL, 4)], false), (BOOTS, 1, &[(WOOL, 2)], false),
    (PLANKS, 4, &[(JUNIPER, 1)], false), (PLANKS, 4, &[(POPLAR, 1)], false), (BRICK, 2, &[(CLAY, 2)], false),
    (BENCH, 1, &[(JUNIPER, 4)], false), (BENCH, 1, &[(POPLAR, 4)], false),
    (RUG_RED, 3, &[(WOOL, 3)], true), (RUG_BLUE, 3, &[(WOOL, 3), (TURQUOISE, 1)], true), (LAMP, 2, &[(EMBER, 1), (PLANKS, 1)], true),
    (STAR, 4, &[(TURQUOISE, 1), (CLAY, 2)], true), (CARVED, 2, &[(LIME, 2)], true),
];
