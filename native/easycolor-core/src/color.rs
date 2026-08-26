//! The grading pipeline, in the same order and with the same maths as the
//! WebGL fragment shader in `js/core/gpu-engine.js`.
//!
//! The web app, the native desktop app and the Premiere plugin must all produce
//! the same picture from the same parameters. Rather than three transcriptions
//! of the maths drifting apart, this module is the reference: the WGSL shader in
//! `easycolor-app` is generated from these same operations, and the plugin calls
//! straight into this code through the C ABI.

/// RGB triple in scene-referred float. Values run 0..1 for legal range but are
/// deliberately allowed to exceed it between stages so highlights survive.
pub type Rgb = [f32; 3];

/// Log/linear encoding of incoming footage, applied before anything else.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum InputColorSpace {
    /// Already display-referred; no transform.
    #[default]
    Rec709,
    /// Sony S-Log3 / S-Gamut3.Cine.
    SLog3,
    /// ARRI Log-C3 (EI 800).
    LogC3,
}

/// A full grade. Field-for-field the uniform set the shader takes, so a preset
/// saved by one front end loads in any other.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GradeParams {
    pub input_space: InputColorSpace,

    /// Exposure in stops.
    pub exposure: f32,
    /// White balance, -1..1. Positive is warmer.
    pub temperature: f32,
    /// Green/magenta balance, -1..1.
    pub tint: f32,

    pub contrast: f32,
    pub pivot: f32,
    pub saturation: f32,
    pub vibrance: f32,

    pub lift: Rgb,
    pub gamma: Rgb,
    pub gain: Rgb,
    pub offset: Rgb,

    pub shadows: Rgb,
    pub midtones: Rgb,
    pub highlights: Rgb,
    pub shadows_color: Rgb,
    pub highlights_color: Rgb,

    /// Hue rotation in radians.
    pub hue_rotate: f32,

    pub film_density: f32,
    pub vignette_amount: f32,
    pub vignette_feather: f32,

    /// Bypass the whole grade and pass the source through.
    pub bypass: bool,
}

impl Default for GradeParams {
    /// A neutral grade: the identity transform.
    fn default() -> Self {
        Self {
            input_space: InputColorSpace::Rec709,
            exposure: 0.0,
            temperature: 0.0,
            tint: 0.0,
            contrast: 1.0,
            pivot: 0.435,
            saturation: 1.0,
            vibrance: 0.0,
            lift: [0.0, 0.0, 0.0],
            gamma: [1.0, 1.0, 1.0],
            gain: [1.0, 1.0, 1.0],
            offset: [0.0, 0.0, 0.0],
            shadows: [0.0, 0.0, 0.0],
            midtones: [0.0, 0.0, 0.0],
            highlights: [0.0, 0.0, 0.0],
            shadows_color: [1.0, 1.0, 1.0],
            highlights_color: [1.0, 1.0, 1.0],
            hue_rotate: 0.0,
            film_density: 0.0,
            vignette_amount: 0.0,
            vignette_feather: 0.5,
            bypass: false,
        }
    }
}

/// Bounds every parameter is clamped into before it reaches the pipeline.
///
/// The web UI clamps at the slider; the plugin gets its values from Premiere's
/// keyframe interpolation, which can overshoot. Clamping here means neither
/// front end can push the maths somewhere it misbehaves.
impl GradeParams {
    pub fn clamped(mut self) -> Self {
        self.exposure = self.exposure.clamp(-10.0, 10.0);
        self.temperature = self.temperature.clamp(-1.0, 1.0);
        self.tint = self.tint.clamp(-1.0, 1.0);
        self.contrast = self.contrast.clamp(0.0, 4.0);
        self.pivot = self.pivot.clamp(0.01, 0.99);
        self.saturation = self.saturation.clamp(0.0, 4.0);
        self.vibrance = self.vibrance.clamp(-1.0, 1.0);
        for i in 0..3 {
            self.lift[i] = self.lift[i].clamp(-1.0, 1.0);
            // A gamma at or below zero makes the pow() explode.
            self.gamma[i] = self.gamma[i].clamp(0.01, 4.0);
            self.gain[i] = self.gain[i].clamp(0.0, 4.0);
            self.offset[i] = self.offset[i].clamp(-1.0, 1.0);
            self.shadows[i] = self.shadows[i].clamp(-1.0, 1.0);
            self.midtones[i] = self.midtones[i].clamp(-1.0, 1.0);
            self.highlights[i] = self.highlights[i].clamp(-1.0, 1.0);
        }
        self.film_density = self.film_density.clamp(0.0, 1.0);
        self.vignette_amount = self.vignette_amount.clamp(-1.0, 1.0);
        self.vignette_feather = self.vignette_feather.clamp(0.01, 1.0);
        if !self.hue_rotate.is_finite() {
            self.hue_rotate = 0.0;
        }
        self
    }

