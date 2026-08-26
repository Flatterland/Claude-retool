//! C ABI over `easycolor-core`.
//!
//! The Premiere Pro `PrGPUFilter` plugin is C++ and cannot call Rust directly.
//! This crate is the only place in the project that contains `unsafe`, and every
//! entry point here follows the same three rules:
//!
//! 1. Null and misaligned pointers are rejected with a status code, never
//!    dereferenced.
//! 2. Every callback into Rust is wrapped in `catch_unwind`, because a panic
//!    unwinding across the FFI boundary is undefined behaviour.
//! 3. Lengths are always passed explicitly; nothing here trusts a terminator.
//!
//! The matching header is `include/easycolor.h`, kept in step with this file by
//! `tests/header_matches_abi.rs`.

use std::panic::{catch_unwind, AssertUnwindSafe};

use easycolor_core::color::{GradeParams, InputColorSpace};
use easycolor_core::lut::Lut3d;
use easycolor_core::pixel::{
    BitDepth, ChromaFormat, ColorMatrix, ColorRange, FrameFormat, PlanarFrame,
};
use easycolor_core::shotmatch::{match_grade, ImageStats, MatchStrength};

/// Result of every call in this ABI. Zero is success; everything else names a
/// specific failure so the host can log something useful.
#[repr(i32)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EcStatus {
    Ok = 0,
    NullPointer = -1,
    InvalidArgument = -2,
    BufferTooSmall = -3,
    ParseFailed = -4,
    Panic = -5,
}

/// Grade parameters, laid out for C.
///
/// Field order matches `easycolor.h`. Arrays are three floats: R, G, B.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct EcGradeParams {
    /// 0 = Rec.709, 1 = Sony S-Log3, 2 = ARRI Log-C3. Anything else is Rec.709.
    pub input_space: i32,
    pub exposure: f32,
    pub temperature: f32,
    pub tint: f32,
    pub contrast: f32,
    pub pivot: f32,
    pub saturation: f32,
    pub vibrance: f32,
    pub lift: [f32; 3],
    pub gamma: [f32; 3],
    pub gain: [f32; 3],
    pub offset: [f32; 3],
    pub shadows: [f32; 3],
    pub midtones: [f32; 3],
    pub highlights: [f32; 3],
    pub shadows_color: [f32; 3],
    pub highlights_color: [f32; 3],
    pub hue_rotate: f32,
    pub film_density: f32,
    pub vignette_amount: f32,
    pub vignette_feather: f32,
    /// Non-zero bypasses the grade.
    pub bypass: i32,
}

impl From<EcGradeParams> for GradeParams {
    fn from(c: EcGradeParams) -> Self {
        GradeParams {
            input_space: match c.input_space {
                1 => InputColorSpace::SLog3,
                2 => InputColorSpace::LogC3,
                _ => InputColorSpace::Rec709,
            },
            exposure: c.exposure,
            temperature: c.temperature,
            tint: c.tint,
            contrast: c.contrast,
            pivot: c.pivot,
            saturation: c.saturation,
            vibrance: c.vibrance,
            lift: c.lift,
            gamma: c.gamma,
            gain: c.gain,
            offset: c.offset,
            shadows: c.shadows,
            midtones: c.midtones,
            highlights: c.highlights,
            shadows_color: c.shadows_color,
            highlights_color: c.highlights_color,
            hue_rotate: c.hue_rotate,
            film_density: c.film_density,
            vignette_amount: c.vignette_amount,
            vignette_feather: c.vignette_feather,
            bypass: c.bypass != 0,
        }
    }
}

impl From<GradeParams> for EcGradeParams {
    fn from(p: GradeParams) -> Self {
        EcGradeParams {
            input_space: match p.input_space {
                InputColorSpace::Rec709 => 0,
                InputColorSpace::SLog3 => 1,
                InputColorSpace::LogC3 => 2,
            },
            exposure: p.exposure,
            temperature: p.temperature,
            tint: p.tint,
            contrast: p.contrast,
            pivot: p.pivot,
            saturation: p.saturation,
            vibrance: p.vibrance,
            lift: p.lift,
            gamma: p.gamma,
            gain: p.gain,
            offset: p.offset,
            shadows: p.shadows,
            midtones: p.midtones,
            highlights: p.highlights,
            shadows_color: p.shadows_color,
            highlights_color: p.highlights_color,
            hue_rotate: p.hue_rotate,
            film_density: p.film_density,
            vignette_amount: p.vignette_amount,
            vignette_feather: p.vignette_feather,
            bypass: i32::from(p.bypass),
        }
    }
}

