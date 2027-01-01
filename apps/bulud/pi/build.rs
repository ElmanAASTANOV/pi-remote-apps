//! Packs the page: joins the scripts, zips everything once, and names each file after its content so browsers may keep it for good.
use std::{env, fmt::Write as _, fs, io::Write as _, path::Path};

/// The page itself: one scope, in this order. Everything else is loaded only when somebody opens such a file.
const SCRIPTS: [&str; 17] = ["texts.js", "base.js", "icons.js", "parts.js", "sign.js", "send.js", "preview.js", "list.js", "filter.js", "home.js", "folder.js", "photos.js", "activity.js", "share.js", "mine.js", "open.js", "main.js"];
/// Modules of our own, each for one kind of file.
const TOOLS: [&str; 9] = ["picture", "pdf", "word", "sheet", "text", "csv", "json", "qr", "preview"];

fn hash(b: &[u8]) -> u64 { b.iter().fold(0xcbf29ce484222325, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3)) }
fn gzip(b: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}
/// Drops indents and lines that hold only a comment. That is most of what a real minifier would save after zipping.
fn tidy(text: &str) -> String { text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("// ") && !(l.starts_with("/** ") && l.ends_with("*/"))).collect::<Vec<_>>().join("\n") }

fn main() {
    println!("cargo:rerun-if-changed=web");
    println!("cargo:rerun-if-changed=build.rs");
    let web = Path::new("web");
    let out = env::var("OUT_DIR").unwrap();
    let read = |n: &str| fs::read_to_string(web.join(n)).unwrap_or_else(|e| panic!("web/{n}: {e}"));
    let mut table = String::from("pub static ASSETS: &[Asset] = &[\n");
    let mut add = |name: &str, body: &[u8]| -> String {
        let (kind, zip) = match name.rsplit('.').next().unwrap() {
            "js" | "mjs" => ("text/javascript; charset=utf-8", true), "css" => ("text/css; charset=utf-8", true), "svg" => ("image/svg+xml", true), "wasm" => ("application/wasm", true),
            "woff2" => ("font/woff2", false), "webp" => ("image/webp", false), "json" => ("application/json", true), "ttf" | "pfb" => ("application/octet-stream", true), other => panic!("nobody knows .{other}"),
        };
        let url = format!("/a/{:x}/{name}", hash(body));
        let file = Path::new(&out).join(name.replace('/', "-"));
        fs::write(&file, if zip { gzip(body) } else { body.to_vec() }).unwrap();
        writeln!(table, "Asset {{ url: {url:?}, kind: {kind:?}, zipped: {zip}, body: include_bytes!({:?}) }},", file.display().to_string()).unwrap();
        url
    };
    let mut names = String::from("{");
    // libraries of others, as scripts/vendor.mjs of this app packs them
    let mut vendor: Vec<_> = fs::read_dir(web.join("vendor")).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).filter(|n| !n.contains("LICENSE") && !n.ends_with(".md")).collect();
    vendor.sort();
    for n in &vendor { let url = add(n, &fs::read(web.join("vendor").join(n)).unwrap()); write!(names, "{n:?}:{url:?},").unwrap() }
    for t in TOOLS { let url = add(&format!("tool-{t}.js"), tidy(&read(&format!("tools/{t}.js"))).as_bytes()); write!(names, "\"{t}\":{url:?},").unwrap() }
    for p in ["sky-day", "sky-night"] { let url = add(&format!("{p}.webp"), &fs::read(web.join(format!("{p}.webp"))).unwrap()); write!(names, "{p:?}:{url:?},").unwrap() }
    names.push('}');

    let (mut css, mut page) = (read("app.css"), read("index.html"));
    for font in ["latin", "latin-ext"] {
        let url = add(&format!("{font}.woff2"), &fs::read(web.join("fonts").join(format!("{font}.woff2"))).unwrap());
        css = css.replace(&format!("{{{{{font}}}}}"), &url);
        page = page.replace(&format!("{{{{{font}}}}}"), &url);
    }
    let css = add("app.css", tidy(&css).as_bytes());
    let js = SCRIPTS.map(|n| tidy(&read(n))).join("\n").replace("{{files}}", &names);
    let js = add("app.js", format!("(()=>{{\"use strict\";\n{js}\n}})()").as_bytes());
    let icon = add("icon.svg", read("icon.svg").as_bytes());
    let page = tidy(&page.replace("{{css}}", &css).replace("{{js}}", &js).replace("{{icon}}", &icon));
    table.push_str("];\n");
    let file = format!("{out}/page.gz");
    fs::write(&file, gzip(page.as_bytes())).unwrap();
    writeln!(table, "pub static PAGE: &[u8] = include_bytes!({file:?});\npub static PAGE_TAG: &str = \"\\\"{:x}\\\"\";", hash(page.as_bytes())).unwrap();
    fs::write(Path::new(&out).join("assets.rs"), table).unwrap();
}