    /// True when this grade would leave every pixel untouched. The render loop
    /// uses this to skip work entirely.
    pub fn is_identity(&self) -> bool {
        *self == GradeParams::default()
    }
}

/// BT.709 luma of an RGB triple.
#[inline]
pub fn luma(c: Rgb) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

#[inline]
fn clamp3(c: Rgb, lo: f32, hi: f32) -> Rgb {
    [
        c[0].clamp(lo, hi),
        c[1].clamp(lo, hi),
        c[2].clamp(lo, hi),
    ]
}

/// Sony S-Log3 to linear, per Sony's published transfer function.
///
/// The constants are reproduced at Sony's own precision rather than rounded, so
/// they can be checked line-for-line against the white paper. `f32` cannot hold
/// all of those digits, which is exactly what the lint below is pointing out.
#[allow(clippy::excessive_precision)]
#[inline]
pub fn slog3_to_linear(x: f32) -> f32 {
    /// Code value where S-Log3 switches from its linear toe to the log curve.
    const KNEE_CODE: f32 = 171.2102946929;
    /// Slope of the linear segment below the knee.
    const TOE_SLOPE: f32 = 0.01125000;

    if x >= KNEE_CODE / 1023.0 {
        (10f32.powf((x * 1023.0 - 420.0) / 261.5)) * (0.18 + 0.01) - 0.01
    } else {
        (x * 1023.0 - 95.0) * TOE_SLOPE / (KNEE_CODE - 95.0)
    }
}

/// ARRI Log-C3 (EI 800) to linear.
#[inline]
pub fn logc3_to_linear(x: f32) -> f32 {
    const CUT: f32 = 0.149658;
    const A: f32 = 5.555556;
    const B: f32 = 0.052272;
    const C: f32 = 0.247190;
    const D: f32 = 0.385537;
    const E: f32 = 5.367655;
    const F: f32 = 0.092809;
    if x > CUT {
        (10f32.powf((x - D) / C) - B) / A
    } else {
        (x - F) / E
    }
}

/// Apply the input transform, landing back in a display-referred 0..1 signal.
pub fn apply_input_transform(c: Rgb, space: InputColorSpace) -> Rgb {
    let convert = |v: f32| -> f32 {
        let lin = match space {
            InputColorSpace::Rec709 => return v,
            InputColorSpace::SLog3 => slog3_to_linear(v),
            InputColorSpace::LogC3 => logc3_to_linear(v),
        };
        lin.max(0.0).powf(1.0 / 2.2).clamp(0.0, 1.0)
    };
    [convert(c[0]), convert(c[1]), convert(c[2])]
}

#[inline]
pub fn apply_exposure(c: Rgb, stops: f32) -> Rgb {
    let m = 2f32.powf(stops);
    [c[0] * m, c[1] * m, c[2] * m]
}

#[inline]
pub fn apply_white_balance(c: Rgb, temp: f32, tint: f32) -> Rgb {
    let factor = [
        1.0 + temp * 0.25 + tint * 0.1,
        1.0 - tint * 0.2,
        1.0 - temp * 0.25 + tint * 0.1,
    ];
    clamp3(
        [c[0] * factor[0], c[1] * factor[1], c[2] * factor[2]],
        0.0,
        10.0,
    )
}

#[inline]
pub fn apply_contrast(c: Rgb, contrast: f32, pivot: f32) -> Rgb {
    let f = |v: f32| ((v - pivot) * contrast + pivot).clamp(0.0, 10.0);
    [f(c[0]), f(c[1]), f(c[2])]
}

