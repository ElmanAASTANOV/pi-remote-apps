//! What somebody can carry besides blocks, and everything that can be made. The numbers are in saved worlds, so they never
//! change. The page gets the recipes from here when somebody joins.
use crate::land::block::*;
use serde_json::{Value, json};

pub const POMEGRANATE: u8 = 100;
pub const HAT: u8 = 101;
pub const CLOAK: u8 = 102;
pub const TROUSERS: u8 = 103;
pub const BOOTS: u8 = 104;
pub const HANDLE: u8 = 105;
pub const CORD: u8 = 106;
pub const COPPER_BAR: u8 = 107;
pub const IRON_BAR: u8 = 108;
pub const STEEL_BAR: u8 = 109;
pub const STRAW: u8 = 110;
pub const GRAIN: u8 = 111;
pub const BREAD: u8 = 112;
pub const STEW: u8 = 113;
/// Four picks, four axes and four spades: of slate, copper, iron and steel.
pub const PICK: u8 = 120;
const AXE: u8 = 124;
const SPADE: u8 = 128;
/// Of slate, copper, iron and steel too.
pub const SPEAR: u8 = 132;
pub const BOW: u8 = 136;
pub const ARROW: u8 = 137;
pub const NET: u8 = 138;
pub const BOAT: u8 = 139;
pub const FISH: u8 = 140;
pub const GRILLED: u8 = 141;
pub const SHIELD: u8 = 142;
/// Helmet, coat, leggings and boots: first of iron, then of steel.
pub const IRON_CLOTHES: u8 = 143;
pub const STEEL_CLOTHES: u8 = 147;
pub const MEAT: u8 = 151;
pub const ROAST: u8 = 152;
pub const WOOL: u8 = 29;
const PLANKS: u8 = 9;
const DARK_PLANKS: u8 = 10;
const BRICK: u8 = 11;
const STAR: u8 = 12;
const RUG_RED: u8 = 13;
const RUG_BLUE: u8 = 14;
const CARVED: u8 = 15;
const DRY_MUD: u8 = 16;
const THATCH: u8 = 28;

/// How much of 100 it fills.
pub fn food(id: u8) -> Option<f32> { match id { POMEGRANATE => Some(18.0), BREAD => Some(35.0), STEW => Some(50.0), FISH => Some(8.0), GRILLED => Some(40.0), MEAT => Some(12.0), ROAST => Some(48.0), _ => None } }
/// Head, shoulders, legs, feet, and the shield.
pub fn worn_on(id: u8) -> Option<usize> { match id { HAT..=BOOTS => Some((id - HAT) as usize), SHIELD => Some(4), IRON_CLOTHES..=150 => Some(((id - IRON_CLOTHES) % 4) as usize), _ => None } }
/// The part of a blow that one piece takes away.
pub fn guards(id: u8) -> f32 {
    let Some(on) = worn_on(id) else { return 0.0 };
    match id { SHIELD => 0.12, STEEL_CLOTHES.. => [0.12, 0.26, 0.18, 0.09][on], IRON_CLOTHES.. => [0.09, 0.20, 0.14, 0.07][on], _ => [0.05, 0.15, 0.10, 0.05][on] }
}
pub fn guard(worn: &[u8]) -> f32 { worn.iter().map(|w| guards(*w)).sum() }
/// How hard a hit with it is, and how far it reaches.
pub fn blow(held: u8) -> (f32, f32) {
    match held { SPEAR..BOW => ([20.0, 26.0, 34.0, 45.0][(held - SPEAR) as usize], 5.0), PICK..SPEAR => (11.0 + ((held - PICK) % 4) as f32 * 3.0, 4.0), _ => (7.0, 3.6) }
}
/// What comes along when somebody digs it, if it is not the block itself.
pub fn leaves(b: u8) -> u8 { match b { DOOR_B | DOOR_A_TOP | DOOR_B_TOP => DOOR_A, _ => b } }

/// Which pick a mineral needs: 1 slate, 2 copper, 3 iron. Bare hands get all others, only slowly.
pub const HARD: [(u8, u8); 6] = [(IRON, 1), (SULPHUR, 1), (TURQUOISE, 2), (SILVER, 2), (CRYSTAL, 2), (EMBER, 3)];
/// Whether this comes along when somebody digs it with that in the hand.
pub fn yields(block: u8, held: u8) -> bool {
    let pick = if (PICK..PICK + 4).contains(&held) { held - PICK + 1 } else { 0 };
    HARD.iter().find(|(b, _)| *b == block).is_none_or(|(_, need)| pick >= *need)
}

const HANDS: u8 = 0;
const AT_BENCH: u8 = 1;
const AT_FURNACE: u8 = 2;
/// The block that has to stand near by.
pub fn station(at: u8) -> Option<u8> { match at { AT_BENCH => Some(BENCH), AT_FURNACE => Some(FURNACE), _ => None } }

