//! Batch & Match: derive a grade that moves one shot toward the look of
//! another.
//!
//! CineDream and Cinema Grade both build their shot-matching around a "hero"
//! shot: you pick the frame you like, add the rest of the scene to a group, and
//! every member is matched to the hero. EasyColor had no equivalent, which was
//! the largest feature gap.
//!
//! The result is deliberately a [`GradeParams`], not an opaque transform. A
//! colourist gets a starting point they can then open up and adjust, which is
//! the whole point of matching in a grading tool rather than a filter.

use crate::color::{luma, GradeParams, Rgb};

/// Summary statistics of a frame, cheap enough to compute per clip and small
/// enough to keep for a whole timeline.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ImageStats {
    /// Mean of each channel.
    pub mean: Rgb,
    /// Standard deviation of each channel.
    pub std_dev: Rgb,
    /// Mean luma.
    pub luma_mean: f32,
    /// Standard deviation of luma — a proxy for contrast.
    pub luma_std: f32,
    /// Luma at the 1st percentile: where black actually sits.
    pub black_point: f32,
    /// Luma at the 99th percentile: where white actually sits.
    pub white_point: f32,
    /// Mean distance from neutral — a proxy for saturation.
    pub chroma_mean: f32,
    /// How many pixels were measured.
    pub sample_count: usize,
}

impl ImageStats {
    /// Measure an interleaved RGB float buffer.
    ///
    /// `stride` samples every Nth pixel; 1 measures all of them. A 4K frame has
    /// eight million pixels and the statistics converge long before that, so
    /// the callers in the app pass a stride that keeps this off the hot path.
    pub fn measure(pixels: &[f32], stride: usize) -> Option<Self> {
        let stride = stride.max(1);
        let pixel_count = pixels.len() / 3;
        if pixel_count == 0 {
            return None;
        }

        let mut sum = [0.0f64; 3];
        let mut sum_sq = [0.0f64; 3];
        let mut luma_sum = 0.0f64;
        let mut luma_sq = 0.0f64;
        let mut chroma_sum = 0.0f64;
        let mut lumas: Vec<f32> = Vec::with_capacity(pixel_count / stride + 1);

        let mut n = 0usize;
        let mut i = 0usize;
        while i < pixel_count {
            let idx = i * 3;
            let c: Rgb = [pixels[idx], pixels[idx + 1], pixels[idx + 2]];
            // Skip non-finite pixels rather than poisoning every statistic.
            if c.iter().all(|v| v.is_finite()) {
                for ch in 0..3 {
                    sum[ch] += c[ch] as f64;
                    sum_sq[ch] += (c[ch] as f64) * (c[ch] as f64);
                }
                let l = luma(c);
                luma_sum += l as f64;
                luma_sq += (l as f64) * (l as f64);
                let max = c[0].max(c[1]).max(c[2]);
                let min = c[0].min(c[1]).min(c[2]);
                chroma_sum += (max - min) as f64;
                lumas.push(l);
                n += 1;
            }
            i += stride;
        }

        if n == 0 {
            return None;
        }
        let nf = n as f64;
        let mut mean = [0.0f32; 3];
        let mut std_dev = [0.0f32; 3];
        for ch in 0..3 {
            let m = sum[ch] / nf;
            mean[ch] = m as f32;
            std_dev[ch] = ((sum_sq[ch] / nf - m * m).max(0.0)).sqrt() as f32;
        }
        let lm = luma_sum / nf;

        lumas.sort_by(|a, b| a.partial_cmp(b).unwrap_or(core::cmp::Ordering::Equal));
        let pct = |p: f32| -> f32 {
            let idx = ((lumas.len() - 1) as f32 * p).round() as usize;
            lumas[idx.min(lumas.len() - 1)]
        };

        Some(Self {
            mean,
            std_dev,
            luma_mean: lm as f32,
            luma_std: ((luma_sq / nf - lm * lm).max(0.0)).sqrt() as f32,
            black_point: pct(0.01),
            white_point: pct(0.99),
            chroma_mean: (chroma_sum / nf) as f32,
            sample_count: n,
        })
    }
}

/// How aggressively to match. 1.0 lands on the reference; lower values leave
/// some of the source's own character intact.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MatchStrength(f32);

impl MatchStrength {
    pub fn new(v: f32) -> Self {
        Self(v.clamp(0.0, 1.0))
    }
    pub fn get(self) -> f32 {
        self.0
    }
}