/// Lift/gamma/gain/offset in Resolve's formulation.
pub fn apply_lift_gamma_gain(c: Rgb, lift: Rgb, gamma: Rgb, gain: Rgb, offset: Rgb) -> Rgb {
    let mut out = [0.0f32; 3];
    for i in 0..3 {
        let mut v = c[i] + offset[i];
        v = gain[i] * (v * (1.0 - lift[i]) + lift[i]);
        v = v.max(0.0);
        // Guard the exponent: gamma is clamped in `clamped()`, but this code is
        // reachable directly from the FFI.
        let safe_gamma = gamma[i].max(0.01);
        out[i] = v.powf(1.0 / safe_gamma);
    }
    out
}

pub fn apply_saturation(c: Rgb, sat: f32, vibrance: f32) -> Rgb {
    let l = luma(c);
    let max_chan = c[0].max(c[1]).max(c[2]);
    let min_chan = c[0].min(c[1]).min(c[2]);
    let current_sat = (max_chan - min_chan) / (max_chan + 0.001);
    let vib_factor = 1.0 + vibrance * (1.0 - current_sat);
    let k = sat * vib_factor;
    [
        l + (c[0] - l) * k,
        l + (c[1] - l) * k,
        l + (c[2] - l) * k,
    ]
}

/// Smoothstep that tolerates inverted or degenerate edges, matching
/// `safeSmoothstep` in the shader.
pub fn safe_smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let low = edge0.min(edge1);
    let high = edge0.max(edge1);
    if high - low < 0.0001 {
        return if x >= low { 1.0 } else { 0.0 };
    }
    let t = ((x - low) / (high - low)).clamp(0.0, 1.0);
    let res = t * t * (3.0 - 2.0 * t);
    if edge0 > edge1 {
        1.0 - res
    } else {
        res
    }
}

/// Shadow/midtone/highlight adjustment with smooth zone weights.
pub fn apply_tonal_zones(
    c: Rgb,
    shadows: Rgb,
    midtones: Rgb,
    highlights: Rgb,
    shadows_color: Rgb,
    highlights_color: Rgb,
) -> Rgb {
    let l = luma(c);
    let shadow_w = safe_smoothstep(0.5, 0.0, l);
    let highlight_w = safe_smoothstep(0.5, 1.0, l);
    let mid_w = (1.0 - shadow_w - highlight_w).clamp(0.0, 1.0);

    let mut out = [0.0f32; 3];
    for i in 0..3 {
        let adjustment = shadows[i] * shadows_color[i] * shadow_w
            + midtones[i] * mid_w
            + highlights[i] * highlights_color[i] * highlight_w;
        out[i] = c[i] + adjustment;
    }
    out
}

/// RGB to HSV, hue in 0..1.
pub fn rgb_to_hsv(c: Rgb) -> [f32; 3] {
    let max = c[0].max(c[1]).max(c[2]);
    let min = c[0].min(c[1]).min(c[2]);
    let d = max - min;
    let h = if d < 1e-6 {
        0.0
    } else if max == c[0] {
        (((c[1] - c[2]) / d) % 6.0) / 6.0
    } else if max == c[1] {
        ((c[2] - c[0]) / d + 2.0) / 6.0
    } else {
        ((c[0] - c[1]) / d + 4.0) / 6.0
    };
    let h = if h < 0.0 { h + 1.0 } else { h };
    let s = if max < 1e-6 { 0.0 } else { d / max };
    [h, s, max]
}

/// HSV to RGB, hue in 0..1.
pub fn hsv_to_rgb(hsv: [f32; 3]) -> Rgb {
    let (h, s, v) = (hsv[0].rem_euclid(1.0) * 6.0, hsv[1], hsv[2]);
    let i = h.floor();
    let f = h - i;
    let p = v * (1.0 - s);
    let q = v * (1.0 - s * f);
    let t = v * (1.0 - s * (1.0 - f));
    match i as i32 % 6 {
        0 => [v, t, p],
        1 => [q, v, p],
        2 => [p, v, t],
        3 => [p, q, v],
        4 => [t, p, v],
        _ => [v, p, q],
    }
}

