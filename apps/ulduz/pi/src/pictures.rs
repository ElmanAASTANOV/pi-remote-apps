//! Small WebP copies of covers and wide pictures.
use anyhow::{Context, Result, bail};
use fast_image_resize::{IntoImageView, ResizeAlg, ResizeOptions, Resizer, FilterType, images::Image};
use image::{DynamicImage, ImageReader, Limits};
use std::{fs::File, io::{BufReader, Cursor}, os::unix::{fs::FileExt, process::CommandExt}, path::{Path, PathBuf}, process::Command};

/// Memory that opening one picture may take. A photo of 30 megapixels fits.
const MOST: u64 = 96 << 20;

pub fn widths(role: &str) -> [u32; 2] { if role == "cover" { [360, 720] } else { [900, 1800] } }
pub fn file(prefix: &Path, width: u32) -> PathBuf { PathBuf::from(format!("{}-{width}.webp", prefix.display())) }

/// Runs `make` in a program of its own, so its memory is gone when it is done. It steps back whenever a movie needs the processor.
pub fn make_apart(source: &Path, at: u64, length: u64, prefix: &Path, widths: [u32; 2]) -> Result<(u32, u32, String)> {
    let mut c = Command::new(std::env::current_exe()?);
    c.arg("picture").arg(source).arg(at.to_string()).arg(length.to_string()).arg(prefix).args(widths.map(|w| w.to_string()));
    // SAFETY: nice only changes the priority of the new process and is safe between fork and exec
    unsafe { c.pre_exec(|| { libc::nice(19); Ok(()) }) };
    let out = c.output()?;
    if !out.status.success() { bail!("{}", String::from_utf8_lossy(&out.stderr).trim()) }
    let text = String::from_utf8(out.stdout)?;
    let mut parts = text.split_whitespace();
    let mut next = || parts.next().context("no answer");
    Ok((next()?.parse()?, next()?.parse()?, next()?.to_string()))
}

/// Answers with the size of the original and its main colour.
pub fn make(source: &Path, at: u64, length: u64, prefix: &Path, widths: &[u32]) -> Result<(u32, u32, String)> {
    let f = File::open(source)?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(MOST);
    let im = if length > 0 {
        if length > 20 << 20 { bail!("the picture inside the movie is too large") }
        let mut b = vec![0; length as usize];
        f.read_exact_at(&mut b, at)?;
        let mut r = ImageReader::new(Cursor::new(b)).with_guessed_format()?;
        r.limits(limits);
        r.decode()?
    } else {
        let mut r = ImageReader::new(BufReader::new(f)).with_guessed_format()?;
        r.limits(limits);
        r.decode()?
    };
    let im = DynamicImage::ImageRgb8(im.into_rgb8());
    let (w, h) = (im.width(), im.height());
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::CatmullRom));
    let mut resizer = Resizer::new();
    let mut shrink = |w2: u32, h2: u32| -> Result<Image> {
        let mut small = Image::new(w2, h2, im.pixel_type().context("odd pixels")?);
        resizer.resize(&im, &mut small, &options)?;
        Ok(small)
    };
    for &width in widths {
        // never larger than the original; the page asks for the same name all the same
        let w2 = width.min(w);
        let h2 = ((h as f64 * w2 as f64 / w as f64).round() as u32).max(1);
        let small = shrink(w2, h2)?;
        let packed = webp::Encoder::from_rgb(small.buffer(), w2, h2).encode(78.0);
        crate::library::write_whole(&file(prefix, width), &packed)?;
    }
    let dot = shrink(1, 1)?;
    let c = dot.buffer();
    Ok((w, h, format!("{:02x}{:02x}{:02x}", c[0], c[1], c[2])))
}
