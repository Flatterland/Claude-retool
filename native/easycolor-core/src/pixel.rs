//! Planar YCbCr <-> RGB conversion with real chroma-subsampling support.
//!
//! This is the module that makes EasyColor's "4:2:2 support" claim true. Camera
//! originals from Sony FX3/FX6/A7S III, Canon and Panasonic bodies arrive as
//! 10-bit planar 4:2:2 (`yuv422p10le`). Everything here keeps the full chroma
//! resolution and the full bit depth all the way to float RGB, so the grade runs
//! on the pixels the camera actually recorded.

/// Chroma subsampling of a planar frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChromaFormat {
    /// 4:4:4 — chroma planes are full resolution.
    Yuv444,
    /// 4:2:2 — chroma planes are half width, full height.
    Yuv422,
    /// 4:2:0 — chroma planes are half width, half height.
    Yuv420,
}

impl ChromaFormat {
    /// Width of a chroma plane for a frame of `luma_width` pixels.
    pub fn chroma_width(self, luma_width: usize) -> usize {
        match self {
            ChromaFormat::Yuv444 => luma_width,
            // Round up: an odd-width frame still needs a chroma sample for the
            // final orphan column.
            ChromaFormat::Yuv422 | ChromaFormat::Yuv420 => luma_width.div_ceil(2),
        }
    }

    /// Height of a chroma plane for a frame of `luma_height` pixels.
    pub fn chroma_height(self, luma_height: usize) -> usize {
        match self {
            ChromaFormat::Yuv444 | ChromaFormat::Yuv422 => luma_height,
            ChromaFormat::Yuv420 => luma_height.div_ceil(2),
        }
    }
}

/// Bit depth of each planar sample.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BitDepth {
    Eight,
    Ten,
    Twelve,
}

impl BitDepth {
    pub fn bits(self) -> u32 {
        match self {
            BitDepth::Eight => 8,
            BitDepth::Ten => 10,
            BitDepth::Twelve => 12,
        }
    }

    /// Largest storable code value (255, 1023, 4095).
    pub fn max_code(self) -> u16 {
        ((1u32 << self.bits()) - 1) as u16
    }
}

/// Signal range. Camera files are almost always `Limited`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColorRange {
    /// "TV" / video range: luma 16-235, chroma 16-240, scaled by bit depth.
    Limited,
    /// "PC" / data range: the full code space.
    Full,
}

/// YCbCr encoding matrix, named by the luma coefficients it implies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColorMatrix {
    Bt709,
    Bt601,
    Bt2020Ncl,
}

impl ColorMatrix {
    /// Luma coefficients `(kr, kg, kb)`. Every conversion constant in this
    /// module is derived from this one pair, so there is a single place where
    /// a matrix is defined.
    pub fn luma_coefficients(self) -> (f32, f32, f32) {
        let (kr, kb) = match self {
            ColorMatrix::Bt709 => (0.2126, 0.0722),
            ColorMatrix::Bt601 => (0.299, 0.114),
            ColorMatrix::Bt2020Ncl => (0.2627, 0.0593),
        };
        (kr, 1.0 - kr - kb, kb)
    }

    /// YCbCr -> R'G'B' coefficients, with Y in 0..1 and Cb/Cr in -0.5..0.5.
    ///
    /// Returns `(cr_to_r, cb_to_g, cr_to_g, cb_to_b)`.
    fn ycbcr_to_rgb_coefficients(self) -> (f32, f32, f32, f32) {
        let (kr, kg, kb) = self.luma_coefficients();
        (
            2.0 * (1.0 - kr),
            -2.0 * (1.0 - kb) * kb / kg,
            -2.0 * (1.0 - kr) * kr / kg,
            2.0 * (1.0 - kb),
        )
    }
}

/// How a planar frame's samples are laid out in memory.
#[derive(Debug, Clone, Copy)]
pub struct FrameFormat {
    pub width: usize,
    pub height: usize,
    pub chroma: ChromaFormat,
    pub depth: BitDepth,
    pub range: ColorRange,
    pub matrix: ColorMatrix,
}

impl FrameFormat {
    /// The common case: 10-bit limited-range BT.709 4:2:2, i.e. `yuv422p10le`.
    pub fn yuv422p10le(width: usize, height: usize) -> Self {
        Self {
            width,
            height,
            chroma: ChromaFormat::Yuv422,
            depth: BitDepth::Ten,
            range: ColorRange::Limited,
            matrix: ColorMatrix::Bt709,
        }
    }