impl Default for MatchStrength {
    fn default() -> Self {
        Self(1.0)
    }
}

/// Derive a grade that moves `source` toward `reference`.
///
/// The returned parameters are already clamped, so they are safe to hand
/// straight to the pipeline or show in the UI.
pub fn match_grade(
    source: &ImageStats,
    reference: &ImageStats,
    strength: MatchStrength,
) -> GradeParams {
    let t = strength.get();
    let mut p = GradeParams::default();
    if t <= 0.0 {
        return p;
    }

    // Exposure: how many stops separate the two mean lumas. Guarded so a
    // near-black frame cannot ask for an infinite correction.
    let src_l = source.luma_mean.max(1e-4);
    let ref_l = reference.luma_mean.max(1e-4);
    p.exposure = (ref_l / src_l).log2() * t;

    // Contrast: the ratio of luma spread, pivoting on the source's own mean so
    // the exposure correction above is not undone.
    let src_spread = source.luma_std.max(1e-4);
    let ref_spread = reference.luma_std.max(1e-4);
    p.contrast = 1.0 + (ref_spread / src_spread - 1.0) * t;
    p.pivot = ref_l.clamp(0.05, 0.95);

    // White balance: compare the red and blue casts of the two frames after
    // normalising each by its own luma, so exposure does not leak into
    // temperature.
    let src_r = source.mean[0] / src_l;
    let src_b = source.mean[2] / src_l;
    let ref_r = reference.mean[0] / ref_l;
    let ref_b = reference.mean[2] / ref_l;
    // The white-balance factors are +-0.25 per unit of temperature, so a
    // red/blue delta maps back through that gain.
    let temp_delta = ((ref_r - src_r) - (ref_b - src_b)) / 0.5;
    p.temperature = (temp_delta * t).clamp(-1.0, 1.0);

    let src_g = source.mean[1] / src_l;
    let ref_g = reference.mean[1] / ref_l;
    p.tint = (((src_g - ref_g) / 0.2) * t).clamp(-1.0, 1.0);

    // Saturation: match mean chroma. A monochrome source has nothing to scale,
    // so leave it alone rather than dividing by ~zero.
    if source.chroma_mean > 1e-3 {
        let ratio = reference.chroma_mean / source.chroma_mean;
        p.saturation = 1.0 + (ratio - 1.0) * t;
    }

    // Black point: lift the shadows to where the reference puts them.
    let black_delta = (reference.black_point - source.black_point) * t;
    p.lift = [black_delta, black_delta, black_delta];

    p.clamped()
}

/// A hero shot plus the clips being matched to it.
#[derive(Debug, Clone, Default)]
pub struct MatchGroup {
    hero: Option<ImageStats>,
    members: Vec<(String, ImageStats)>,
}

impl MatchGroup {
    pub fn new() -> Self {
        Self::default()
    }

    /// Set the shot everything else is matched to.
    pub fn set_hero(&mut self, stats: ImageStats) {
        self.hero = Some(stats);
    }

    pub fn hero(&self) -> Option<&ImageStats> {
        self.hero.as_ref()
    }

    /// Add a clip to the group. Re-adding the same id replaces its statistics
    /// rather than duplicating the entry.
    pub fn add_member(&mut self, id: impl Into<String>, stats: ImageStats) {
        let id = id.into();
        if let Some(slot) = self
            .members
            .iter_mut()
            .find(|(existing, _)| *existing == id)
        {
            slot.1 = stats;
        } else {
            self.members.push((id, stats));
        }
    }

    pub fn remove_member(&mut self, id: &str) {
        self.members.retain(|(existing, _)| existing != id);
    }

    pub fn len(&self) -> usize {
        self.members.len()
    }

    pub fn is_empty(&self) -> bool {
        self.members.is_empty()
    }