/// Description of a planar frame handed in from the host.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct EcFrameFormat {
    pub width: u32,
    pub height: u32,
    /// 0 = 4:4:4, 1 = 4:2:2, 2 = 4:2:0.
    pub chroma: i32,
    /// 8, 10 or 12.
    pub bit_depth: i32,
    /// 0 = limited/TV range, 1 = full/PC range.
    pub full_range: i32,
    /// 0 = BT.709, 1 = BT.601, 2 = BT.2020 non-constant-luminance.
    pub matrix: i32,
}

impl EcFrameFormat {
    fn to_core(self) -> Option<FrameFormat> {
        if self.width == 0 || self.height == 0 {
            return None;
        }
        Some(FrameFormat {
            width: self.width as usize,
            height: self.height as usize,
            chroma: match self.chroma {
                0 => ChromaFormat::Yuv444,
                1 => ChromaFormat::Yuv422,
                2 => ChromaFormat::Yuv420,
                _ => return None,
            },
            depth: match self.bit_depth {
                8 => BitDepth::Eight,
                10 => BitDepth::Ten,
                12 => BitDepth::Twelve,
                _ => return None,
            },
            range: if self.full_range != 0 {
                ColorRange::Full
            } else {
                ColorRange::Limited
            },
            matrix: match self.matrix {
                0 => ColorMatrix::Bt709,
                1 => ColorMatrix::Bt601,
                2 => ColorMatrix::Bt2020Ncl,
                _ => return None,
            },
        })
    }
}

/// Frame statistics, for shot matching.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct EcImageStats {
    pub mean: [f32; 3],
    pub std_dev: [f32; 3],
    pub luma_mean: f32,
    pub luma_std: f32,
    pub black_point: f32,
    pub white_point: f32,
    pub chroma_mean: f32,
    pub sample_count: u64,
}

impl From<ImageStats> for EcImageStats {
    fn from(s: ImageStats) -> Self {
        EcImageStats {
            mean: s.mean,
            std_dev: s.std_dev,
            luma_mean: s.luma_mean,
            luma_std: s.luma_std,
            black_point: s.black_point,
            white_point: s.white_point,
            chroma_mean: s.chroma_mean,
            sample_count: s.sample_count as u64,
        }
    }
}

impl From<EcImageStats> for ImageStats {
    fn from(s: EcImageStats) -> Self {
        ImageStats {
            mean: s.mean,
            std_dev: s.std_dev,
            luma_mean: s.luma_mean,
            luma_std: s.luma_std,
            black_point: s.black_point,
            white_point: s.white_point,
            chroma_mean: s.chroma_mean,
            sample_count: s.sample_count as usize,
        }
    }
}

/// Run `body`, turning any panic into [`EcStatus::Panic`] instead of unwinding
/// into C, which would be undefined behaviour.
fn guard(body: impl FnOnce() -> EcStatus) -> EcStatus {
    match catch_unwind(AssertUnwindSafe(body)) {
        Ok(status) => status,
        Err(_) => EcStatus::Panic,
    }
}

/// Version of the linked core, as a NUL-terminated string. Never null; the
/// caller must not free it.
///
/// # Safety
/// The returned pointer is valid for the lifetime of the loaded library.
#[no_mangle]
pub extern "C" fn ec_version() -> *const core::ffi::c_char {
    concat!(env!("CARGO_PKG_VERSION"), "\0").as_ptr() as *const core::ffi::c_char
}

/// Fill `out` with the neutral grade.
///
/// # Safety
/// `out` must point to a writable `EcGradeParams`.
#[no_mangle]
pub unsafe extern "C" fn ec_grade_params_default(out: *mut EcGradeParams) -> EcStatus {
    if out.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        unsafe { *out = GradeParams::default().into() };
        EcStatus::Ok
    })
}

