//! Frames coming into the grader.
//!
//! The important path is [`FrameSource::from_planar`]: planar 10-bit 4:2:2
//! straight from a decoder, expanded to float RGB by the core crate with the
//! chroma resolution and bit depth intact. Nothing here ever narrows to 8-bit.

use easycolor_core::pixel::{FrameFormat, PixelError, PlanarFrame};

/// A decoded frame held as interleaved RGBA float, ready to upload.
///
/// RGBA rather than RGB because GPUs do not offer a filterable three-channel
/// 16-bit float format; the alpha channel is the cost of that.
#[derive(Debug, Clone)]
pub struct FrameSource {
    pub width: u32,
    pub height: u32,
    /// `width * height * 4` floats.
    pub rgba: Vec<f32>,
}

// Several constructors are exercised only by the tests until media import is
// wired into the UI (see native/README.md). They are the crate's real entry
// points for decoded footage, not dead weight, so they stay.
#[allow(dead_code)]
impl FrameSource {
    /// Build from planar YCbCr — the 4:2:2 entry point.
    pub fn from_planar(frame: &PlanarFrame<'_>) -> Result<Self, PixelError> {
        let rgb = frame.to_rgb_f32_vec()?;
        Ok(Self::from_rgb(
            frame.format.width as u32,
            frame.format.height as u32,
            &rgb,
        ))
    }

    /// Build from interleaved RGB float, widening to RGBA.
    pub fn from_rgb(width: u32, height: u32, rgb: &[f32]) -> Self {
        let count = (width as usize) * (height as usize);
        let mut rgba = vec![0.0f32; count * 4];
        for i in 0..count {
            let s = i * 3;
            let d = i * 4;
            if s + 2 < rgb.len() {
                rgba[d] = rgb[s];
                rgba[d + 1] = rgb[s + 1];
                rgba[d + 2] = rgb[s + 2];
            }
            rgba[d + 3] = 1.0;
        }
        Self {
            width,
            height,
            rgba,
        }
    }

    /// Build from 8-bit interleaved RGBA, as a still image decoder produces.
    pub fn from_rgba8(width: u32, height: u32, bytes: &[u8]) -> Self {
        let count = (width as usize) * (height as usize);
        let mut rgba = vec![0.0f32; count * 4];
        for (i, slot) in rgba.iter_mut().enumerate() {
            *slot = bytes.get(i).copied().unwrap_or(255) as f32 / 255.0;
        }
        Self {
            width,
            height,
            rgba,
        }
    }

    /// A neutral grey card, used as the startup image so the viewer is never
    /// blank and the scopes always have something to read.
    pub fn grey_card(width: u32, height: u32) -> Self {
        let count = (width as usize) * (height as usize);
        let mut rgba = vec![0.0f32; count * 4];
        for px in rgba.chunks_mut(4) {
            px[0] = 0.18;
            px[1] = 0.18;
            px[2] = 0.18;
            px[3] = 1.0;
        }
        Self {
            width,
            height,
            rgba,
        }
    }

    /// Interleaved RGB view, for the statistics the shot matcher needs.
    pub fn to_rgb(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity((self.rgba.len() / 4) * 3);
        for px in self.rgba.chunks_exact(4) {
            out.extend_from_slice(&px[0..3]);
        }
        out
    }

    /// Bytes to upload. Sound for the same reason as the uniform packing: the
    /// buffer is a plain `f32` slice with no padding.
    pub fn as_bytes(&self) -> &[u8] {
        // SAFETY: f32 has no invalid bit patterns and the slice is contiguous.
        unsafe {
            core::slice::from_raw_parts(
                self.rgba.as_ptr() as *const u8,
                core::mem::size_of_val(&self.rgba[..]),
            )
        }
    }

    /// Bytes per row, for `Queue::write_texture`.
    pub fn bytes_per_row(&self) -> u32 {
        self.width * 4 * core::mem::size_of::<f32>() as u32
    }

    /// Convenience: the format a planar 10-bit 4:2:2 frame arrives in.
    pub fn planar_422_format(width: usize, height: usize) -> FrameFormat {
        FrameFormat::yuv422p10le(width, height)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use easycolor_core::pixel::PlanarFrameBuf;

    #[test]
    fn a_grey_card_is_the_size_asked_for_and_opaque() {
        let f = FrameSource::grey_card(4, 3);
        assert_eq!(f.width, 4);
        assert_eq!(f.height, 3);
        assert_eq!(f.rgba.len(), 4 * 3 * 4);
        assert!(f.rgba.chunks(4).all(|px| px[3] == 1.0));
        assert!((f.rgba[0] - 0.18).abs() < 1e-6);
    }

    #[test]
    fn rgb_widens_to_rgba_with_opaque_alpha() {
        let rgb = vec![0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
        let f = FrameSource::from_rgb(2, 1, &rgb);
        assert_eq!(f.rgba, vec![0.1, 0.2, 0.3, 1.0, 0.4, 0.5, 0.6, 1.0]);
    }

    #[test]
    fn a_short_rgb_buffer_leaves_black_rather_than_panicking() {
        // Claims two pixels, supplies one.
        let f = FrameSource::from_rgb(2, 1, &[0.1, 0.2, 0.3]);
        assert_eq!(f.rgba.len(), 8);
        assert_eq!(&f.rgba[4..8], &[0.0, 0.0, 0.0, 1.0]);
    }

    #[test]
    fn rgb_round_trips_back_out() {
        let rgb = vec![0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
        let f = FrameSource::from_rgb(2, 1, &rgb);
        assert_eq!(f.to_rgb(), rgb);
    }

    #[test]
    fn a_422_frame_becomes_a_source_at_full_size() {
        let fmt = FrameSource::planar_422_format(4, 2);
        let buf = PlanarFrameBuf {
            format: fmt,
            y: vec![940; 8],
            cb: vec![512; 4],
            cr: vec![512; 4],
        };
        let f = FrameSource::from_planar(&buf.as_frame()).unwrap();
        assert_eq!((f.width, f.height), (4, 2));
        assert_eq!(f.rgba.len(), 8 * 4);
        // 10-bit limited-range white.
        assert!((f.rgba[0] - 1.0).abs() < 1e-3, "got {}", f.rgba[0]);
    }

    #[test]
    fn a_malformed_planar_frame_is_reported_not_decoded() {
        let fmt = FrameSource::planar_422_format(4, 2);
        let y = vec![64u16; 8];
        let short = vec![512u16; 1];
        let frame = PlanarFrame {
            format: fmt,
            y: &y,
            cb: &short,
            cr: &short,
        };
        assert!(FrameSource::from_planar(&frame).is_err());
    }

    #[test]
    fn rgba8_normalises_to_zero_one() {
        let f = FrameSource::from_rgba8(1, 1, &[255, 0, 128, 255]);
        assert!((f.rgba[0] - 1.0).abs() < 1e-6);
        assert!(f.rgba[1].abs() < 1e-6);
        assert!((f.rgba[2] - 128.0 / 255.0).abs() < 1e-6);
    }

    #[test]
    fn byte_view_and_row_stride_match_the_buffer() {
        let f = FrameSource::grey_card(4, 2);
        assert_eq!(f.as_bytes().len(), 4 * 2 * 4 * 4);
        assert_eq!(f.bytes_per_row(), 4 * 4 * 4);
    }
}