/// What comes out, how many, what it takes, and where.
type Recipe = (u8, u32, &'static [(u8, u32)], u8);
pub const RECIPES: &[Recipe] = &[
    (PLANKS, 4, &[(JUNIPER, 1)], HANDS), (PLANKS, 4, &[(POPLAR, 1)], HANDS),
    (BENCH, 1, &[(PLANKS, 4)], HANDS), (BENCH, 1, &[(JUNIPER, 4)], HANDS), (BENCH, 1, &[(POPLAR, 4)], HANDS),
    (HANDLE, 4, &[(PLANKS, 2)], HANDS), (CORD, 3, &[(WOOL, 1)], HANDS), (CORD, 1, &[(STRAW, 3)], HANDS),
    (HAT, 1, &[(WOOL, 2)], HANDS), (CLOAK, 1, &[(WOOL, 5)], HANDS), (TROUSERS, 1, &[(WOOL, 4)], HANDS), (BOOTS, 1, &[(WOOL, 2)], HANDS),
    (BRICK, 2, &[(CLAY, 2)], HANDS), (DRY_MUD, 3, &[(CLAY, 2), (STRAW, 1)], HANDS), (THATCH, 2, &[(STRAW, 4)], HANDS),
    (TORCH, 4, &[(HANDLE, 1), (COAL, 1)], HANDS),
    // at the workbench
    (FURNACE, 1, &[(BRICK, 4), (SLATE, 2)], AT_BENCH),
    (PICK, 1, &[(SLATE, 3), (HANDLE, 1), (CORD, 1)], AT_BENCH), (AXE, 1, &[(SLATE, 2), (HANDLE, 1), (CORD, 1)], AT_BENCH), (SPADE, 1, &[(SLATE, 1), (HANDLE, 1), (CORD, 1)], AT_BENCH),
    (PICK + 1, 1, &[(COPPER_BAR, 3), (HANDLE, 1), (CORD, 1)], AT_BENCH), (AXE + 1, 1, &[(COPPER_BAR, 2), (HANDLE, 1), (CORD, 1)], AT_BENCH), (SPADE + 1, 1, &[(COPPER_BAR, 1), (HANDLE, 1), (CORD, 1)], AT_BENCH),
    (PICK + 2, 1, &[(IRON_BAR, 3), (HANDLE, 1), (CORD, 1)], AT_BENCH), (AXE + 2, 1, &[(IRON_BAR, 2), (HANDLE, 1), (CORD, 1)], AT_BENCH), (SPADE + 2, 1, &[(IRON_BAR, 1), (HANDLE, 1), (CORD, 1)], AT_BENCH),
    (PICK + 3, 1, &[(STEEL_BAR, 3), (HANDLE, 1), (CORD, 1)], AT_BENCH), (AXE + 3, 1, &[(STEEL_BAR, 2), (HANDLE, 1), (CORD, 1)], AT_BENCH), (SPADE + 3, 1, &[(STEEL_BAR, 1), (HANDLE, 1), (CORD, 1)], AT_BENCH),
    (RUG_RED, 3, &[(WOOL, 3)], AT_BENCH), (RUG_BLUE, 3, &[(WOOL, 3), (TURQUOISE, 1)], AT_BENCH), (LAMP, 2, &[(EMBER, 1), (PLANKS, 1)], AT_BENCH), (LAMP, 1, &[(COAL, 1), (PLANKS, 1), (CORD, 1)], AT_BENCH),
    (STAR, 4, &[(TURQUOISE, 1), (CLAY, 2)], AT_BENCH), (STAR, 6, &[(CRYSTAL, 1), (CLAY, 3)], AT_BENCH), (CARVED, 2, &[(LIME, 2)], AT_BENCH), (CARVED, 4, &[(SILVER, 1), (LIME, 4)], AT_BENCH), (DARK_PLANKS, 4, &[(PLANKS, 4), (COAL, 1)], AT_BENCH),
    // for the house
    (CHEST, 1, &[(PLANKS, 6), (CORD, 1)], AT_BENCH), (DOOR_A, 1, &[(PLANKS, 4), (CORD, 1)], AT_BENCH), (POLE, 3, &[(HANDLE, 4), (CORD, 1)], AT_BENCH), (FENCE, 4, &[(HANDLE, 4), (PLANKS, 1)], AT_BENCH), (BED, 1, &[(WOOL, 3), (STRAW, 3)], AT_BENCH),
    (HALF_PLANKS, 6, &[(PLANKS, 3)], AT_BENCH), (HALF_SLATE, 6, &[(SLATE, 3)], AT_BENCH), (HALF_BRICK, 6, &[(BRICK, 3)], AT_BENCH), (HALF_LIME, 6, &[(LIME, 3)], AT_BENCH),
    (LANTERN, 2, &[(IRON_BAR, 1), (EMBER, 1)], AT_BENCH), (LANTERN, 1, &[(IRON_BAR, 1), (GLASS, 1), (COAL, 1)], AT_BENCH),
    // against monsters
    (SPEAR, 1, &[(SLATE, 1), (HANDLE, 2), (CORD, 1)], AT_BENCH), (SPEAR + 1, 1, &[(COPPER_BAR, 1), (HANDLE, 2), (CORD, 1)], AT_BENCH), (SPEAR + 2, 1, &[(IRON_BAR, 1), (HANDLE, 2), (CORD, 1)], AT_BENCH), (SPEAR + 3, 1, &[(STEEL_BAR, 1), (HANDLE, 2), (CORD, 1)], AT_BENCH),
    (BOW, 1, &[(HANDLE, 3), (CORD, 3)], AT_BENCH), (ARROW, 6, &[(HANDLE, 1), (SLATE, 1)], AT_BENCH), (SHIELD, 1, &[(PLANKS, 4), (IRON_BAR, 1)], AT_BENCH),
    (IRON_CLOTHES, 1, &[(IRON_BAR, 3), (WOOL, 1)], AT_BENCH), (IRON_CLOTHES + 1, 1, &[(IRON_BAR, 6), (WOOL, 2)], AT_BENCH), (IRON_CLOTHES + 2, 1, &[(IRON_BAR, 5), (WOOL, 1)], AT_BENCH), (IRON_CLOTHES + 3, 1, &[(IRON_BAR, 2), (WOOL, 1)], AT_BENCH),
    (STEEL_CLOTHES, 1, &[(STEEL_BAR, 3), (WOOL, 1)], AT_BENCH), (STEEL_CLOTHES + 1, 1, &[(STEEL_BAR, 6), (WOOL, 2)], AT_BENCH), (STEEL_CLOTHES + 2, 1, &[(STEEL_BAR, 5), (WOOL, 1)], AT_BENCH), (STEEL_CLOTHES + 3, 1, &[(STEEL_BAR, 2), (WOOL, 1)], AT_BENCH),
    // on the water
    (BOAT, 1, &[(PLANKS, 8), (CORD, 2)], AT_BENCH), (NET, 1, &[(HANDLE, 2), (CORD, 4)], AT_BENCH),
    // at the furnace
    (GLASS, 2, &[(SAND, 2), (COAL, 1)], AT_FURNACE), (GRILLED, 2, &[(FISH, 2), (COAL, 1)], AT_FURNACE), (ROAST, 2, &[(MEAT, 2), (COAL, 1)], AT_FURNACE), (ROAST, 1, &[(MEAT, 1), (PLANKS, 2)], AT_FURNACE),
    (COAL, 1, &[(JUNIPER, 2)], AT_FURNACE), (COAL, 1, &[(POPLAR, 2)], AT_FURNACE),
    (COPPER_BAR, 2, &[(COPPER, 2), (COAL, 1)], AT_FURNACE), (IRON_BAR, 2, &[(IRON, 2), (COAL, 1)], AT_FURNACE), (STEEL_BAR, 2, &[(IRON_BAR, 2), (COAL, 2)], AT_FURNACE),
    (BURNING, 2, &[(SLATE, 2), (SULPHUR, 1), (COAL, 1)], AT_FURNACE),
    (BREAD, 1, &[(GRAIN, 3)], AT_FURNACE), (STEW, 1, &[(POMEGRANATE, 2), (GRAIN, 1)], AT_FURNACE),
];

pub fn for_page() -> Value {
    json!({
        "recipes": RECIPES.iter().map(|(what, many, needs, at)| json!([what, many, needs.iter().map(|(b, n)| (b.to_string(), json!(n))).collect::<serde_json::Map<_, _>>(), at])).collect::<Vec<_>>(),
        "guard": (HAT..=150).filter(|i| guards(*i) > 0.0).map(|i| (i.to_string(), json!(guards(i)))).collect::<serde_json::Map<_, _>>(),
        "hard": HARD.iter().map(|(b, n)| (b.to_string(), json!(n))).collect::<serde_json::Map<_, _>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    /// Whoever starts with bare hands can get to everything in the book.
    #[test]
    fn everything_can_be_reached_from_nothing() {
        let ores = [COPPER, COAL, IRON, SULPHUR, TURQUOISE, SILVER, CRYSTAL, EMBER];
        let mut have = BTreeSet::from([CLAY, SLATE, LIME, SAND, JUNIPER, POPLAR, WOOL, STRAW, GRAIN, POMEGRANATE]);
        loop {
            let before = have.len();
            let best = (PICK..PICK + 4).rev().find(|p| have.contains(p)).unwrap_or(0);
            have.extend(ores.iter().filter(|b| yields(**b, best)));
            have.insert(MEAT); if have.contains(&NET) { have.insert(FISH); }
            for (what, _, needs, at) in RECIPES { if station(*at).is_none_or(|s| have.contains(&s)) && needs.iter().all(|(b, _)| have.contains(b)) { have.insert(*what); } }
            if have.len() == before { break }
        }
        for (what, ..) in RECIPES { assert!(have.contains(what), "nobody can make {what}") }
        assert!(ores.iter().all(|o| have.contains(o)), "a mineral stays out of reach");
    }

    #[test]
    fn a_recipe_fits_on_the_four_places_and_none_is_there_twice() {
        for (i, a) in RECIPES.iter().enumerate() {
            assert!((1..=4).contains(&a.2.len()) && a.1 > 0);
            assert!(!RECIPES[..i].iter().any(|b| a.0 == b.0 && a.2 == b.2), "{} is in there twice", a.0);
        }
    }
}