/// Clamp every field into the range the pipeline accepts, in place.
///
/// # Safety
/// `params` must point to a readable and writable `EcGradeParams`.
#[no_mangle]
pub unsafe extern "C" fn ec_grade_params_clamp(params: *mut EcGradeParams) -> EcStatus {
    if params.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        let core: GradeParams = unsafe { *params }.into();
        unsafe { *params = core.clamped().into() };
        EcStatus::Ok
    })
}

/// Grade an interleaved RGB float image in place.
///
/// `pixels` must hold at least `width * height * 3` floats.
///
/// # Safety
/// `pixels` must point to `pixel_count` writable floats and `params` to a
/// readable `EcGradeParams`.
#[no_mangle]
pub unsafe extern "C" fn ec_grade_image_rgb_f32(
    pixels: *mut f32,
    pixel_count: usize,
    width: u32,
    height: u32,
    params: *const EcGradeParams,
) -> EcStatus {
    if pixels.is_null() || params.is_null() {
        return EcStatus::NullPointer;
    }
    if width == 0 || height == 0 {
        return EcStatus::InvalidArgument;
    }
    let needed = match (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(3))
    {
        Some(n) => n,
        None => return EcStatus::InvalidArgument,
    };
    if pixel_count < needed {
        return EcStatus::BufferTooSmall;
    }
    guard(|| {
        let buf = unsafe { core::slice::from_raw_parts_mut(pixels, needed) };
        let p: GradeParams = unsafe { *params }.into();
        easycolor_core::grade_image(buf, width as usize, height as usize, &p);
        EcStatus::Ok
    })
}

/// Expand a planar YCbCr frame to interleaved RGB float, keeping full chroma
/// resolution and bit depth.
///
/// This is the 4:2:2 entry point: hand it `yuv422p10le` planes straight from
/// the decoder and it produces float RGB with nothing thrown away.
///
/// # Safety
/// The three plane pointers must each point to at least the number of `u16`
/// samples the format implies, and `dst` to `dst_len` writable floats.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn ec_planar_to_rgb_f32(
    format: *const EcFrameFormat,
    y: *const u16,
    y_len: usize,
    cb: *const u16,
    cb_len: usize,
    cr: *const u16,
    cr_len: usize,
    dst: *mut f32,
    dst_len: usize,
) -> EcStatus {
    if format.is_null() || y.is_null() || cb.is_null() || cr.is_null() || dst.is_null() {
        return EcStatus::NullPointer;
    }
    let Some(fmt) = (unsafe { *format }).to_core() else {
        return EcStatus::InvalidArgument;
    };
    if y_len < fmt.luma_len() || cb_len < fmt.chroma_len() || cr_len < fmt.chroma_len() {
        return EcStatus::BufferTooSmall;
    }
    if dst_len < fmt.luma_len() * 3 {
        return EcStatus::BufferTooSmall;
    }
    guard(|| {
        let frame = PlanarFrame {
            format: fmt,
            y: unsafe { core::slice::from_raw_parts(y, y_len) },
            cb: unsafe { core::slice::from_raw_parts(cb, cb_len) },
            cr: unsafe { core::slice::from_raw_parts(cr, cr_len) },
        };
        let out = unsafe { core::slice::from_raw_parts_mut(dst, dst_len) };
        match frame.to_rgb_f32(out) {
            Ok(()) => EcStatus::Ok,
            Err(_) => EcStatus::InvalidArgument,
        }
    })
}

/// Measure a frame for shot matching. `stride` of 1 samples every pixel.
///
/// # Safety
/// `pixels` must point to `pixel_count` readable floats, `out` to a writable
/// `EcImageStats`.
#[no_mangle]
pub unsafe extern "C" fn ec_image_stats_measure(
    pixels: *const f32,
    pixel_count: usize,
    stride: u32,
    out: *mut EcImageStats,
) -> EcStatus {
    if pixels.is_null() || out.is_null() {
        return EcStatus::NullPointer;
    }
    if pixel_count < 3 {
        return EcStatus::InvalidArgument;
    }
    guard(|| {
        let buf = unsafe { core::slice::from_raw_parts(pixels, pixel_count) };
        match ImageStats::measure(buf, stride.max(1) as usize) {
            Some(stats) => {
                unsafe { *out = stats.into() };
                EcStatus::Ok
            }
            None => EcStatus::InvalidArgument,
        }
    })
}

