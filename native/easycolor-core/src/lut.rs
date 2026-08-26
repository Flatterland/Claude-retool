//! 3D LUT parsing, evaluation and writing, in the Iridas/Adobe `.cube` format
//! that Premiere, Resolve, Final Cut and OBS all read.

use crate::color::{grade_pixel, GradeParams, Rgb};
use core::fmt::Write as _;

/// A cubic 3D lookup table, `size^3` RGB entries in blue-major order (the order
/// `.cube` files store: red varies fastest).
#[derive(Debug, Clone, PartialEq)]
pub struct Lut3d {
    size: usize,
    /// `size^3 * 3` floats.
    data: Vec<f32>,
    domain_min: Rgb,
    domain_max: Rgb,
    title: String,
}

/// Why a `.cube` file could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LutError {
    /// No `LUT_3D_SIZE` line was found.
    MissingSize,
    /// The size was outside the range the format allows (2..=256).
    InvalidSize(usize),
    /// A data line did not hold three parseable floats.
    MalformedEntry { line: usize },
    /// The file held a different number of entries than the size implies.
    EntryCountMismatch { expected: usize, found: usize },
    /// 1D LUTs are a different beast; say so rather than guessing.
    Unsupported1d,
}

impl core::fmt::Display for LutError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            LutError::MissingSize => write!(f, "no LUT_3D_SIZE line found"),
            LutError::InvalidSize(n) => write!(f, "LUT_3D_SIZE {n} is outside 2..=256"),
            LutError::MalformedEntry { line } => {
                write!(f, "line {line} is not three floating point numbers")
            }
            LutError::EntryCountMismatch { expected, found } => {
                write!(f, "expected {expected} entries, found {found}")
            }
            LutError::Unsupported1d => write!(f, "1D LUTs (LUT_1D_SIZE) are not supported"),
        }
    }
}

impl std::error::Error for LutError {}

