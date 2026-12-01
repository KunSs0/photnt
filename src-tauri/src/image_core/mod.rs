use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::imageops::FilterType;
use image::{DynamicImage, GrayImage, ImageError, ImageFormat, Luma, Rgba, RgbaImage};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ComposeError {
    #[error("图像处理错误: {0}")]
    Image(#[from] ImageError),
    #[error("尺寸不合法: {0}")]
    InvalidSize(String),
    #[error("文件系统错误: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy)]
pub struct ComposeOpts {
    pub feather_px: u32,
    pub guard_drift: bool,
    pub max_outside_mad: f32,
}

impl Default for ComposeOpts {
    fn default() -> Self {
        Self {
            feather_px: 12,
            guard_drift: true,
            max_outside_mad: 8.0,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ComposeResult {
    pub image: RgbaImage,
    pub outside_mad: f32,
    pub drift_warning: bool,
}

pub fn save_thumbnail(img: &DynamicImage, dest: &Path, max_side: u32) -> Result<(), ComposeError> {
    let (w, h) = (img.width(), img.height());
    let longest = w.max(h);
    // 超大图先快速粗降采样到 1024 再 Triangle 缩到 256，兼顾清晰度与极速性能
    let stage = if longest > max_side * 4 {
        img.resize(max_side * 4, max_side * 4, FilterType::Nearest)
    } else {
        img.clone()
    };
    let thumb = stage.resize(max_side, max_side, FilterType::Triangle);
    let mut file = std::fs::File::create(dest)?;
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut file, 82);
    enc.encode_image(&thumb.to_rgb8())?;
    Ok(())
}

/// 从磁盘直接解码并生成缩略图，避免额外占用原始文件字节缓冲
pub fn decode_and_save_thumbnail(
    src_path: &Path,
    thumb_dest: &Path,
    max_side: u32,
) -> Result<(u32, u32), ComposeError> {
    let img = image::ImageReader::open(src_path)?
        .with_guessed_format()?
        .decode()?;
    let dims = (img.width(), img.height());
    save_thumbnail(&img, thumb_dest, max_side)?;
    Ok(dims)
}

/// 将 OpenAI 规范的 RGBA 蒙版（alpha=0 表示待重绘区，alpha=255 表示保留区）
/// 转换为 paste-back 权重灰度图（255=取生成图，0=保原图）。
pub fn mask_alpha_to_edit_gray(mask_rgba: &RgbaImage) -> GrayImage {
    let (w, h) = mask_rgba.dimensions();
    let mut gray = GrayImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let alpha = mask_rgba.get_pixel(x, y)[3];
            gray.put_pixel(x, y, Luma([255u8.saturating_sub(alpha)]));
        }
    }
    gray
}

/// 代理上传缩放：当原图长边超过 `max_side` 时等比缩放为 PNG 字节流，减少上传流量与 OOM 风险
pub fn prepare_proxy_png(
    raw_bytes: &[u8],
    max_side: u32,
) -> Result<(Vec<u8>, u32, u32), ComposeError> {
    let img = image::load_from_memory(raw_bytes)?;
    let (w, h) = (img.width(), img.height());
    let longest = w.max(h);
    let target = if max_side > 0 && longest > max_side {
        img.resize(max_side, max_side, FilterType::Lanczos3)
    } else {
        img
    };
    let (tw, th) = (target.width(), target.height());
    let mut buf = Cursor::new(Vec::new());
    target.write_to(&mut buf, ImageFormat::Png)?;
    Ok((buf.into_inner(), tw, th))
}

/// 将蒙版缩放至指定尺寸（与上传代理图尺寸严格对齐，满足 OpenAI images/edits 强约束）
pub fn align_mask_png(
    mask_bytes: &[u8],
    target_w: u32,
    target_h: u32,
) -> Result<Vec<u8>, ComposeError> {
    let img = image::load_from_memory(mask_bytes)?;
    let rgba = img.to_rgba8();
    let aligned = if rgba.dimensions() == (target_w, target_h) {
        rgba
    } else {
        image::imageops::resize(&rgba, target_w, target_h, FilterType::Triangle)
    };
    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(aligned).write_to(&mut buf, ImageFormat::Png)?;
    Ok(buf.into_inner())
}

/// 蒙版局部回贴（paste-back）：蒙版内取生成图，蒙版外保原图，边缘按羽化平滑混合
pub fn compose_patch(
    original: &RgbaImage,
    generated: &RgbaImage,
    mask: &GrayImage,
    opts: &ComposeOpts,
) -> Result<ComposeResult, ComposeError> {
    let (w, h) = original.dimensions();
    if w == 0 || h == 0 {
        return Err(ComposeError::InvalidSize("原图尺寸不能为 0".to_string()));
    }

    let aligned_gen = if generated.dimensions() != (w, h) {
        image::imageops::resize(generated, w, h, FilterType::Lanczos3)
    } else {
        generated.clone()
    };

    let aligned_mask = if mask.dimensions() != (w, h) {
        image::imageops::resize(mask, w, h, FilterType::Triangle)
    } else {
        mask.clone()
    };

    let soft_mask = if opts.feather_px > 0 {
        image::imageops::blur(&aligned_mask, (opts.feather_px as f32 * 0.5).max(0.5))
    } else {
        aligned_mask.clone()
    };

    let mut out = RgbaImage::new(w, h);
    let mut outside_diff_sum = 0.0_f64;
    let mut outside_count = 0_u64;

    for y in 0..h {
        for x in 0..w {
            let orig = original.get_pixel(x, y);
            let gen = aligned_gen.get_pixel(x, y);
            let raw_m = aligned_mask.get_pixel(x, y)[0];
            if raw_m == 0 {
                let diff = (orig[0] as f64 - gen[0] as f64).abs()
                    + (orig[1] as f64 - gen[1] as f64).abs()
                    + (orig[2] as f64 - gen[2] as f64).abs();
                outside_diff_sum += diff / 3.0;
                outside_count += 1;
            }

            let alpha = soft_mask.get_pixel(x, y)[0] as f32 / 255.0;
            let inv = 1.0 - alpha;
            let blended = Rgba([
                (orig[0] as f32 * inv + gen[0] as f32 * alpha).round() as u8,
                (orig[1] as f32 * inv + gen[1] as f32 * alpha).round() as u8,
                (orig[2] as f32 * inv + gen[2] as f32 * alpha).round() as u8,
                (orig[3] as f32 * inv + gen[3] as f32 * alpha).round() as u8,
            ]);
            out.put_pixel(x, y, blended);
        }
    }

    let outside_mad = if outside_count > 0 {
        (outside_diff_sum / outside_count as f64) as f32
    } else {
        0.0
    };

    Ok(ComposeResult {
        image: out,
        outside_mad,
        drift_warning: opts.guard_drift && outside_mad > opts.max_outside_mad,
    })
}

/// 绝不覆盖已有文件的路径生成器：若 `foo.png` 存在，依次生成 `foo_1.png`、`foo_2.png`…
pub fn unique_non_clobber_path(desired: &Path) -> PathBuf {
    if !desired.exists() {
        return desired.to_path_buf();
    }
    let parent = desired.parent().unwrap_or_else(|| Path::new("."));
    let stem = desired
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("export");
    let ext = desired.extension().and_then(|e| e.to_str());

    for idx in 1..=9999 {
        let candidate_name = match ext {
            Some(e) => format!("{stem}_{idx}.{e}"),
            None => format!("{stem}_{idx}"),
        };
        let candidate = parent.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    desired.to_path_buf()
}

/// 按规格重采样/居中裁切并转码落盘（PNG / JPG / WebP）
pub fn export_with_spec(
    src_path: &Path,
    dest_path: &Path,
    target_width: Option<u32>,
    target_height: Option<u32>,
    fit_mode: &str,
    format: &str,
    quality: u8,
) -> Result<PathBuf, ComposeError> {
    let img = image::open(src_path)?;

    let processed = match (target_width, target_height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            if fit_mode == "contain" {
                img.resize(w, h, FilterType::Lanczos3)
            } else {
                img.resize_to_fill(w, h, FilterType::Lanczos3)
            }
        }
        (Some(w), None) if w > 0 => img.resize(w, u32::MAX, FilterType::Lanczos3),
        (None, Some(h)) if h > 0 => img.resize(u32::MAX, h, FilterType::Lanczos3),
        _ => img,
    };

    let safe_dest = unique_non_clobber_path(dest_path);
    if let Some(parent) = safe_dest.parent() {
        std::fs::create_dir_all(parent)?;
    }

    match format.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => {
            let mut file = std::fs::File::create(&safe_dest)?;
            let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(
                &mut file,
                quality.clamp(1, 100),
            );
            enc.encode_image(&processed.to_rgb8())?;
        }
        "webp" => {
            processed.save_with_format(&safe_dest, ImageFormat::WebP)?;
        }
        _ => {
            processed.save_with_format(&safe_dest, ImageFormat::Png)?;
        }
    }

    Ok(safe_dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paste_back_preserves_unmasked_pixels() {
        let orig = RgbaImage::from_pixel(16, 16, Rgba([20, 30, 40, 255]));
        let gen = RgbaImage::from_pixel(16, 16, Rgba([220, 10, 10, 255]));
        let mut mask = GrayImage::from_pixel(16, 16, Luma([0]));
        for y in 6..10 {
            for x in 6..10 {
                mask.put_pixel(x, y, Luma([255]));
            }
        }

        let res = compose_patch(
            &orig,
            &gen,
            &mask,
            &ComposeOpts {
                feather_px: 0,
                guard_drift: true,
                max_outside_mad: 8.0,
            },
        )
        .expect("compose");

        assert_eq!(*res.image.get_pixel(0, 0), Rgba([20, 30, 40, 255]));
        assert_eq!(*res.image.get_pixel(8, 8), Rgba([220, 10, 10, 255]));
        assert!(res.drift_warning);
    }

    #[test]
    fn alpha_mask_maps_transparent_to_edit_weight() {
        let mut rgba = RgbaImage::from_pixel(4, 4, Rgba([0, 0, 0, 255]));
        rgba.put_pixel(1, 1, Rgba([0, 0, 0, 0]));
        let gray = mask_alpha_to_edit_gray(&rgba);
        assert_eq!(gray.get_pixel(0, 0)[0], 0);
        assert_eq!(gray.get_pixel(1, 1)[0], 255);
    }

    #[test]
    fn unique_path_never_overwrites_existing_file() {
        let dir = std::env::temp_dir().join(format!("photnt-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = dir.join("demo.png");
        std::fs::write(&first, b"exists").unwrap();
        let next = unique_non_clobber_path(&first);
        assert_eq!(next.file_name().unwrap().to_str().unwrap(), "demo_1.png");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
