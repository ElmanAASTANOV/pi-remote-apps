//! The same land for the browser. build.rs turns this file into WebAssembly.
mod land;
static mut CHUNK: land::Chunk = [0; land::SIZE];
#[unsafe(no_mangle)]
pub extern "C" fn chunk(seed: u32, cx: i32, cz: i32) -> *const u8 {
    let c = &raw mut CHUNK;
    // SAFETY: the page calls this from one place, and it has finished with the last chunk by then.
    unsafe { land::make(seed, cx, cz, &mut *c) };
    c.cast()
}
