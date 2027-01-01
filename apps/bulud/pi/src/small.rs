//! Small pictures. The browser makes them while it sends a photo, so the Pi has nothing to do. Only for files that came
//! another way, such as over the drive, a program of its own makes one at a time, and its memory is gone when it is done.
use crate::store::lock;
use anyhow::{Context, Result, anyhow, bail};
use image::{DynamicImage, GrayImage, ImageDecoder, ImageReader, Limits, RgbImage, codecs::jpeg::JpegEncoder, imageops::FilterType, metadata::Orientation};
use jpeg_decoder::{CodingProcess, PixelFormat};
use std::{fs::File, io::{BufRead, BufReader, Seek}, os::unix::process::CommandExt, path::Path, process::{Command, Stdio}, sync::Mutex, time::{Duration, Instant}};

/// For lists, and for a first look at a whole photo.
pub const WIDTHS: [u32; 2] = [400, 1600];
/// The first Pi has 430 MB for everything.
const MOST: usize = 64 << 20;
/// This kind of JPEG needs all of its dots in memory at once.
const MOST_PROGRESSIVE: usize = 16_000_000;
const PATIENCE: Duration = Duration::from_secs(40);
static ONE: Mutex<()> = Mutex::new(());

pub fn can(name: &str) -> bool { matches!(name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).as_deref(), Some("jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp")) }

/// Runs `make` in a program of its own, behind everybody else.
pub fn make_apart(source: &Path, target: &Path, width: u32) -> Result<()> {
    let _one = lock(&ONE);
    if target.exists() { return Ok(()) }
    std::fs::create_dir_all(target.parent().context("no folder")?)?;
    let mut c = Command::new(std::env::current_exe()?);
    c.arg("small").arg(source).arg(target).arg(width.to_string()).stdin(Stdio::null()).stdout(Stdio::null());
    // SAFETY: nice only changes the priority of the new process and is safe between fork and exec
    unsafe { c.pre_exec(|| { libc::nice(10); Ok(()) }) };
    let mut child = c.spawn()?;
    let begun = Instant::now();
    let mut pause = 4;
    loop {
        if let Some(s) = child.try_wait()? { if s.success() { return Ok(()) } bail!("no small picture") }
        if begun.elapsed() > PATIENCE { let _ = child.kill(); let _ = child.wait(); bail!("this picture takes too long") }
        std::thread::sleep(Duration::from_millis(pause));
        pause = (pause * 2).min(60);
    }
}

pub fn make(source: &Path, target: &Path, size: u32) -> Result<()> {
    let mut file = BufReader::new(File::open(source)?);
    let mut im = if file.fill_buf().is_ok_and(|b| b.starts_with(&[0xff, 0xd8])) { jpeg(file, size)? } else { other(file)? };
    let long = im.width().max(im.height());
    if long > size {
        // first quickly to twice the size, and then well
        if long > size * 3 { im = im.thumbnail(size * 2, size * 2) }
        im = im.resize(size, size, FilterType::Triangle);
    }
    // what one can see through becomes white
    let rgb = if im.color().has_alpha() {
        let a = im.to_rgba8();
        RgbImage::from_fn(a.width(), a.height(), |x, y| { let p = a.get_pixel(x, y).0; image::Rgb([0, 1, 2].map(|i| ((p[i] as u32 * p[3] as u32 + 255 * (255 - p[3] as u32)) / 255) as u8)) })
    } else { im.into_rgb8() };
    let mut out = Vec::new();
    rgb.write_with_encoder(JpegEncoder::new_with_quality(&mut out, 80))?;
    let part = target.with_extension("part");
    std::fs::write(&part, out)?;
    Ok(std::fs::rename(part, target)?)
}

/// Unpacks only as many dots as needed: a photo then takes a fraction of the time and the memory.
fn jpeg(file: impl BufRead, size: u32) -> Result<DynamicImage> {
    let mut d = jpeg_decoder::Decoder::new(file);
    d.set_max_decoding_buffer_size(MOST);
    d.read_info()?;
    let info = d.info().context("no picture inside")?;
    let (w, h) = (info.width as usize, info.height as usize);
    if info.coding_process == CodingProcess::DctProgressive && w * h > MOST_PROGRESSIVE { bail!("too many dots") }
    let long = w.max(h).max(1);
    let wanted = |side: usize| (side * size as usize).div_ceil(long).min(side) as u16;
    let (w, h) = d.scale(wanted(w), wanted(h))?;
    let dots = d.decode()?;
    let (w, h) = (w as u32, h as u32);
    let im: Option<DynamicImage> = match info.pixel_format {
        PixelFormat::L8 => GrayImage::from_raw(w, h, dots).map(Into::into),
        PixelFormat::RGB24 => RgbImage::from_raw(w, h, dots).map(Into::into),
        PixelFormat::CMYK32 => RgbImage::from_raw(w, h, dots.as_chunks::<4>().0.iter().flat_map(|p| [0, 1, 2].map(|i| ((255 - p[i] as u32) * (255 - p[3] as u32) / 255) as u8)).collect()).map(Into::into),
        PixelFormat::L16 => None,
    };
    let mut im = im.ok_or_else(|| anyhow!("this kind of picture is not known"))?;
    // phones save photos lying on their side, with a note
    if let Some(o) = d.exif_data().and_then(Orientation::from_exif_chunk) { im.apply_orientation(o) }
    Ok(im)
}
fn other(file: impl BufRead + Seek) -> Result<DynamicImage> {
    let mut r = ImageReader::new(file).with_guessed_format()?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(MOST as u64);
    r.limits(limits);
    let mut d = r.into_decoder()?;
    let o = d.orientation()?;
    let mut im = DynamicImage::from_decoder(d)?;
    im.apply_orientation(o);
    Ok(im)
}