impl Lut3d {
    pub fn size(&self) -> usize {
        self.size
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn data(&self) -> &[f32] {
        &self.data
    }

    /// The identity LUT: every input maps to itself.
    pub fn identity(size: usize) -> Result<Self, LutError> {
        if !(2..=256).contains(&size) {
            return Err(LutError::InvalidSize(size));
        }
        let mut data = Vec::with_capacity(size * size * size * 3);
        let denom = (size - 1) as f32;
        for b in 0..size {
            for g in 0..size {
                for r in 0..size {
                    data.push(r as f32 / denom);
                    data.push(g as f32 / denom);
                    data.push(b as f32 / denom);
                }
            }
        }
        Ok(Self {
            size,
            data,
            domain_min: [0.0; 3],
            domain_max: [1.0; 3],
            title: "Identity".to_string(),
        })
    }

    /// Bake a grade into a LUT of `size` points per axis.
    ///
    /// Position-dependent stages (vignette) are evaluated at frame centre,
    /// because a 3D LUT is a function of colour alone and cannot carry them.
    pub fn from_grade(params: &GradeParams, size: usize, title: &str) -> Result<Self, LutError> {
        let mut lut = Self::identity(size)?;
        let clamped = params.clamped();
        for entry in lut.data.chunks_mut(3) {
            let out = grade_pixel([entry[0], entry[1], entry[2]], &clamped, [0.5, 0.5]);
            entry.copy_from_slice(&out);
        }
        lut.title = title.to_string();
        Ok(lut)
    }

    /// Parse a `.cube` file.
    pub fn parse_cube(text: &str) -> Result<Self, LutError> {
        let mut size = None;
        let mut title = String::from("Untitled");
        let mut domain_min = [0.0f32; 3];
        let mut domain_max = [1.0f32; 3];
        let mut data: Vec<f32> = Vec::new();

        for (idx, raw) in text.lines().enumerate() {
            let line = raw.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let upper = line.to_ascii_uppercase();

            if upper.starts_with("LUT_1D_SIZE") {
                return Err(LutError::Unsupported1d);
            }
            if let Some(rest) = upper.strip_prefix("LUT_3D_SIZE") {
                let n: usize = rest
                    .trim()
                    .parse()
                    .map_err(|_| LutError::MalformedEntry { line: idx + 1 })?;
                if !(2..=256).contains(&n) {
                    return Err(LutError::InvalidSize(n));
                }
                size = Some(n);
                data.reserve(n * n * n * 3);
                continue;
            }
            if upper.starts_with("TITLE") {
                title = line[5..].trim().trim_matches('"').to_string();
                continue;
            }
            if let Some(rest) = upper.strip_prefix("DOMAIN_MIN") {
                domain_min = parse_triple(rest, idx + 1)?;
                continue;
            }
            if let Some(rest) = upper.strip_prefix("DOMAIN_MAX") {
                domain_max = parse_triple(rest, idx + 1)?;
                continue;
            }
            // Anything else must be a data row.
            let triple = parse_triple(line, idx + 1)?;
            data.extend_from_slice(&triple);
        }

        let size = size.ok_or(LutError::MissingSize)?;
        let expected = size * size * size * 3;
        if data.len() != expected {
            return Err(LutError::EntryCountMismatch {
                expected: expected / 3,
                found: data.len() / 3,
            });
        }
        Ok(Self {
            size,
            data,
            domain_min,
            domain_max,
            title,
        })
    }

    /// Serialise to `.cube` text.
    pub fn to_cube(&self) -> String {
        let mut out = String::with_capacity(self.data.len() * 8 + 128);
        let _ = writeln!(out, "# Generated by EasyColor Studio {}", crate::VERSION);
        let _ = writeln!(out, "TITLE \"{}\"", self.title.replace('"', "'"));
        let _ = writeln!(out, "LUT_3D_SIZE {}", self.size);
        let _ = writeln!(
            out,
            "DOMAIN_MIN {:.6} {:.6} {:.6}",
            self.domain_min[0], self.domain_min[1], self.domain_min[2]
        );
        let _ = writeln!(
            out,
            "DOMAIN_MAX {:.6} {:.6} {:.6}",
            self.domain_max[0], self.domain_max[1], self.domain_max[2]
        );
        out.push('\n');
        for entry in self.data.chunks(3) {
            let _ = writeln!(out, "{:.6} {:.6} {:.6}", entry[0], entry[1], entry[2]);
        }
        out
    }

    /// Look up a colour with trilinear interpolation.
    pub fn sample(&self, c: Rgb) -> Rgb {
        let n = self.size;
        let last = (n - 1) as f32;

        // Map through the domain, then onto grid coordinates.
        let mut pos = [0.0f32; 3];
        for i in 0..3 {
            let span = (self.domain_max[i] - self.domain_min[i]).abs().max(1e-6);
            let t = ((c[i] - self.domain_min[i]) / span).clamp(0.0, 1.0);
            pos[i] = t * last;
        }

        let i0 = [
            pos[0].floor() as usize,
            pos[1].floor() as usize,
            pos[2].floor() as usize,
        ];
        let i1 = [
            (i0[0] + 1).min(n - 1),
            (i0[1] + 1).min(n - 1),
            (i0[2] + 1).min(n - 1),
        ];
        let f = [
            pos[0] - i0[0] as f32,
            pos[1] - i0[1] as f32,
            pos[2] - i0[2] as f32,
        ];

        let at = |r: usize, g: usize, b: usize| -> Rgb {
            let idx = ((b * n + g) * n + r) * 3;
            [self.data[idx], self.data[idx + 1], self.data[idx + 2]]
        };

        let mut out = [0.0f32; 3];
        for (ch, slot) in out.iter_mut().enumerate() {
            let c000 = at(i0[0], i0[1], i0[2])[ch];
            let c100 = at(i1[0], i0[1], i0[2])[ch];
            let c010 = at(i0[0], i1[1], i0[2])[ch];
            let c110 = at(i1[0], i1[1], i0[2])[ch];
            let c001 = at(i0[0], i0[1], i1[2])[ch];
            let c101 = at(i1[0], i0[1], i1[2])[ch];
            let c011 = at(i0[0], i1[1], i1[2])[ch];
            let c111 = at(i1[0], i1[1], i1[2])[ch];

            let c00 = c000 + (c100 - c000) * f[0];
            let c10 = c010 + (c110 - c010) * f[0];
            let c01 = c001 + (c101 - c001) * f[0];
            let c11 = c011 + (c111 - c011) * f[0];
            let c0 = c00 + (c10 - c00) * f[1];
            let c1 = c01 + (c11 - c01) * f[1];
            *slot = c0 + (c1 - c0) * f[2];
        }
        out
    }

    /// Blend between the source colour and the LUT result. `intensity` of 0
    /// passes the source through, 1 applies the LUT fully.
    ///
    /// This is what backs the "LUT preview and mix" control: a colourist wants
    /// to audition a look at 40% before committing.
    pub fn sample_mixed(&self, c: Rgb, intensity: f32) -> Rgb {
        let t = intensity.clamp(0.0, 1.0);
        if t <= 0.0 {
            return c;
        }
        let graded = self.sample(c);
        if t >= 1.0 {
            return graded;
        }
        [
            c[0] + (graded[0] - c[0]) * t,
            c[1] + (graded[1] - c[1]) * t,
            c[2] + (graded[2] - c[2]) * t,
        ]
    }
}

fn parse_triple(s: &str, line: usize) -> Result<Rgb, LutError> {
    let mut it = s.split_whitespace();
    let mut out = [0.0f32; 3];
    for slot in out.iter_mut() {
        let tok = it.next().ok_or(LutError::MalformedEntry { line })?;
        *slot = tok.parse().map_err(|_| LutError::MalformedEntry { line })?;
    }
    if it.next().is_some() {
        return Err(LutError::MalformedEntry { line });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: Rgb, b: Rgb, eps: f32) -> bool {
        (0..3).all(|i| (a[i] - b[i]).abs() < eps)
    }

    #[test]
    fn identity_lut_returns_its_input() {
        let lut = Lut3d::identity(17).unwrap();
        for probe in [
            [0.0, 0.0, 0.0],
            [1.0, 1.0, 1.0],
            [0.5, 0.5, 0.5],
            [0.2, 0.7, 0.9],
            [0.333, 0.111, 0.888],
        ] {
            let out = lut.sample(probe);
            assert!(close(out, probe, 1e-4), "{probe:?} -> {out:?}");
        }
    }

    #[test]
    fn identity_rejects_sizes_outside_the_format() {
        assert_eq!(Lut3d::identity(1), Err(LutError::InvalidSize(1)));
        assert_eq!(Lut3d::identity(0), Err(LutError::InvalidSize(0)));
        assert_eq!(Lut3d::identity(512), Err(LutError::InvalidSize(512)));
        assert!(Lut3d::identity(2).is_ok());
        assert!(Lut3d::identity(256).is_ok());
    }

    #[test]
    fn cube_round_trips_through_text() {
        let lut = Lut3d::from_grade(
            &GradeParams {
                exposure: 0.4,
                saturation: 1.3,
                ..Default::default()
            },
            9,
            "Round Trip",
        )
        .unwrap();
        let text = lut.to_cube();
        let back = Lut3d::parse_cube(&text).unwrap();
        assert_eq!(back.size(), lut.size());
        assert_eq!(back.title(), "Round Trip");
        for (a, b) in lut.data().iter().zip(back.data().iter()) {
            assert!((a - b).abs() < 1e-5, "{a} vs {b}");
        }
    }

    #[test]
    fn parses_a_real_cube_header_with_comments_and_domain() {
        let text = "\
# A comment
TITLE \"My Look\"
LUT_3D_SIZE 2
DOMAIN_MIN 0.0 0.0 0.0
DOMAIN_MAX 1.0 1.0 1.0

0.0 0.0 0.0
1.0 0.0 0.0
0.0 1.0 0.0
1.0 1.0 0.0
0.0 0.0 1.0
1.0 0.0 1.0
0.0 1.0 1.0
1.0 1.0 1.0
";
        let lut = Lut3d::parse_cube(text).unwrap();
        assert_eq!(lut.size(), 2);
        assert_eq!(lut.title(), "My Look");
        assert!(close(lut.sample([0.0, 0.0, 0.0]), [0.0, 0.0, 0.0], 1e-5));
        assert!(close(lut.sample([1.0, 1.0, 1.0]), [1.0, 1.0, 1.0], 1e-5));
    }

    #[test]
    fn missing_size_is_reported_not_guessed() {
        assert_eq!(
            Lut3d::parse_cube("0.0 0.0 0.0\n1.0 1.0 1.0\n"),
            Err(LutError::MissingSize)
        );
    }

    #[test]
    fn one_d_luts_are_refused_explicitly() {
        assert_eq!(
            Lut3d::parse_cube("LUT_1D_SIZE 1024\n0.0 0.0 0.0\n"),
            Err(LutError::Unsupported1d)
        );
    }

    #[test]
    fn a_truncated_file_is_rejected() {
        let text = "LUT_3D_SIZE 2\n0.0 0.0 0.0\n1.0 1.0 1.0\n";
        assert_eq!(
            Lut3d::parse_cube(text),
            Err(LutError::EntryCountMismatch {
                expected: 8,
                found: 2
            })
        );
    }

    #[test]
    fn a_malformed_row_names_its_line() {
        let text = "LUT_3D_SIZE 2\n0.0 0.0 0.0\nnot a number here\n";
        assert_eq!(
            Lut3d::parse_cube(text),
            Err(LutError::MalformedEntry { line: 3 })
        );
    }

    #[test]
    fn a_row_with_four_numbers_is_rejected() {
        let text = "LUT_3D_SIZE 2\n0.0 0.0 0.0 0.0\n";
        assert_eq!(
            Lut3d::parse_cube(text),
            Err(LutError::MalformedEntry { line: 2 })
        );
    }

    #[test]
    fn sampling_clamps_out_of_range_input_rather_than_indexing_past_the_grid() {
        let lut = Lut3d::identity(5).unwrap();
        let low = lut.sample([-5.0, -5.0, -5.0]);
        let high = lut.sample([9.0, 9.0, 9.0]);
        assert!(close(low, [0.0; 3], 1e-5), "got {low:?}");
        assert!(close(high, [1.0; 3], 1e-5), "got {high:?}");
    }

    #[test]
    fn mix_blends_between_source_and_lut() {
        // A LUT that crushes everything to black makes the blend easy to read.
        let mut lut = Lut3d::identity(2).unwrap();
        lut.data.iter_mut().for_each(|v| *v = 0.0);

        let src = [0.8, 0.8, 0.8];
        assert!(close(lut.sample_mixed(src, 0.0), src, 1e-6), "0% is source");
        assert!(
            close(lut.sample_mixed(src, 1.0), [0.0; 3], 1e-6),
            "100% is LUT"
        );
        let half = lut.sample_mixed(src, 0.5);
        assert!(close(half, [0.4, 0.4, 0.4], 1e-5), "got {half:?}");
    }

    #[test]
    fn mix_clamps_intensity_outside_zero_to_one() {
        let mut lut = Lut3d::identity(2).unwrap();
        lut.data.iter_mut().for_each(|v| *v = 0.0);
        let src = [0.8, 0.8, 0.8];
        assert!(close(lut.sample_mixed(src, -3.0), src, 1e-6));
        assert!(close(lut.sample_mixed(src, 7.0), [0.0; 3], 1e-6));
    }

    #[test]
    fn a_baked_grade_matches_evaluating_the_grade_directly() {
        let params = GradeParams {
            exposure: 0.3,
            contrast: 1.2,
            saturation: 1.1,
            ..Default::default()
        };
        // A dense LUT should track the real pipeline closely. Some error is
        // inherent: a LUT is a sampled approximation.
        let lut = Lut3d::from_grade(&params, 65, "Bake").unwrap();
        for probe in [[0.25, 0.5, 0.75], [0.6, 0.2, 0.4], [0.1, 0.1, 0.1]] {
            let direct = grade_pixel(probe, &params.clamped(), [0.5, 0.5]);
            let baked = lut.sample(probe);
            assert!(
                close(baked, direct, 5e-3),
                "{probe:?}: baked {baked:?} vs direct {direct:?}"
            );
        }
    }
}