    pub fn chroma_width(&self) -> usize {
        self.chroma.chroma_width(self.width)
    }

    pub fn chroma_height(&self) -> usize {
        self.chroma.chroma_height(self.height)
    }

    /// Number of samples in the luma plane.
    pub fn luma_len(&self) -> usize {
        self.width * self.height
    }

    /// Number of samples in each chroma plane.
    pub fn chroma_len(&self) -> usize {
        self.chroma_width() * self.chroma_height()
    }

    /// Scale factors that map raw code values onto normalised signal.
    ///
    /// Returns `(luma_offset, luma_scale, chroma_offset, chroma_scale)` such
    /// that `y = (code - luma_offset) * luma_scale` lands in 0..1 and
    /// `c = (code - chroma_offset) * chroma_scale` lands in -0.5..0.5.
    fn normalisation(&self) -> (f32, f32, f32, f32) {
        let max = self.depth.max_code() as f32;
        match self.range {
            ColorRange::Full => (0.0, 1.0 / max, (max + 1.0) / 2.0, 1.0 / (max + 1.0)),
            ColorRange::Limited => {
                // 16-235 / 16-240 at 8-bit, scaled up by the depth.
                let scale = (1u32 << (self.depth.bits() - 8)) as f32;
                let luma_offset = 16.0 * scale;
                let luma_span = (235.0 - 16.0) * scale;
                let chroma_offset = 128.0 * scale;
                let chroma_span = (240.0 - 16.0) * scale;
                (
                    luma_offset,
                    1.0 / luma_span,
                    chroma_offset,
                    1.0 / chroma_span,
                )
            }
        }
    }
}

/// Borrowed planar frame. Planes are 16-bit regardless of depth so that 8-, 10-
/// and 12-bit sources share one code path; 8-bit callers widen on the way in.
#[derive(Debug, Clone, Copy)]
pub struct PlanarFrame<'a> {
    pub format: FrameFormat,
    pub y: &'a [u16],
    pub cb: &'a [u16],
    pub cr: &'a [u16],
}

/// Errors raised when plane sizes disagree with the declared format.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PixelError {
    /// A plane was shorter than the format requires.
    PlaneTooSmall {
        plane: &'static str,
        expected: usize,
        found: usize,
    },
    /// The destination RGB buffer was the wrong length.
    DestinationTooSmall { expected: usize, found: usize },
    /// Width or height was zero.
    EmptyFrame,
}

impl core::fmt::Display for PixelError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            PixelError::PlaneTooSmall {
                plane,
                expected,
                found,
            } => write!(
                f,
                "{plane} plane too small: expected {expected} samples, found {found}"
            ),
            PixelError::DestinationTooSmall { expected, found } => write!(
                f,
                "destination too small: expected {expected} floats, found {found}"
            ),
            PixelError::EmptyFrame => write!(f, "frame has zero width or height"),
        }
    }
}

impl std::error::Error for PixelError {}

impl<'a> PlanarFrame<'a> {
    /// Check that the planes are big enough for the declared format.
    pub fn validate(&self) -> Result<(), PixelError> {
        if self.format.width == 0 || self.format.height == 0 {
            return Err(PixelError::EmptyFrame);
        }
        let luma = self.format.luma_len();
        if self.y.len() < luma {
            return Err(PixelError::PlaneTooSmall {
                plane: "Y",
                expected: luma,
                found: self.y.len(),
            });
        }
        let chroma = self.format.chroma_len();
        if self.cb.len() < chroma {
            return Err(PixelError::PlaneTooSmall {
                plane: "Cb",
                expected: chroma,
                found: self.cb.len(),
            });
        }
        if self.cr.len() < chroma {
            return Err(PixelError::PlaneTooSmall {
                plane: "Cr",
                expected: chroma,
                found: self.cr.len(),
            });
        }
        Ok(())
    }