pub fn apply_hue_rotate(c: Rgb, angle_radians: f32) -> Rgb {
    if angle_radians.abs() < 0.001 {
        return c;
    }
    let mut hsv = rgb_to_hsv(c);
    hsv[0] = (hsv[0] + angle_radians / core::f32::consts::TAU).rem_euclid(1.0);
    hsv_to_rgb(hsv)
}

/// Subtractive film density: darkens and enriches like print stock.
pub fn apply_film_density(c: Rgb, density: f32) -> Rgb {
    if density <= 0.001 {
        return c;
    }
    let mut out = [0.0f32; 3];
    for i in 0..3 {
        let d = (1.0 - c[i]).clamp(0.0, 1.0);
        out[i] = (c[i] * (1.0 - density * d * 0.85)).clamp(0.0, 10.0);
    }
    out
}

/// Vignette weight for a pixel at normalised `uv` (0..1 across the frame).
pub fn vignette_factor(uv: [f32; 2], amount: f32, feather: f32) -> f32 {
    if amount.abs() < 0.001 {
        return 1.0;
    }
    let dx = uv[0] - 0.5;
    let dy = uv[1] - 0.5;
    let dist = (dx * dx + dy * dy).sqrt() * core::f32::consts::SQRT_2;
    let edge = safe_smoothstep(1.0 - feather.max(0.01), 1.0, dist);
    1.0 - edge * amount
}

/// Run one pixel through the whole grade, in shader order.
///
/// `uv` positions the pixel for the position-dependent stages (vignette). Pass
/// `[0.5, 0.5]` when grading a colour rather than a pixel — for example when
/// building a LUT.
pub fn grade_pixel(c: Rgb, p: &GradeParams, uv: [f32; 2]) -> Rgb {
    if p.bypass {
        return c;
    }
    let mut c = apply_input_transform(c, p.input_space);
    c = apply_exposure(c, p.exposure);
    c = apply_white_balance(c, p.temperature, p.tint);
    c = apply_contrast(c, p.contrast, p.pivot);
    c = apply_lift_gamma_gain(c, p.lift, p.gamma, p.gain, p.offset);
    c = apply_tonal_zones(
        c,
        p.shadows,
        p.midtones,
        p.highlights,
        p.shadows_color,
        p.highlights_color,
    );
    c = apply_saturation(c, p.saturation, p.vibrance);
    c = apply_hue_rotate(c, p.hue_rotate);
    c = apply_film_density(c, p.film_density);

    let v = vignette_factor(uv, p.vignette_amount, p.vignette_feather);
    if (v - 1.0).abs() > 1e-6 {
        c = [c[0] * v, c[1] * v, c[2] * v];
    }
    clamp3(c, 0.0, 1.0)
}

