//! EasyColor's native core: the colour pipeline, the 4:2:2 pixel path, LUT
//! handling and shot matching, with no OS, GPU or UI dependencies.
//!
//! Every front end shares this crate so they cannot drift apart:
//!
//! * `easycolor-app` — the native Windows desktop application.
//! * `easycolor-ffi` — the C ABI the Premiere Pro `PrGPUFilter` plugin links.
//!
//! Nothing here allocates on a render path unless the caller asks it to.

#![forbid(unsafe_code)]

pub mod color;
pub mod lut;
pub mod pixel;
pub mod shotmatch;

pub use color::{grade_image, grade_pixel, GradeParams, InputColorSpace, Rgb};
pub use lut::{Lut3d, LutError};
pub use pixel::{
    BitDepth, ChromaFormat, ColorMatrix, ColorRange, FrameFormat, PixelError, PlanarFrame,
    PlanarFrameBuf,
};
pub use shotmatch::{match_grade, ImageStats, MatchGroup, MatchStrength};

/// Crate version, surfaced through the C ABI so a host can check what it loaded.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
