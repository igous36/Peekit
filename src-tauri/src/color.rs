// ICC color management: converts images to sRGB

use image::{DynamicImage, GrayAlphaImage, GrayImage, RgbImage, RgbaImage};
use moxcms::{ColorProfile, DataColorSpace, Layout, TransferCharacteristics, TransformOptions};

const HDR_PROBE_MIN: u8 = 64;

fn tagged_hdr(p: &ColorProfile) -> bool {
    p.cicp.as_ref().is_some_and(|c| {
        matches!(c.transfer_characteristics, TransferCharacteristics::Smpte2084 | TransferCharacteristics::Hlg)
    })
}

fn convert(src: &ColorProfile, src_layout: Layout, dst_layout: Layout, input: &[u8], pixels: usize) -> Option<Vec<u8>> {
    let dst = ColorProfile::new_srgb();
    let tr = src.create_transform_8bit(src_layout, &dst, dst_layout, TransformOptions::default()).ok()?;
    let (src_ch, dst_ch) = (src_layout.channels(), dst_layout.channels());
    let probe: Vec<u8> = (0..src_ch).map(|i| if src_layout.has_alpha() && i == src_ch - 1 { 255 } else { 128 }).collect();
    let mut probe_out = vec![0u8; dst_ch];
    tr.transform(&probe, &mut probe_out).ok()?;
    if probe_out[0] < HDR_PROBE_MIN {
        return None;
    }
    let mut out = vec![0u8; pixels * dst_ch];
    tr.transform(input, &mut out).ok()?;
    Some(out)
}

pub fn to_srgb(img: DynamicImage, icc: Option<&[u8]>) -> DynamicImage {
    let Some(icc) = icc.filter(|b| !b.is_empty()) else { return img };
    let Ok(src) = ColorProfile::new_from_slice(icc) else { return img };
    if tagged_hdr(&src) {
        return img;
    }
    let (w, h) = (img.width(), img.height());
    let n = (w as usize) * (h as usize);
    let alpha = img.color().has_alpha();
    let converted = match (src.color_space, alpha) {
        (DataColorSpace::Rgb, true) => convert(&src, Layout::Rgba, Layout::Rgba, img.to_rgba8().as_raw(), n)
            .and_then(|v| RgbaImage::from_raw(w, h, v).map(DynamicImage::ImageRgba8)),
        (DataColorSpace::Rgb, false) => convert(&src, Layout::Rgb, Layout::Rgb, img.to_rgb8().as_raw(), n)
            .and_then(|v| RgbImage::from_raw(w, h, v).map(DynamicImage::ImageRgb8)),
        (DataColorSpace::Gray, true) => {
            let la: GrayAlphaImage = img.to_luma_alpha8();
            convert(&src, Layout::GrayAlpha, Layout::Rgba, la.as_raw(), n)
                .and_then(|v| RgbaImage::from_raw(w, h, v).map(DynamicImage::ImageRgba8))
        }
        (DataColorSpace::Gray, false) => {
            let l: GrayImage = img.to_luma8();
            convert(&src, Layout::Gray, Layout::Rgb, l.as_raw(), n)
                .and_then(|v| RgbImage::from_raw(w, h, v).map(DynamicImage::ImageRgb8))
        }
        _ => None,
    };
    converted.unwrap_or(img)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::GenericImageView;

    fn rgb_at(img: &DynamicImage) -> [u8; 3] {
        let p = img.get_pixel(0, 0);
        [p[0], p[1], p[2]]
    }

    #[test]
    fn no_profile_or_bad_profile_is_untouched() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(4, 4, image::Rgb([200, 100, 50])));
        assert_eq!(rgb_at(&to_srgb(img.clone(), None)), [200, 100, 50]);
        assert_eq!(rgb_at(&to_srgb(img.clone(), Some(b""))), [200, 100, 50]);
        assert_eq!(rgb_at(&to_srgb(img, Some(b"not an icc profile"))), [200, 100, 50]);
    }

    #[test]
    fn srgb_profile_is_identity() {
        let icc = ColorProfile::new_srgb().encode().unwrap();
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(4, 4, image::Rgb([200, 100, 50])));
        let out = rgb_at(&to_srgb(img, Some(&icc)));
        for (a, b) in out.iter().zip([200u8, 100, 50]) {
            assert!(a.abs_diff(b) <= 1, "{out:?}");
        }
    }

    #[test]
    fn display_p3_becomes_more_saturated_in_srgb() {
        let icc = ColorProfile::new_display_p3().encode().unwrap();
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(4, 4, image::Rgb([200, 100, 50])));
        let [r, g, b] = rgb_at(&to_srgb(img, Some(&icc)));
        assert!(r > 205 && b < 45, "{r} {g} {b}");
        let rgba = DynamicImage::ImageRgba8(RgbaImage::from_pixel(2, 2, image::Rgba([200, 100, 50, 77])));
        let out = to_srgb(rgba, Some(&icc));
        assert_eq!(out.get_pixel(1, 1)[3], 77);
        assert!(out.get_pixel(1, 1)[0] > 205);
    }

    #[test]
    fn hdr_profiles_are_left_alone() {
        let img = || DynamicImage::ImageRgb8(RgbImage::from_pixel(2, 2, image::Rgb([148, 148, 148])));
        for p in [ColorProfile::new_display_p3_pq(), ColorProfile::new_bt2020_pq(), ColorProfile::new_bt2020_hlg()] {
            assert!(tagged_hdr(&p));
            let icc = p.encode().unwrap();
            assert_eq!(rgb_at(&to_srgb(img(), Some(&icc))), [148, 148, 148]);
        }
        let mut bare = ColorProfile::new_display_p3_pq();
        bare.cicp = None;
        let icc = bare.encode().unwrap();
        let parsed = ColorProfile::new_from_slice(&icc).unwrap();
        assert!(!tagged_hdr(&parsed));
        assert_eq!(rgb_at(&to_srgb(img(), Some(&icc))), [148, 148, 148]);
    }

    #[test]
    fn sdr_profiles_pass_the_probe() {
        let gray = DynamicImage::ImageRgb8(RgbImage::from_pixel(1, 1, image::Rgb([128, 128, 128])));
        for p in [
            ColorProfile::new_srgb(),
            ColorProfile::new_display_p3(),
            ColorProfile::new_adobe_rgb(),
            ColorProfile::new_gray_with_gamma(1.8),
        ] {
            let icc = p.encode().unwrap();
            let [r, ..] = rgb_at(&to_srgb(gray.clone(), Some(&icc)));
            assert!(r >= HDR_PROBE_MIN && (100..=200).contains(&r), "{r}");
        }
    }

    #[test]
    fn gray_profile_turns_into_rgb_gray() {
        let icc = ColorProfile::new_gray_with_gamma(2.2).encode().unwrap();
        let img = DynamicImage::ImageLuma8(GrayImage::from_pixel(3, 3, image::Luma([128])));
        let out = to_srgb(img, Some(&icc));
        let [r, g, b] = rgb_at(&out);
        assert_eq!((r, g), (g, b), "灰还是灰");
        assert_eq!(out.dimensions(), (3, 3));
    }
}