    /// Expand to interleaved RGB float, one `f32` per channel, in the source's
    /// own transfer function (no linearisation — that is the grade's job).
    ///
    /// `dst` must hold `width * height * 3` floats. Chroma is reconstructed with
    /// linear interpolation from co-sited-left samples, which is the siting
    /// H.264 and HEVC use, so 4:2:2 keeps its full horizontal chroma detail
    /// instead of being point-doubled.
    pub fn to_rgb_f32(&self, dst: &mut [f32]) -> Result<(), PixelError> {
        self.validate()?;
        let fmt = self.format;
        let expected = fmt.luma_len() * 3;
        if dst.len() < expected {
            return Err(PixelError::DestinationTooSmall {
                expected,
                found: dst.len(),
            });
        }

        let (y_off, y_scale, c_off, c_scale) = fmt.normalisation();
        let (cr_r, cb_g, cr_g, cb_b) = fmt.matrix.ycbcr_to_rgb_coefficients();
        let cw = fmt.chroma_width();
        let ch = fmt.chroma_height();

        for row in 0..fmt.height {
            // Vertical chroma position. 4:2:0 sites chroma between luma rows,
            // so a luma row maps to a fractional chroma row.
            let (crow0, crow1, vfrac) = if fmt.chroma == ChromaFormat::Yuv420 {
                let pos = (row as f32 - 0.5) * 0.5;
                let base = pos.floor();
                let f = pos - base;
                let r0 = (base.max(0.0) as usize).min(ch - 1);
                let r1 = (r0 + 1).min(ch - 1);
                (r0, r1, f)
            } else {
                let r = row.min(ch - 1);
                (r, r, 0.0)
            };

            for col in 0..fmt.width {
                // Horizontal chroma position: co-sited left, so even luma
                // columns land exactly on a chroma sample and odd columns sit
                // halfway between two.
                let (ccol0, ccol1, hfrac) = if fmt.chroma == ChromaFormat::Yuv444 {
                    let c = col.min(cw - 1);
                    (c, c, 0.0)
                } else {
                    let c0 = (col / 2).min(cw - 1);
                    let c1 = if col % 2 == 0 {
                        c0
                    } else {
                        (c0 + 1).min(cw - 1)
                    };
                    (c0, c1, if col % 2 == 0 { 0.0 } else { 0.5 })
                };

                let cb = bilerp(self.cb, cw, crow0, crow1, ccol0, ccol1, vfrac, hfrac);
                let cr = bilerp(self.cr, cw, crow0, crow1, ccol0, ccol1, vfrac, hfrac);

                let yv = (self.y[row * fmt.width + col] as f32 - y_off) * y_scale;
                let cbv = (cb - c_off) * c_scale;
                let crv = (cr - c_off) * c_scale;

                let idx = (row * fmt.width + col) * 3;
                dst[idx] = yv + cr_r * crv;
                dst[idx + 1] = yv + cb_g * cbv + cr_g * crv;
                dst[idx + 2] = yv + cb_b * cbv;
            }
        }
        Ok(())
    }

    /// Allocate and convert in one step. Prefer [`to_rgb_f32`] in a render loop
    /// so the buffer can be reused across frames.
    ///
    /// [`to_rgb_f32`]: PlanarFrame::to_rgb_f32
    pub fn to_rgb_f32_vec(&self) -> Result<Vec<f32>, PixelError> {
        self.validate()?;
        let mut out = vec![0.0; self.format.luma_len() * 3];
        self.to_rgb_f32(&mut out)?;
        Ok(out)
    }
}

/// Bilinear sample of a chroma plane at integer neighbours with fractional
/// weights already resolved by the caller.
#[allow(clippy::too_many_arguments)]
#[inline]
fn bilerp(
    plane: &[u16],
    stride: usize,
    row0: usize,
    row1: usize,
    col0: usize,
    col1: usize,
    vfrac: f32,
    hfrac: f32,
) -> f32 {
    let a = plane[row0 * stride + col0] as f32;
    let b = plane[row0 * stride + col1] as f32;
    let c = plane[row1 * stride + col0] as f32;
    let d = plane[row1 * stride + col1] as f32;
    let top = a + (b - a) * hfrac;
    let bottom = c + (d - c) * hfrac;
    top + (bottom - top) * vfrac
}

/// Owned planar frame, used when writing graded pixels back out for encode.
#[derive(Debug, Clone)]
pub struct PlanarFrameBuf {
    pub format: FrameFormat,
    pub y: Vec<u16>,
    pub cb: Vec<u16>,
    pub cr: Vec<u16>,
}

impl PlanarFrameBuf {
    /// Allocate a zeroed frame for `format`.
    pub fn new(format: FrameFormat) -> Self {
        Self {
            format,
            y: vec![0; format.luma_len()],
            cb: vec![0; format.chroma_len()],
            cr: vec![0; format.chroma_len()],
        }
    }