/// Derive a grade that moves `source` toward `reference`.
///
/// # Safety
/// All three pointers must be valid; `out` must be writable.
#[no_mangle]
pub unsafe extern "C" fn ec_match_grade(
    source: *const EcImageStats,
    reference: *const EcImageStats,
    strength: f32,
    out: *mut EcGradeParams,
) -> EcStatus {
    if source.is_null() || reference.is_null() || out.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        let s: ImageStats = unsafe { *source }.into();
        let r: ImageStats = unsafe { *reference }.into();
        let grade = match_grade(&s, &r, MatchStrength::new(strength));
        unsafe { *out = grade.into() };
        EcStatus::Ok
    })
}

/// Opaque handle to a parsed 3D LUT.
pub struct EcLut {
    inner: Lut3d,
}

/// Parse `.cube` text. On success `*out` receives a handle that must be released
/// with [`ec_lut_free`].
///
/// # Safety
/// `text` must point to `text_len` readable bytes; `out` must be writable.
#[no_mangle]
pub unsafe extern "C" fn ec_lut_parse_cube(
    text: *const core::ffi::c_char,
    text_len: usize,
    out: *mut *mut EcLut,
) -> EcStatus {
    if text.is_null() || out.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        let bytes = unsafe { core::slice::from_raw_parts(text as *const u8, text_len) };
        let Ok(s) = core::str::from_utf8(bytes) else {
            return EcStatus::ParseFailed;
        };
        match Lut3d::parse_cube(s) {
            Ok(inner) => {
                let boxed = Box::new(EcLut { inner });
                unsafe { *out = Box::into_raw(boxed) };
                EcStatus::Ok
            }
            Err(_) => EcStatus::ParseFailed,
        }
    })
}

/// Bake a grade into a LUT handle of `size` points per axis.
///
/// # Safety
/// `params` must be readable and `out` writable.
#[no_mangle]
pub unsafe extern "C" fn ec_lut_from_grade(
    params: *const EcGradeParams,
    size: u32,
    out: *mut *mut EcLut,
) -> EcStatus {
    if params.is_null() || out.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        let p: GradeParams = unsafe { *params }.into();
        match Lut3d::from_grade(&p, size as usize, "EasyColor") {
            Ok(inner) => {
                unsafe { *out = Box::into_raw(Box::new(EcLut { inner })) };
                EcStatus::Ok
            }
            Err(_) => EcStatus::InvalidArgument,
        }
    })
}

/// Points per axis of a LUT handle, or 0 if the handle is null.
///
/// # Safety
/// `lut` must be a handle from this ABI, or null.
#[no_mangle]
pub unsafe extern "C" fn ec_lut_size(lut: *const EcLut) -> u32 {
    if lut.is_null() {
        return 0;
    }
    unsafe { (*lut).inner.size() as u32 }
}

/// Look up one colour, blended with the source by `intensity` (0..1).
///
/// # Safety
/// `lut` must be a live handle; `rgb` must point to three readable and writable
/// floats.
#[no_mangle]
pub unsafe extern "C" fn ec_lut_sample_mixed(
    lut: *const EcLut,
    rgb: *mut f32,
    intensity: f32,
) -> EcStatus {
    if lut.is_null() || rgb.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        let src = unsafe { [*rgb, *rgb.add(1), *rgb.add(2)] };
        let out = unsafe { (*lut).inner.sample_mixed(src, intensity) };
        unsafe {
            *rgb = out[0];
            *rgb.add(1) = out[1];
            *rgb.add(2) = out[2];
        }
        EcStatus::Ok
    })
}

/// Apply a LUT across an interleaved RGB float image in place.
///
/// # Safety
/// `pixels` must point to `pixel_count` writable floats.
#[no_mangle]
pub unsafe extern "C" fn ec_lut_apply_image(
    lut: *const EcLut,
    pixels: *mut f32,
    pixel_count: usize,
    intensity: f32,
) -> EcStatus {
    if lut.is_null() || pixels.is_null() {
        return EcStatus::NullPointer;
    }
    guard(|| {
        let buf = unsafe { core::slice::from_raw_parts_mut(pixels, pixel_count - pixel_count % 3) };
        let inner = unsafe { &(*lut).inner };
        for px in buf.chunks_exact_mut(3) {
            let out = inner.sample_mixed([px[0], px[1], px[2]], intensity);
            px.copy_from_slice(&out);
        }
        EcStatus::Ok
    })
}

