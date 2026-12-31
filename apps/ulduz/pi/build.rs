//! Packs the page: joins the scripts, zips everything once, and names each file after its content so browsers may keep it for good.
use std::{env, fmt::Write as _, fs, io::Write as _, path::Path};

/// One scope, in this order.
const SCRIPTS: [&str; 12] = ["texts.js", "base.js", "cards.js", "series.js", "home.js", "movie.js", "search.js", "player.js", "choice.js", "upload.js", "mine.js", "main.js"];

fn hash(b: &[u8]) -> u64 {
    b.iter().fold(0xcbf29ce484222325, |h, x| (h ^ *x as u64).wrapping_mul(0x100000001b3))
}

fn gzip(b: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}

/// Drops indents and lines that hold only a comment. That is most of what a real minifier would save after zipping.
fn tidy(text: &str) -> String {
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("// ")).collect::<Vec<_>>().join("\n")
}

fn main() {
    println!("cargo:rerun-if-changed=web");
    println!("cargo:rerun-if-changed=build.rs");
    let web = Path::new("web");
    let out = env::var("OUT_DIR").unwrap();
    let read = |n: &str| fs::read_to_string(web.join(n)).unwrap_or_else(|e| panic!("web/{n}: {e}"));
    let mut table = String::from("pub static ASSETS: &[Asset] = &[\n");
    let mut add = |name: &str, kind: &str, body: &[u8], zip: bool| -> String {
        let url = format!("/a/{:x}/{name}", hash(body));
        let file = Path::new(&out).join(name);
        fs::write(&file, if zip { gzip(body) } else { body.to_vec() }).unwrap();
        writeln!(table, "Asset {{ url: {url:?}, kind: {kind:?}, zipped: {zip}, body: include_bytes!({:?}) }},", file.display().to_string()).unwrap();
        url
    };

    let mut css = read("app.css");
    let mut page = read("index.html");
    for font in ["latin", "latin-ext", "cyrillic"] {
        let body = fs::read(web.join("fonts").join(format!("{font}.woff2"))).unwrap();
        let url = add(&format!("{font}.woff2"), "font/woff2", &body, false);
        css = css.replace(&format!("{{{{{font}}}}}"), &url);
        page = page.replace(&format!("{{{{{font}}}}}"), &url);
    }
    let css = add("app.css", "text/css; charset=utf-8", tidy(&css).as_bytes(), true);
    // turns MKV into MP4. Large, so the page loads it only when somebody uploads an MKV
    let bunny = add("mediabunny.js", "text/javascript; charset=utf-8", read("vendor/mediabunny.js").as_bytes(), true);
    let js = SCRIPTS.map(|n| tidy(&read(n))).join("\n").replace("{{mediabunny}}", &bunny);
    let js = add("app.js", "text/javascript; charset=utf-8", format!("(()=>{{\"use strict\";\n{js}\n}})()").as_bytes(), true);
    let icon = add("icon.svg", "image/svg+xml", read("icon.svg").as_bytes(), true);
    let page = page.replace("{{css}}", &css).replace("{{js}}", &js).replace("{{icon}}", &icon);
    table.push_str("];\n");
    // The script finds its language in the page, so there is one for each that Pi Remote has. English is the first.
    table.push_str("pub static PAGES: &[Page] = &[\n");
    for language in ["en", "de", "az"] {
        let page = tidy(&page).replacen("<html lang=\"en\">", &format!("<html lang=\"{language}\">"), 1);
        let file = format!("{out}/page-{language}.gz");
        fs::write(&file, gzip(page.as_bytes())).unwrap();
        writeln!(table, "Page {{ language: {language:?}, tag: \"\\\"{:x}\\\"\", body: include_bytes!({file:?}) }},", hash(page.as_bytes())).unwrap();
    }
    table.push_str("];\n");
    fs::write(Path::new(&out).join("assets.rs"), table).unwrap();
}