    /// Compute a grade for every member. Returns an empty vector when no hero
    /// has been chosen — matching without a target is meaningless.
    pub fn solve(&self, strength: MatchStrength) -> Vec<(String, GradeParams)> {
        let Some(hero) = self.hero.as_ref() else {
            return Vec::new();
        };
        self.members
            .iter()
            .map(|(id, stats)| (id.clone(), match_grade(stats, hero, strength)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::grade_pixel;

    /// Build a flat frame of one colour.
    fn flat(c: Rgb, pixels: usize) -> Vec<f32> {
        let mut v = Vec::with_capacity(pixels * 3);
        for _ in 0..pixels {
            v.extend_from_slice(&c);
        }
        v
    }

    /// A ramp from `lo` to `hi`, so the frame has real spread.
    fn ramp(lo: f32, hi: f32, pixels: usize) -> Vec<f32> {
        let mut v = Vec::with_capacity(pixels * 3);
        for i in 0..pixels {
            let t = i as f32 / (pixels - 1) as f32;
            let x = lo + (hi - lo) * t;
            v.extend_from_slice(&[x, x, x]);
        }
        v
    }

    #[test]
    fn stats_of_a_flat_frame_are_exact() {
        let s = ImageStats::measure(&flat([0.5, 0.5, 0.5], 100), 1).unwrap();
        assert!((s.luma_mean - 0.5).abs() < 1e-5);
        assert!(s.luma_std < 1e-5, "a flat frame has no spread");
        assert!(s.chroma_mean < 1e-5, "a grey frame has no chroma");
        assert_eq!(s.sample_count, 100);
    }

    #[test]
    fn stats_reject_an_empty_buffer() {
        assert!(ImageStats::measure(&[], 1).is_none());
    }

    #[test]
    fn stats_skip_non_finite_pixels_instead_of_poisoning_the_mean() {
        let mut px = flat([0.5, 0.5, 0.5], 10);
        px[0] = f32::NAN;
        px[1] = f32::INFINITY;
        px[2] = 0.5;
        let s = ImageStats::measure(&px, 1).unwrap();
        assert!(s.luma_mean.is_finite());
        assert!((s.luma_mean - 0.5).abs() < 1e-5);
        assert_eq!(s.sample_count, 9, "the bad pixel should be skipped");
    }

    #[test]
    fn stride_samples_a_subset_without_changing_a_flat_result() {
        let px = flat([0.4, 0.4, 0.4], 1000);
        let all = ImageStats::measure(&px, 1).unwrap();
        let strided = ImageStats::measure(&px, 10).unwrap();
        assert!((all.luma_mean - strided.luma_mean).abs() < 1e-5);
        assert_eq!(strided.sample_count, 100);
    }

    #[test]
    fn percentiles_bracket_the_range() {
        let s = ImageStats::measure(&ramp(0.1, 0.9, 1000), 1).unwrap();
        assert!(s.black_point < 0.15, "black point was {}", s.black_point);
        assert!(s.white_point > 0.85, "white point was {}", s.white_point);
        assert!(s.black_point < s.white_point);
    }

    #[test]
    fn matching_a_shot_to_itself_is_a_no_op() {
        let s = ImageStats::measure(&ramp(0.15, 0.85, 500), 1).unwrap();
        let p = match_grade(&s, &s, MatchStrength::new(1.0));
        assert!(p.exposure.abs() < 1e-3, "exposure moved: {}", p.exposure);
        assert!(
            (p.contrast - 1.0).abs() < 1e-3,
            "contrast moved: {}",
            p.contrast
        );
        assert!(p.temperature.abs() < 1e-3);
        assert!(p.tint.abs() < 1e-3);
        assert!((p.saturation - 1.0).abs() < 1e-3);
    }

    #[test]
    fn zero_strength_returns_a_neutral_grade() {
        let dark = ImageStats::measure(&flat([0.2, 0.2, 0.2], 50), 1).unwrap();
        let bright = ImageStats::measure(&flat([0.8, 0.8, 0.8], 50), 1).unwrap();
        let p = match_grade(&dark, &bright, MatchStrength::new(0.0));
        assert!(p.is_identity(), "zero strength should change nothing");
    }

    #[test]
    fn a_dark_shot_matched_to_a_bright_one_gains_exposure() {
        let dark = ImageStats::measure(&ramp(0.05, 0.25, 500), 1).unwrap();
        let bright = ImageStats::measure(&ramp(0.45, 0.75, 500), 1).unwrap();
        let p = match_grade(&dark, &bright, MatchStrength::new(1.0));
        assert!(p.exposure > 0.5, "expected a lift, got {}", p.exposure);

        // And applying it must actually close the gap.
        let before = (dark.luma_mean - bright.luma_mean).abs();
        let graded = grade_pixel([dark.luma_mean; 3], &p, [0.5, 0.5]);
        let after = (luma(graded) - bright.luma_mean).abs();
        assert!(after < before, "match made it worse: {before} -> {after}");
    }

    #[test]
    fn a_warm_shot_matched_to_a_cool_one_asks_to_cool_down() {
        let warm = ImageStats::measure(&flat([0.7, 0.5, 0.3], 200), 1).unwrap();
        let cool = ImageStats::measure(&flat([0.3, 0.5, 0.7], 200), 1).unwrap();
        let p = match_grade(&warm, &cool, MatchStrength::new(1.0));
        assert!(
            p.temperature < -0.05,
            "expected a cooling correction, got {}",
            p.temperature
        );
    }

    #[test]
    fn a_flat_shot_matched_to_a_contrasty_one_gains_contrast() {
        let flat_shot = ImageStats::measure(&ramp(0.4, 0.6, 500), 1).unwrap();
        let punchy = ImageStats::measure(&ramp(0.05, 0.95, 500), 1).unwrap();
        let p = match_grade(&flat_shot, &punchy, MatchStrength::new(1.0));
        assert!(
            p.contrast > 1.2,
            "expected more contrast, got {}",
            p.contrast
        );
    }

    #[test]
    fn a_monochrome_source_does_not_divide_by_zero_on_saturation() {
        let mono = ImageStats::measure(&flat([0.5, 0.5, 0.5], 100), 1).unwrap();
        let colourful = ImageStats::measure(&flat([0.9, 0.3, 0.1], 100), 1).unwrap();
        let p = match_grade(&mono, &colourful, MatchStrength::new(1.0));
        assert!(p.saturation.is_finite());
        assert_eq!(p.saturation, 1.0, "nothing to scale, so leave it alone");
    }

    #[test]
    fn strength_scales_the_correction() {
        let dark = ImageStats::measure(&ramp(0.05, 0.25, 500), 1).unwrap();
        let bright = ImageStats::measure(&ramp(0.45, 0.75, 500), 1).unwrap();
        let full = match_grade(&dark, &bright, MatchStrength::new(1.0));
        let half = match_grade(&dark, &bright, MatchStrength::new(0.5));
        assert!(
            half.exposure < full.exposure && half.exposure > 0.0,
            "half strength {} should sit between 0 and {}",
            half.exposure,
            full.exposure
        );
    }

    #[test]
    fn strength_is_clamped_to_zero_one() {
        assert_eq!(MatchStrength::new(-5.0).get(), 0.0);
        assert_eq!(MatchStrength::new(5.0).get(), 1.0);
    }

    #[test]
    fn a_group_without_a_hero_solves_to_nothing() {
        let mut g = MatchGroup::new();
        g.add_member("a", ImageStats::measure(&flat([0.5; 3], 10), 1).unwrap());
        assert!(g.solve(MatchStrength::default()).is_empty());
        assert!(g.hero().is_none());
    }

    #[test]
    fn a_group_solves_one_grade_per_member() {
        let hero = ImageStats::measure(&ramp(0.2, 0.8, 200), 1).unwrap();
        let mut g = MatchGroup::new();
        g.set_hero(hero);
        g.add_member(
            "clip_a",
            ImageStats::measure(&ramp(0.05, 0.3, 200), 1).unwrap(),
        );
        g.add_member(
            "clip_b",
            ImageStats::measure(&ramp(0.5, 0.95, 200), 1).unwrap(),
        );

        let solved = g.solve(MatchStrength::default());
        assert_eq!(solved.len(), 2);
        assert_eq!(solved[0].0, "clip_a");
        assert_eq!(solved[1].0, "clip_b");
        // The dark clip should be lifted and the bright one pulled down.
        assert!(solved[0].1.exposure > 0.0, "got {}", solved[0].1.exposure);
        assert!(solved[1].1.exposure < 0.0, "got {}", solved[1].1.exposure);
    }

    #[test]
    fn re_adding_a_member_replaces_it_instead_of_duplicating() {
        let stats = ImageStats::measure(&flat([0.5; 3], 10), 1).unwrap();
        let other = ImageStats::measure(&flat([0.2; 3], 10), 1).unwrap();
        let mut g = MatchGroup::new();
        g.add_member("clip", stats);
        g.add_member("clip", other);
        assert_eq!(g.len(), 1);

        g.remove_member("clip");
        assert!(g.is_empty());
    }

    #[test]
    fn matching_a_near_black_frame_stays_finite() {
        let black = ImageStats::measure(&flat([0.0; 3], 100), 1).unwrap();
        let bright = ImageStats::measure(&flat([0.8; 3], 100), 1).unwrap();
        let p = match_grade(&black, &bright, MatchStrength::new(1.0));
        assert!(p.exposure.is_finite(), "got {}", p.exposure);
        assert!(p.contrast.is_finite());
        assert!(p.saturation.is_finite());
    }
}