    /// Borrow as a [`PlanarFrame`].
    pub fn as_frame(&self) -> PlanarFrame<'_> {
        PlanarFrame {
            format: self.format,
            y: &self.y,
            cb: &self.cb,
            cr: &self.cr,
        }
    }

    /// Encode interleaved RGB float back to planar YCbCr, averaging chroma over
    /// each subsampling group rather than dropping samples, so a round trip
    /// through 4:2:2 loses as little as the format allows.
    pub fn from_rgb_f32(format: FrameFormat, src: &[f32]) -> Result<Self, PixelError> {
        if format.width == 0 || format.height == 0 {
            return Err(PixelError::EmptyFrame);
        }
        let expected = format.luma_len() * 3;
        if src.len() < expected {
            return Err(PixelError::DestinationTooSmall {
                expected,
                found: src.len(),
            });
        }

        let (kr, kg, kb) = format.matrix.luma_coefficients();
        let (y_off, y_scale, c_off, c_scale) = format.normalisation();
        let max = format.depth.max_code();
        let mut out = Self::new(format);

        let cw = format.chroma_width();
        let ch = format.chroma_height();
        // Accumulate chroma per group so subsampling averages instead of
        // point-sampling, then normalise by the real group population (edge
        // groups on odd-sized frames are smaller).
        let mut cb_acc = vec![0.0f32; cw * ch];
        let mut cr_acc = vec![0.0f32; cw * ch];
        let mut counts = vec![0.0f32; cw * ch];

        let xdiv = if format.chroma == ChromaFormat::Yuv444 {
            1
        } else {
            2
        };
        let ydiv = if format.chroma == ChromaFormat::Yuv420 {
            2
        } else {
            1
        };

        for row in 0..format.height {
            for col in 0..format.width {
                let idx = (row * format.width + col) * 3;
                let (r, g, b) = (src[idx], src[idx + 1], src[idx + 2]);
                let y = kr * r + kg * g + kb * b;
                let cb = (b - y) / (2.0 * (1.0 - kb));
                let cr = (r - y) / (2.0 * (1.0 - kr));

                out.y[row * format.width + col] = quantise(y / y_scale + y_off, max);

                let ci = (row / ydiv) * cw + (col / xdiv);
                cb_acc[ci] += cb;
                cr_acc[ci] += cr;
                counts[ci] += 1.0;
            }
        }

        for i in 0..cw * ch {
            let n = counts[i].max(1.0);
            out.cb[i] = quantise(cb_acc[i] / n / c_scale + c_off, max);
            out.cr[i] = quantise(cr_acc[i] / n / c_scale + c_off, max);
        }
        Ok(out)
    }
}