/// Grade a whole interleaved RGB buffer in place.
pub fn grade_image(pixels: &mut [f32], width: usize, height: usize, p: &GradeParams) {
    if p.bypass || width == 0 || height == 0 {
        return;
    }
    let params = p.clamped();
    let inv_w = 1.0 / width as f32;
    let inv_h = 1.0 / height as f32;
    for row in 0..height {
        let v = (row as f32 + 0.5) * inv_h;
        for col in 0..width {
            let idx = (row * width + col) * 3;
            if idx + 2 >= pixels.len() {
                return;
            }
            let u = (col as f32 + 0.5) * inv_w;
            let out = grade_pixel(
                [pixels[idx], pixels[idx + 1], pixels[idx + 2]],
                &params,
                [u, v],
            );
            pixels[idx] = out[0];
            pixels[idx + 1] = out[1];
            pixels[idx + 2] = out[2];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MID: Rgb = [0.5, 0.5, 0.5];

    fn close(a: Rgb, b: Rgb, eps: f32) -> bool {
        (0..3).all(|i| (a[i] - b[i]).abs() < eps)
    }

    #[test]
    fn default_grade_is_the_identity() {
        let p = GradeParams::default();
        assert!(p.is_identity());
        for probe in [[0.0, 0.0, 0.0], MID, [1.0, 1.0, 1.0], [0.2, 0.6, 0.9]] {
            let out = grade_pixel(probe, &p, [0.5, 0.5]);
            assert!(
                close(out, probe, 1e-4),
                "identity grade changed {probe:?} into {out:?}"
            );
        }
    }

    #[test]
    fn bypass_returns_the_source_untouched() {
        let mut p = GradeParams {
            exposure: 3.0,
            saturation: 0.0,
            ..Default::default()
        };
        p.bypass = true;
        let probe = [0.3, 0.6, 0.2];
        assert_eq!(grade_pixel(probe, &p, [0.5, 0.5]), probe);
    }

    #[test]
    fn one_stop_of_exposure_doubles_the_signal() {
        assert!(close(apply_exposure(MID, 1.0), [1.0, 1.0, 1.0], 1e-5));
        assert!(close(apply_exposure(MID, -1.0), [0.25, 0.25, 0.25], 1e-5));
        assert!(close(apply_exposure(MID, 0.0), MID, 1e-6));
    }

    #[test]
    fn positive_temperature_warms_and_negative_cools() {
        let warm = apply_white_balance(MID, 0.5, 0.0);
        assert!(warm[0] > MID[0], "red should rise when warming");
        assert!(warm[2] < MID[2], "blue should fall when warming");

        let cool = apply_white_balance(MID, -0.5, 0.0);
        assert!(cool[0] < MID[0]);
        assert!(cool[2] > MID[2]);
    }

    #[test]
    fn contrast_pivots_around_the_pivot_point() {
        let pivot = 0.435;
        let at_pivot = apply_contrast([pivot; 3], 2.0, pivot);
        assert!(
            close(at_pivot, [pivot; 3], 1e-5),
            "the pivot value must not move, got {at_pivot:?}"
        );
        // Above the pivot rises, below it falls.
        assert!(apply_contrast([0.8; 3], 2.0, pivot)[0] > 0.8);
        assert!(apply_contrast([0.1; 3], 2.0, pivot)[0] < 0.1);
    }

    #[test]
    fn neutral_lift_gamma_gain_is_a_no_op() {
        let out = apply_lift_gamma_gain(MID, [0.0; 3], [1.0; 3], [1.0; 3], [0.0; 3]);
        assert!(close(out, MID, 1e-6), "got {out:?}");
    }

    #[test]
    fn a_zero_gamma_does_not_produce_nan() {
        // Reachable from the C ABI, where the caller may not have clamped.
        let out = apply_lift_gamma_gain(MID, [0.0; 3], [0.0; 3], [1.0; 3], [0.0; 3]);
        assert!(out.iter().all(|v| v.is_finite()), "got {out:?}");
    }

    #[test]
    fn zero_saturation_collapses_to_luma() {
        let c = [0.9, 0.2, 0.4];
        let out = apply_saturation(c, 0.0, 0.0);
        let l = luma(c);
        assert!(close(out, [l, l, l], 1e-5), "got {out:?}");
    }

    #[test]
    fn saturation_of_one_leaves_colour_alone() {
        let c = [0.9, 0.2, 0.4];
        assert!(close(apply_saturation(c, 1.0, 0.0), c, 1e-5));
    }

    #[test]
    fn hsv_round_trips() {
        for probe in [[0.9, 0.2, 0.4], [0.1, 0.7, 0.3], [0.5, 0.5, 0.5], [1.0, 0.0, 0.0]] {
            let back = hsv_to_rgb(rgb_to_hsv(probe));
            assert!(close(back, probe, 1e-4), "{probe:?} -> {back:?}");
        }
    }

    #[test]
    fn a_full_turn_of_hue_returns_the_original() {
        let c = [0.9, 0.2, 0.4];
        let out = apply_hue_rotate(c, core::f32::consts::TAU);
        assert!(close(out, c, 1e-3), "got {out:?}");
    }

    #[test]
    fn safe_smoothstep_handles_inverted_and_degenerate_edges() {
        // Normal.
        assert!((safe_smoothstep(0.0, 1.0, 0.5) - 0.5).abs() < 1e-6);
        // Inverted edges invert the ramp rather than returning garbage.
        assert!((safe_smoothstep(1.0, 0.0, 0.5) - 0.5).abs() < 1e-6);
        assert!(safe_smoothstep(1.0, 0.0, 0.0) > 0.99);
        // Degenerate edges become a hard step, not a divide by zero.
        let v = safe_smoothstep(0.5, 0.5, 0.6);
        assert!(v.is_finite() && v == 1.0);
        assert_eq!(safe_smoothstep(0.5, 0.5, 0.4), 0.0);
    }

    #[test]
    fn slog3_maps_mid_grey_close_to_scene_018() {
        // S-Log3 encodes 18% grey at code 420/1023.
        let lin = slog3_to_linear(420.0 / 1023.0);
        assert!((lin - 0.18).abs() < 1e-3, "got {lin}");
    }

    #[test]
    fn logc3_is_monotonic_across_the_range() {
        let mut prev = f32::NEG_INFINITY;
        for i in 0..=100 {
            let v = logc3_to_linear(i as f32 / 100.0);
            assert!(v.is_finite());
            assert!(v > prev, "logc3 must increase, broke at {i}");
            prev = v;
        }
    }

    #[test]
    fn clamping_bounds_every_parameter() {
        let wild = GradeParams {
            exposure: 1e9,
            contrast: -50.0,
            pivot: 0.0,
            gamma: [0.0, -1.0, 1e9],
            saturation: 99.0,
            hue_rotate: f32::NAN,
            ..Default::default()
        }
        .clamped();
        assert_eq!(wild.exposure, 10.0);
        assert_eq!(wild.contrast, 0.0);
        assert!(wild.pivot >= 0.01);
        assert!(wild.gamma.iter().all(|g| *g >= 0.01 && *g <= 4.0));
        assert_eq!(wild.saturation, 4.0);
        assert_eq!(wild.hue_rotate, 0.0);
    }

    #[test]
    fn a_wild_grade_never_produces_nan() {
        let p = GradeParams {
            exposure: 1e9,
            contrast: -50.0,
            gamma: [0.0, -1.0, 1e9],
            saturation: -99.0,
            vibrance: 50.0,
            film_density: 5.0,
            ..Default::default()
        }
        .clamped();
        for probe in [[0.0; 3], MID, [1.0; 3]] {
            let out = grade_pixel(probe, &p, [0.5, 0.5]);
            assert!(
                out.iter().all(|v| v.is_finite()),
                "{probe:?} produced {out:?}"
            );
        }
    }

    #[test]
    fn vignette_darkens_corners_and_leaves_the_centre_alone() {
        let centre = vignette_factor([0.5, 0.5], 0.8, 0.5);
        let corner = vignette_factor([0.0, 0.0], 0.8, 0.5);
        assert!((centre - 1.0).abs() < 1e-5, "centre was {centre}");
        assert!(corner < centre, "corner {corner} should be darker");
    }

    #[test]
    fn film_density_darkens_without_touching_pure_white() {
        assert!(apply_film_density([0.5; 3], 0.5)[0] < 0.5);
        // 1.0 has no headroom left to pull down.
        assert!((apply_film_density([1.0; 3], 0.5)[0] - 1.0).abs() < 1e-5);
        assert_eq!(apply_film_density([0.5; 3], 0.0), [0.5; 3]);
    }

    #[test]
    fn grade_image_matches_grade_pixel() {
        let p = GradeParams {
            exposure: 0.5,
            saturation: 1.4,
            ..Default::default()
        };
        let (w, h) = (4, 2);
        let mut buf = vec![0.4f32; w * h * 3];
        grade_image(&mut buf, w, h, &p);

        let expected = grade_pixel([0.4; 3], &p.clamped(), [0.125, 0.25]);
        assert!(
            close([buf[0], buf[1], buf[2]], expected, 1e-5),
            "got {:?}, expected {expected:?}",
            &buf[0..3]
        );
    }

    #[test]
    fn grade_image_tolerates_a_short_buffer() {
        let p = GradeParams {
            exposure: 1.0,
            ..Default::default()
        };
        // Claims 4x4 but only holds two pixels; must stop, not panic.
        let mut buf = vec![0.5f32; 6];
        grade_image(&mut buf, 4, 4, &p);
        assert!(buf.iter().all(|v| v.is_finite()));
    }
}
