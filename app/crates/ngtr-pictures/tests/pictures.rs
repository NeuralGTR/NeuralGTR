use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ExtendedColorType, ImageEncoder, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
use ngtr_pictures::{Unreadable, fit, pages, png, small};

fn write(p: impl Into<DynamicImage>, as_: ImageFormat) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    p.into().write_to(&mut out, as_).unwrap();
    out.into_inner()
}

fn read(jpeg: &[u8]) -> RgbImage {
    assert_eq!(image::guess_format(jpeg).unwrap(), ImageFormat::Jpeg);
    image::load_from_memory(jpeg).unwrap().into_rgb8()
}

fn near(a: Rgb<u8>, b: [u8; 3]) -> bool {
    a.0.iter().zip(b).all(|(a, b)| a.abs_diff(b) < 12)
}

#[test]
fn a_large_picture_is_made_to_fit_and_a_small_one_keeps_its_size() {
    let large = write(RgbImage::from_pixel(2000, 500, Rgb([200, 30, 30])), ImageFormat::Png);
    let p = read(&fit(&large, 1024).unwrap());
    assert_eq!(p.dimensions(), (1024, 256));
    assert!(near(*p.get_pixel(500, 100), [200, 30, 30]));
    let tiny = write(RgbImage::from_pixel(30, 20, Rgb([1, 2, 3])), ImageFormat::Bmp);
    assert_eq!(read(&fit(&tiny, 1024).unwrap()).dimensions(), (30, 20));
}

#[test]
fn what_is_clear_becomes_white_not_black() {
    let clear = write(RgbaImage::from_pixel(8, 8, Rgba([0, 0, 0, 0])), ImageFormat::Png);
    assert!(near(*read(&fit(&clear, 64).unwrap()).get_pixel(4, 4), [255, 255, 255]));
}

#[test]
fn a_photo_is_turned_the_way_it_was_taken() {
    let mut photo = RgbImage::from_pixel(64, 32, Rgb([250, 250, 250]));
    for (x, _, p) in photo.enumerate_pixels_mut() {
        if x < 32 {
            *p = Rgb([10, 10, 200]);
        }
    }
    let mut data = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut data, 95);
    // Orientation 6: turn it a quarter to the right.
    let exif = [
        b"II\x2a\x00\x08\x00\x00\x00\x01\x00".as_slice(),
        b"\x12\x01\x03\x00\x01\x00\x00\x00\x06\x00\x00\x00\x00\x00\x00\x00",
    ]
    .concat();
    encoder.set_exif_metadata(exif).unwrap();
    encoder.write_image(photo.as_raw(), 64, 32, ExtendedColorType::Rgb8).unwrap();
    let p = read(&fit(&data, 1024).unwrap());
    assert_eq!(p.dimensions(), (32, 64));
    assert!(near(*p.get_pixel(16, 8), [10, 10, 200]) && near(*p.get_pixel(16, 56), [250, 250, 250]));
}

#[test]
fn a_copied_picture_keeps_its_colours_where_it_is_half_clear() {
    // Half clear red, as everglass keeps it.
    let data = png(4, 4, &[100, 0, 0, 128].repeat(16), 1024).unwrap();
    let (w, h, back) = small(&data, 1024).unwrap();
    assert_eq!((w, h), (4, 4));
    assert!(back[0].abs_diff(199) < 3 && back[3] == 128, "{:?}", &back[..4]);
    assert_eq!(png(5, 5, &[0; 16], 1024), Err(Unreadable));
}

/// `count` pages, 200 by 100, with a black box on the left half of each.
fn pdf(count: usize) -> Vec<u8> {
    let kids: Vec<String> = (0..count).map(|i| format!("{} 0 R", i + 4)).collect();
    let mut out = format!(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [{}] /Count {count} >>\nendobj\n3 0 obj\n<< /Length 23 >>\nstream\n0 0 0 rg 0 0 100 100 re f\nendstream\nendobj\n",
        kids.join(" ")
    );
    for i in 0..count {
        out += &format!(
            "{} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 3 0 R /Resources << >> >>\nendobj\n",
            i + 4
        );
    }
    out += &format!("trailer\n<< /Size {} /Root 1 0 R >>\n%%EOF", count + 4);
    out.into_bytes()
}

#[test]
fn a_scan_gives_its_first_pages_drawn_on_white() {
    let drawn = pages(&pdf(3), 2, 1600).unwrap();
    assert_eq!(drawn.len(), 2);
    let p = read(&drawn[0]);
    assert_eq!(p.dimensions(), (1600, 800));
    assert!(near(*p.get_pixel(400, 400), [0, 0, 0]) && near(*p.get_pixel(1200, 400), [255, 255, 255]));
}

#[test]
fn what_is_neither_is_refused() {
    assert_eq!(fit(b"not a picture", 1024), Err(Unreadable));
    assert_eq!(pages(b"not a pdf", 20, 1600), Err(Unreadable));
    // A picture cut off in the middle.
    let whole = write(RgbImage::from_pixel(300, 300, Rgb([1, 2, 3])), ImageFormat::Png);
    assert_eq!(fit(&whole[..whole.len() / 2], 1024), Err(Unreadable));
}
