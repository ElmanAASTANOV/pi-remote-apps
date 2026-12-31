//! What somebody can carry besides blocks, and what they can make of it. The numbers are in saved worlds, so they never change.
use crate::land::block::{CLAY, JUNIPER, POPLAR};
pub const POMEGRANATE: u8 = 100;
pub const HAT: u8 = 101;
pub const CLOAK: u8 = 102;
pub const TROUSERS: u8 = 103;
pub const BOOTS: u8 = 104;
const WOOL: u8 = 29;
const PLANKS: u8 = 9;
const BRICK: u8 = 11;

/// How much of 100 it fills.
pub fn food(id: u8) -> Option<f32> { (id == POMEGRANATE).then_some(18.0) }
/// Head, shoulders, legs, feet.
pub fn worn_on(id: u8) -> Option<usize> { (HAT..=BOOTS).contains(&id).then(|| (id - HAT) as usize) }
/// The part of a blow that clothes take away.
pub fn guard(worn: &[u8; 4]) -> f32 { worn.iter().zip([0.05, 0.15, 0.10, 0.05]).filter(|(w, _)| **w != 0).map(|(_, g)| g).sum() }

/// What comes out, how many, and what it takes. The page shows the same list, see web/things.js.
type Recipe = (u8, u32, &'static [(u8, u32)]);
pub const RECIPES: [Recipe; 7] = [
    (HAT, 1, &[(WOOL, 2)]), (CLOAK, 1, &[(WOOL, 5)]), (TROUSERS, 1, &[(WOOL, 4)]), (BOOTS, 1, &[(WOOL, 2)]),
    (PLANKS, 4, &[(JUNIPER, 1)]), (PLANKS, 4, &[(POPLAR, 1)]), (BRICK, 2, &[(CLAY, 2)]),
];