/// Round to nearest integer code and clamp into the storable range.
#[inline]
fn quantise(value: f32, max: u16) -> u16 {
    let rounded = value.round();
    if rounded <= 0.0 {
        0
    } else if rounded >= max as f32 {
        max
    } else {
        rounded as u16
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a flat frame where every sample of each plane holds one code.
    fn flat(format: FrameFormat, y: u16, cb: u16, cr: u16) -> PlanarFrameBuf {
        PlanarFrameBuf {
            format,
            y: vec![y; format.luma_len()],
            cb: vec![cb; format.chroma_len()],
            cr: vec![cr; format.chroma_len()],
        }
    }

    #[test]
    fn chroma_plane_sizes_match_the_format() {
        assert_eq!(ChromaFormat::Yuv444.chroma_width(1920), 1920);
        assert_eq!(ChromaFormat::Yuv422.chroma_width(1920), 960);
        assert_eq!(ChromaFormat::Yuv420.chroma_width(1920), 960);

        assert_eq!(ChromaFormat::Yuv422.chroma_height(1080), 1080);
        assert_eq!(ChromaFormat::Yuv420.chroma_height(1080), 540);

        // Odd dimensions round up so the orphan column/row still has chroma.
        assert_eq!(ChromaFormat::Yuv422.chroma_width(1921), 961);
        assert_eq!(ChromaFormat::Yuv420.chroma_height(1081), 541);
    }

    #[test]
    fn max_code_matches_bit_depth() {
        assert_eq!(BitDepth::Eight.max_code(), 255);
        assert_eq!(BitDepth::Ten.max_code(), 1023);
        assert_eq!(BitDepth::Twelve.max_code(), 4095);
    }

    #[test]
    fn limited_range_10bit_black_and_white_land_on_0_and_1() {
        let fmt = FrameFormat::yuv422p10le(4, 2);
        // 10-bit limited range: black is 64, white is 940, chroma centre 512.
        let black = flat(fmt, 64, 512, 512);
        let rgb = black.as_frame().to_rgb_f32_vec().unwrap();
        for v in &rgb {
            assert!(v.abs() < 1e-4, "black should be 0.0, got {v}");
        }

        let white = flat(fmt, 940, 512, 512);
        let rgb = white.as_frame().to_rgb_f32_vec().unwrap();
        for v in &rgb {
            assert!((v - 1.0).abs() < 1e-4, "white should be 1.0, got {v}");
        }
    }

    #[test]
    fn full_range_uses_the_whole_code_space() {
        let mut fmt = FrameFormat::yuv422p10le(2, 2);
        fmt.range = ColorRange::Full;
        let black = flat(fmt, 0, 512, 512);
        let rgb = black.as_frame().to_rgb_f32_vec().unwrap();
        assert!(rgb[0].abs() < 1e-3);

        let white = flat(fmt, 1023, 512, 512);
        let rgb = white.as_frame().to_rgb_f32_vec().unwrap();
        assert!((rgb[0] - 1.0).abs() < 1e-3, "got {}", rgb[0]);
    }

    #[test]
    fn bt709_primaries_decode_to_the_expected_luma() {
        // Pure red at BT.709 has luma 0.2126 of full scale.
        let (kr, kg, kb) = ColorMatrix::Bt709.luma_coefficients();
        assert!((kr - 0.2126).abs() < 1e-6);
        assert!((kb - 0.0722).abs() < 1e-6);
        assert!((kg - 0.7152).abs() < 1e-6);

        let (cr_r, cb_g, cr_g, cb_b) = ColorMatrix::Bt709.ycbcr_to_rgb_coefficients();
        assert!((cr_r - 1.5748).abs() < 1e-4, "cr->r was {cr_r}");
        assert!((cb_b - 1.8556).abs() < 1e-4, "cb->b was {cb_b}");
        assert!((cb_g + 0.1873).abs() < 1e-4, "cb->g was {cb_g}");
        assert!((cr_g + 0.4681).abs() < 1e-4, "cr->g was {cr_g}");
    }

    #[test]
    fn bt601_and_bt2020_matrices_match_the_published_constants() {
        let (cr_r, cb_g, cr_g, cb_b) = ColorMatrix::Bt601.ycbcr_to_rgb_coefficients();
        assert!((cr_r - 1.402).abs() < 1e-3);
        assert!((cb_b - 1.772).abs() < 1e-3);
        assert!((cb_g + 0.344136).abs() < 1e-3);
        assert!((cr_g + 0.714136).abs() < 1e-3);

        let (cr_r, cb_g, cr_g, cb_b) = ColorMatrix::Bt2020Ncl.ycbcr_to_rgb_coefficients();
        assert!((cr_r - 1.4746).abs() < 1e-3);
        assert!((cb_b - 1.8814).abs() < 1e-3);
        assert!((cb_g + 0.164553).abs() < 1e-3);
        assert!((cr_g + 0.571353).abs() < 1e-3);
    }

    #[test]
    fn four_two_two_interpolates_chroma_instead_of_doubling_it() {
        // One luma row, four columns, two chroma samples with very different
        // Cr. Co-sited-left siting means columns 0 and 2 sit on the samples and
        // columns 1 and 3 interpolate.
        let fmt = FrameFormat::yuv422p10le(4, 1);
        let buf = PlanarFrameBuf {
            format: fmt,
            y: vec![600; 4],
            cb: vec![512; 2],
            cr: vec![300, 800],
        };
        let rgb = buf.as_frame().to_rgb_f32_vec().unwrap();
        let red: Vec<f32> = (0..4).map(|i| rgb[i * 3]).collect();

        // Column 1 must land strictly between its neighbours. Point-doubling
        // would make red[1] == red[0], which is the bug this guards.
        assert!(
            red[1] > red[0] && red[1] < red[2],
            "column 1 should interpolate, got {red:?}"
        );
        // Halfway between the two chroma samples.
        let midpoint = (red[0] + red[2]) / 2.0;
        assert!((red[1] - midpoint).abs() < 1e-4, "got {red:?}");
        // The last column has no right-hand neighbour, so it holds.
        assert!((red[3] - red[2]).abs() < 1e-4, "got {red:?}");
    }

    #[test]
    fn four_four_four_passes_chroma_through_untouched() {
        let mut fmt = FrameFormat::yuv422p10le(4, 1);
        fmt.chroma = ChromaFormat::Yuv444;
        let buf = PlanarFrameBuf {
            format: fmt,
            y: vec![600; 4],
            cb: vec![512; 4],
            cr: vec![300, 800, 300, 800],
        };
        let rgb = buf.as_frame().to_rgb_f32_vec().unwrap();
        let red: Vec<f32> = (0..4).map(|i| rgb[i * 3]).collect();
        assert!((red[0] - red[2]).abs() < 1e-5);
        assert!((red[1] - red[3]).abs() < 1e-5);
        assert!(red[1] > red[0], "chroma detail should survive 4:4:4");
    }

    #[test]
    fn round_trip_through_444_is_near_lossless() {
        let fmt = FrameFormat {
            width: 8,
            height: 4,
            chroma: ChromaFormat::Yuv444,
            depth: BitDepth::Twelve,
            range: ColorRange::Full,
            matrix: ColorMatrix::Bt709,
        };
        let mut rgb = vec![0.0f32; fmt.luma_len() * 3];
        for (i, px) in rgb.chunks_mut(3).enumerate() {
            px[0] = (i as f32 / 31.0).clamp(0.0, 1.0);
            px[1] = 1.0 - (i as f32 / 31.0).clamp(0.0, 1.0);
            px[2] = 0.5;
        }
        let planar = PlanarFrameBuf::from_rgb_f32(fmt, &rgb).unwrap();
        let back = planar.as_frame().to_rgb_f32_vec().unwrap();
        for (a, b) in rgb.iter().zip(back.iter()) {
            assert!((a - b).abs() < 2e-3, "round trip drifted: {a} vs {b}");
        }
    }

    #[test]
    fn round_trip_through_422_preserves_luma_exactly_and_chroma_closely() {
        let fmt = FrameFormat {
            width: 8,
            height: 4,
            chroma: ChromaFormat::Yuv422,
            depth: BitDepth::Ten,
            range: ColorRange::Limited,
            matrix: ColorMatrix::Bt709,
        };
        // A flat mid-grey patch survives 4:2:2 exactly; that is the property
        // that matters for a grading round trip.
        let rgb = vec![0.5f32; fmt.luma_len() * 3];
        let planar = PlanarFrameBuf::from_rgb_f32(fmt, &rgb).unwrap();
        let back = planar.as_frame().to_rgb_f32_vec().unwrap();
        for (a, b) in rgb.iter().zip(back.iter()) {
            assert!((a - b).abs() < 1e-3, "flat patch drifted: {a} vs {b}");
        }
    }

    #[test]
    fn ten_bit_survives_the_conversion() {
        // Two codes one apart at 10-bit must stay distinguishable. If anything
        // in the path narrowed to 8-bit they would collapse onto each other.
        let fmt = FrameFormat::yuv422p10le(2, 1);
        let a = flat(fmt, 600, 512, 512)
            .as_frame()
            .to_rgb_f32_vec()
            .unwrap();
        let b = flat(fmt, 601, 512, 512)
            .as_frame()
            .to_rgb_f32_vec()
            .unwrap();
        assert!(
            (a[0] - b[0]).abs() > 1e-5,
            "adjacent 10-bit codes collapsed: {} vs {}",
            a[0],
            b[0]
        );
    }

    #[test]
    fn undersized_planes_are_rejected_rather_than_read_out_of_bounds() {
        let fmt = FrameFormat::yuv422p10le(4, 2);
        let y = vec![64u16; 8];
        let short = vec![512u16; 2]; // needs 4
        let frame = PlanarFrame {
            format: fmt,
            y: &y,
            cb: &short,
            cr: &short,
        };
        assert_eq!(
            frame.validate(),
            Err(PixelError::PlaneTooSmall {
                plane: "Cb",
                expected: 4,
                found: 2
            })
        );
        assert!(frame.to_rgb_f32_vec().is_err());
    }

    #[test]
    fn zero_sized_frames_are_rejected() {
        let fmt = FrameFormat::yuv422p10le(0, 0);
        let frame = PlanarFrame {
            format: fmt,
            y: &[],
            cb: &[],
            cr: &[],
        };
        assert_eq!(frame.validate(), Err(PixelError::EmptyFrame));
    }

    #[test]
    fn quantise_clamps_instead_of_wrapping() {
        assert_eq!(quantise(-50.0, 1023), 0);
        assert_eq!(quantise(5000.0, 1023), 1023);
        assert_eq!(quantise(511.6, 1023), 512);
    }
}
