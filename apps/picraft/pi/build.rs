//! Turns the land into WebAssembly for the browser, zips the page once, and names each file after its content so browsers may
//! keep it for good.
use std::{env, fmt::Write as _, fs, io::Write as _, path::Path, process::Command};

const FILES: [&str; 9] = ["base.css", "blocks.js", "things.js", "models.js", "draw.js", "worker.js", "world.js", "game.js", "icon.svg"];

fn hash(b: &[u8]) -> u64 { b.iter().fold(0xcbf29ce484222325, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3)) }
fn gzip(b: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}

fn main() {
    for path in ["web", "src/land.rs", "src/browser.rs", "build.rs"] { println!("cargo:rerun-if-changed={path}") }
    let out = env::var("OUT_DIR").unwrap();
    let out = Path::new(&out);
    let wasm = out.join("land.wasm");
    let done = Command::new(env::var("RUSTC").unwrap())
        .args(["--edition", "2024", "--target", "wasm32-unknown-unknown", "--crate-type", "cdylib", "-C", "opt-level=3", "-C", "panic=abort", "-C", "strip=symbols", "-o"])
        .arg(&wasm).arg("src/browser.rs").status().unwrap();
    assert!(done.success(), "The land for the browser does not build. Is it there? rustup target add wasm32-unknown-unknown");
    let mut table = String::from("pub static ASSETS: &[Asset] = &[\n");
    let mut names = Vec::new();
    let mut add = |name: &str, body: &[u8]| {
        let kind = match name.rsplit('.').next().unwrap() { "js" => "text/javascript; charset=utf-8", "css" => "text/css; charset=utf-8", "svg" => "image/svg+xml", _ => "application/wasm" };
        let url = format!("/a/{:x}/{name}", hash(body));
        let file = out.join(format!("{name}.gz"));
        fs::write(&file, gzip(body)).unwrap();
        writeln!(table, "Asset {{ url: {url:?}, kind: {kind:?}, body: include_bytes!({:?}) }},", file.display().to_string()).unwrap();
        names.push((format!("{{{{{name}}}}}"), url));
    };
    add("land.wasm", &fs::read(&wasm).unwrap());
    for name in FILES { add(name, &fs::read(Path::new("web").join(name)).unwrap_or_else(|e| panic!("web/{name}: {e}"))) }
    table.push_str("];\n");
    let mut page = fs::read_to_string("web/index.html").unwrap();
    for (name, url) in &names { page = page.replace(name, url) }
    let version = format!("{:x}", hash(page.as_bytes()));
    page = page.replace("{{version}}", &version);
    fs::write(out.join("page.gz"), gzip(page.as_bytes())).unwrap();
    writeln!(table, "pub static PAGE: &[u8] = include_bytes!({:?});\npub static PAGE_TAG: &str = \"\\\"{:x}\\\"\";", out.join("page.gz").display().to_string(), hash(page.as_bytes())).unwrap();
    writeln!(table, "/// Changes with the page, so that an old one knows it is old.\npub static VERSION: &str = {version:?};").unwrap();
    fs::write(out.join("assets.rs"), table).unwrap();
}