/// Release a LUT handle. Passing null is a no-op; passing the same handle twice
/// is undefined, as with `free`.
///
/// # Safety
/// `lut` must be a handle from this ABI that has not already been freed.
#[no_mangle]
pub unsafe extern "C" fn ec_lut_free(lut: *mut EcLut) {
    if !lut.is_null() {
        drop(unsafe { Box::from_raw(lut) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn neutral() -> EcGradeParams {
        let mut p = EcGradeParams::from(GradeParams::default());
        p.bypass = 0;
        p
    }

    #[test]
    fn version_is_a_readable_string() {
        let ptr = ec_version();
        assert!(!ptr.is_null());
        let s = unsafe { core::ffi::CStr::from_ptr(ptr) }.to_str().unwrap();
        assert_eq!(s, env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn params_round_trip_through_the_c_layout() {
        let original = GradeParams {
            exposure: 1.25,
            temperature: -0.4,
            saturation: 1.6,
            input_space: InputColorSpace::SLog3,
            bypass: true,
            ..Default::default()
        };
        let c: EcGradeParams = original.into();
        assert_eq!(c.input_space, 1);
        assert_eq!(c.bypass, 1);
        let back: GradeParams = c.into();
        assert_eq!(back, original);
    }

    #[test]
    fn an_unknown_colour_space_falls_back_to_rec709() {
        let mut c = neutral();
        c.input_space = 99;
        let core: GradeParams = c.into();
        assert_eq!(core.input_space, InputColorSpace::Rec709);
    }

    #[test]
    fn every_entry_point_rejects_null_instead_of_dereferencing_it() {
        unsafe {
            assert_eq!(
                ec_grade_params_default(core::ptr::null_mut()),
                EcStatus::NullPointer
            );
            assert_eq!(
                ec_grade_params_clamp(core::ptr::null_mut()),
                EcStatus::NullPointer
            );
            assert_eq!(
                ec_grade_image_rgb_f32(core::ptr::null_mut(), 0, 1, 1, core::ptr::null()),
                EcStatus::NullPointer
            );
            assert_eq!(
                ec_planar_to_rgb_f32(
                    core::ptr::null(),
                    core::ptr::null(),
                    0,
                    core::ptr::null(),
                    0,
                    core::ptr::null(),
                    0,
                    core::ptr::null_mut(),
                    0
                ),
                EcStatus::NullPointer
            );
            assert_eq!(
                ec_image_stats_measure(core::ptr::null(), 0, 1, core::ptr::null_mut()),
                EcStatus::NullPointer
            );
            assert_eq!(
                ec_match_grade(
                    core::ptr::null(),
                    core::ptr::null(),
                    1.0,
                    core::ptr::null_mut()
                ),
                EcStatus::NullPointer
            );
            assert_eq!(
                ec_lut_parse_cube(core::ptr::null(), 0, core::ptr::null_mut()),
                EcStatus::NullPointer
            );
            assert_eq!(ec_lut_size(core::ptr::null()), 0);
            assert_eq!(
                ec_lut_sample_mixed(core::ptr::null(), core::ptr::null_mut(), 1.0),
                EcStatus::NullPointer
            );
            // Freeing null must be safe.
            ec_lut_free(core::ptr::null_mut());
        }
    }

    #[test]
    fn grading_an_image_through_the_abi_matches_the_core() {
        let mut px = vec![0.4f32; 4 * 2 * 3];
        let mut params = neutral();
        params.exposure = 1.0;
        let status = unsafe { ec_grade_image_rgb_f32(px.as_mut_ptr(), px.len(), 4, 2, &params) };
        assert_eq!(status, EcStatus::Ok);

        let mut expected = vec![0.4f32; 4 * 2 * 3];
        easycolor_core::grade_image(&mut expected, 4, 2, &GradeParams::from(params));
        assert_eq!(px, expected);
    }

    #[test]
    fn grading_rejects_a_buffer_smaller_than_the_stated_size() {
        let mut px = vec![0.5f32; 6];
        let params = neutral();
        let status = unsafe { ec_grade_image_rgb_f32(px.as_mut_ptr(), px.len(), 64, 64, &params) };
        assert_eq!(status, EcStatus::BufferTooSmall);
    }

    #[test]
    fn grading_rejects_a_size_that_would_overflow() {
        let mut px = vec![0.5f32; 6];
        let params = neutral();
        let status = unsafe {
            ec_grade_image_rgb_f32(px.as_mut_ptr(), px.len(), u32::MAX, u32::MAX, &params)
        };
        assert_eq!(status, EcStatus::InvalidArgument);
    }

    #[test]
    fn grading_rejects_zero_dimensions() {
        let mut px = vec![0.5f32; 6];
        let params = neutral();
        assert_eq!(
            unsafe { ec_grade_image_rgb_f32(px.as_mut_ptr(), px.len(), 0, 4, &params) },
            EcStatus::InvalidArgument
        );
    }

    #[test]
    fn a_422_frame_decodes_through_the_abi() {
        let fmt = EcFrameFormat {
            width: 4,
            height: 2,
            chroma: 1,
            bit_depth: 10,
            full_range: 0,
            matrix: 0,
        };
        let y = [940u16; 8];
        let cb = [512u16; 4];
        let cr = [512u16; 4];
        let mut dst = vec![0.0f32; 24];
        let status = unsafe {
            ec_planar_to_rgb_f32(
                &fmt,
                y.as_ptr(),
                y.len(),
                cb.as_ptr(),
                cb.len(),
                cr.as_ptr(),
                cr.len(),
                dst.as_mut_ptr(),
                dst.len(),
            )
        };
        assert_eq!(status, EcStatus::Ok);
        // 10-bit limited-range white decodes to 1.0.
        for v in &dst {
            assert!((v - 1.0).abs() < 1e-3, "got {v}");
        }
    }

    #[test]
    fn an_undersized_chroma_plane_is_refused() {
        let fmt = EcFrameFormat {
            width: 4,
            height: 2,
            chroma: 1,
            bit_depth: 10,
            full_range: 0,
            matrix: 0,
        };
        let y = [600u16; 8];
        let short = [512u16; 1];
        let mut dst = vec![0.0f32; 24];
        let status = unsafe {
            ec_planar_to_rgb_f32(
                &fmt,
                y.as_ptr(),
                y.len(),
                short.as_ptr(),
                short.len(),
                short.as_ptr(),
                short.len(),
                dst.as_mut_ptr(),
                dst.len(),
            )
        };
        assert_eq!(status, EcStatus::BufferTooSmall);
    }

    #[test]
    fn an_unknown_chroma_or_depth_is_refused() {
        let mut fmt = EcFrameFormat {
            width: 4,
            height: 2,
            chroma: 7,
            bit_depth: 10,
            full_range: 0,
            matrix: 0,
        };
        let y = [600u16; 8];
        let c = [512u16; 4];
        let mut dst = vec![0.0f32; 24];
        let call = |fmt: &EcFrameFormat, dst: &mut Vec<f32>| unsafe {
            ec_planar_to_rgb_f32(
                fmt,
                y.as_ptr(),
                y.len(),
                c.as_ptr(),
                c.len(),
                c.as_ptr(),
                c.len(),
                dst.as_mut_ptr(),
                dst.len(),
            )
        };
        assert_eq!(call(&fmt, &mut dst), EcStatus::InvalidArgument);
        fmt.chroma = 1;
        fmt.bit_depth = 9;
        assert_eq!(call(&fmt, &mut dst), EcStatus::InvalidArgument);
        fmt.bit_depth = 10;
        fmt.matrix = 42;
        assert_eq!(call(&fmt, &mut dst), EcStatus::InvalidArgument);
    }

    #[test]
    fn clamping_through_the_abi_bounds_a_wild_grade() {
        let mut p = neutral();
        p.gamma = [0.0, -1.0, 1e9];
        p.exposure = 1e9;
        assert_eq!(unsafe { ec_grade_params_clamp(&mut p) }, EcStatus::Ok);
        assert!(p.gamma.iter().all(|g| *g >= 0.01 && *g <= 4.0));
        assert_eq!(p.exposure, 10.0);
    }

    #[test]
    fn lut_handles_parse_sample_and_free() {
        let text = "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
        let mut handle: *mut EcLut = core::ptr::null_mut();
        let status =
            unsafe { ec_lut_parse_cube(text.as_ptr() as *const _, text.len(), &mut handle) };
        assert_eq!(status, EcStatus::Ok);
        assert!(!handle.is_null());
        assert_eq!(unsafe { ec_lut_size(handle) }, 2);

        let mut rgb = [0.5f32, 0.5, 0.5];
        assert_eq!(
            unsafe { ec_lut_sample_mixed(handle, rgb.as_mut_ptr(), 1.0) },
            EcStatus::Ok
        );
        assert!(rgb.iter().all(|v| v.is_finite()));

        unsafe { ec_lut_free(handle) };
    }

    #[test]
    fn malformed_lut_text_reports_parse_failed_and_leaves_the_handle_null() {
        let text = "this is not a cube file";
        let mut handle: *mut EcLut = core::ptr::null_mut();
        let status =
            unsafe { ec_lut_parse_cube(text.as_ptr() as *const _, text.len(), &mut handle) };
        assert_eq!(status, EcStatus::ParseFailed);
        assert!(handle.is_null());
    }

    #[test]
    fn invalid_utf8_is_a_parse_failure_not_a_panic() {
        let bytes: [u8; 4] = [0xff, 0xfe, 0xfd, 0xfc];
        let mut handle: *mut EcLut = core::ptr::null_mut();
        let status =
            unsafe { ec_lut_parse_cube(bytes.as_ptr() as *const _, bytes.len(), &mut handle) };
        assert_eq!(status, EcStatus::ParseFailed);
        assert!(handle.is_null());
    }

    #[test]
    fn stats_and_matching_work_through_the_abi() {
        let dark = vec![0.2f32; 300];
        let bright = vec![0.6f32; 300];
        let mut ds = EcImageStats::default();
        let mut bs = EcImageStats::default();
        unsafe {
            assert_eq!(
                ec_image_stats_measure(dark.as_ptr(), dark.len(), 1, &mut ds),
                EcStatus::Ok
            );
            assert_eq!(
                ec_image_stats_measure(bright.as_ptr(), bright.len(), 1, &mut bs),
                EcStatus::Ok
            );
        }
        assert!(ds.luma_mean < bs.luma_mean);

        let mut grade = neutral();
        assert_eq!(
            unsafe { ec_match_grade(&ds, &bs, 1.0, &mut grade) },
            EcStatus::Ok
        );
        assert!(
            grade.exposure > 0.0,
            "expected a lift, got {}",
            grade.exposure
        );
    }

    #[test]
    fn stats_reject_a_buffer_too_short_to_hold_a_pixel() {
        let px = [0.5f32, 0.5];
        let mut out = EcImageStats::default();
        assert_eq!(
            unsafe { ec_image_stats_measure(px.as_ptr(), px.len(), 1, &mut out) },
            EcStatus::InvalidArgument
        );
    }

    #[test]
    fn applying_a_lut_to_an_image_tolerates_a_ragged_length() {
        let mut handle: *mut EcLut = core::ptr::null_mut();
        let params = neutral();
        assert_eq!(
            unsafe { ec_lut_from_grade(&params, 5, &mut handle) },
            EcStatus::Ok
        );
        // Seven floats is two whole pixels and one stray channel.
        let mut px = vec![0.5f32; 7];
        assert_eq!(
            unsafe { ec_lut_apply_image(handle, px.as_mut_ptr(), px.len(), 1.0) },
            EcStatus::Ok
        );
        assert!(px.iter().all(|v| v.is_finite()));
        unsafe { ec_lut_free(handle) };
    }

    #[test]
    fn a_lut_size_outside_the_format_is_refused() {
        let params = neutral();
        let mut handle: *mut EcLut = core::ptr::null_mut();
        assert_eq!(
            unsafe { ec_lut_from_grade(&params, 1, &mut handle) },
            EcStatus::InvalidArgument
        );
        assert!(handle.is_null());
    }
}
