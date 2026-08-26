//! wgpu render pipeline for the grade.
//!
//! On Windows this runs on D3D12 (Vulkan as a fallback); the same code targets
//! Metal on macOS when that platform lands. No Chromium, no WebGL, no
//! JavaScript bridge.
//!
//! The intermediate and target textures are `Rgba16Float`. The WebGL engine
//! this replaces allocated every framebuffer as `RGBA8`, so the grade was
//! computed and stored at eight bits per channel however the source was
//! decoded. That is the reason its output banded.

use easycolor_core::color::{GradeParams, InputColorSpace};

/// Texture format every intermediate and the final target use.
///
/// Half float holds the full 10- and 12-bit source range with headroom to
/// spare, and is filterable on every GPU that meets the app's requirements.
pub const WORKING_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

/// Uniform block handed to `grade.wgsl`.
///
/// Laid out as `vec4`s because WGSL's uniform address space rounds every member
/// up to a 16-byte boundary; packing them by hand keeps the layout obvious and
/// avoids silent padding surprises between backends.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GradeUniforms {
    pub exposure_wb: [f32; 4],
    pub contrast_sat: [f32; 4],
    pub lift: [f32; 4],
    pub gamma: [f32; 4],
    pub gain: [f32; 4],
    pub offset: [f32; 4],
    pub shadows: [f32; 4],
    pub midtones: [f32; 4],
    pub highlights: [f32; 4],
    pub shadows_color: [f32; 4],
    pub highlights_color: [f32; 4],
    pub look: [f32; 4],
    pub flags: [f32; 4],
}

/// How the viewer is showing the grade.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct ViewState {
    /// Show the ungraded source.
    pub bypass: bool,
    /// Split position for the A/B wipe, 0..1. `None` disables the wipe.
    pub wipe: Option<f32>,
    /// 3D LUT blend, 0..1.
    pub lut_intensity: f32,
    /// Whether a LUT is actually loaded.
    pub has_lut: bool,
}

impl GradeUniforms {
    /// Pack a grade for the shader. The parameters are clamped on the way in,
    /// so nothing unbounded reaches the GPU.
    pub fn from_params(params: &GradeParams, view: &ViewState) -> Self {
        let p = params.clamped();
        let space = match p.input_space {
            InputColorSpace::Rec709 => 0.0,
            InputColorSpace::SLog3 => 1.0,
            InputColorSpace::LogC3 => 2.0,
        };
        let rgb4 = |c: [f32; 3]| [c[0], c[1], c[2], 0.0];

        Self {
            exposure_wb: [p.exposure, p.temperature, p.tint, space],
            contrast_sat: [p.contrast, p.pivot, p.saturation, p.vibrance],
            lift: rgb4(p.lift),
            gamma: rgb4(p.gamma),
            gain: rgb4(p.gain),
            offset: rgb4(p.offset),
            shadows: rgb4(p.shadows),
            midtones: rgb4(p.midtones),
            highlights: rgb4(p.highlights),
            shadows_color: rgb4(p.shadows_color),
            highlights_color: rgb4(p.highlights_color),
            look: [
                p.hue_rotate,
                p.film_density,
                p.vignette_amount,
                p.vignette_feather,
            ],
            flags: [
                // Bypass wins over everything, including the wipe.
                if p.bypass || view.bypass { 1.0 } else { 0.0 },
                view.lut_intensity.clamp(0.0, 1.0),
                if view.has_lut { 1.0 } else { 0.0 },
                // A negative split disables the wipe in the shader.
                view.wipe.map(|w| w.clamp(0.0, 1.0)).unwrap_or(-1.0),
            ],
        }
    }

    /// Reinterpret as bytes for `Queue::write_buffer`.
    ///
    /// Sound because the struct is `repr(C)` and every field is `f32`, so it
    /// contains no padding and no invalid bit patterns.
    pub fn as_bytes(&self) -> &[u8] {
        // SAFETY: `Self` is repr(C), all-f32, and therefore has no padding
        // bytes and no niches. The slice borrows for the lifetime of `self`.
        unsafe {
            core::slice::from_raw_parts(
                (self as *const Self) as *const u8,
                core::mem::size_of::<Self>(),
            )
        }
    }
}

/// Bytes the uniform buffer must be sized to.
pub const UNIFORM_SIZE: u64 = core::mem::size_of::<GradeUniforms>() as u64;

/// The WGSL source, embedded so the binary has no runtime file dependency.
pub const SHADER_SOURCE: &str = include_str!("grade.wgsl");

/// Build the bind group layout the shader expects.
pub fn bind_group_layout(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("easycolor.grade.bind_group_layout"),
        entries: &[
            wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: wgpu::BufferSize::new(UNIFORM_SIZE),
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 1,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 2,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 3,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D3,
                    multisampled: false,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 4,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
        ],
    })
}

/// Build the render pipeline.
pub fn pipeline(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    target_format: wgpu::TextureFormat,
) -> wgpu::RenderPipeline {
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("easycolor.grade.shader"),
        source: wgpu::ShaderSource::Wgsl(SHADER_SOURCE.into()),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("easycolor.grade.pipeline_layout"),
        bind_group_layouts: &[Some(layout)],
        immediate_size: 0,
    });

    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("easycolor.grade.pipeline"),
        layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &shader,
            entry_point: Some("vs_main"),
            buffers: &[],
            compilation_options: Default::default(),
        },
        fragment: Some(wgpu::FragmentState {
            module: &shader,
            entry_point: Some("fs_main"),
            targets: &[Some(wgpu::ColorTargetState {
                format: target_format,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            })],
            compilation_options: Default::default(),
        }),
        // A full-screen triangle: three vertices, no vertex buffer.
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleList,
            ..Default::default()
        },
        depth_stencil: None,
        multisample: wgpu::MultisampleState::default(),
        multiview_mask: None,
        cache: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shader must parse and pass validation. This runs naga directly, so
    /// it catches a broken shader on a machine with no GPU — which is where CI
    /// and this development container both live.
    #[test]
    fn the_grade_shader_compiles_and_validates() {
        let module = naga::front::wgsl::parse_str(SHADER_SOURCE).unwrap_or_else(|e| {
            panic!("WGSL failed to parse:\n{}", e.emit_to_string(SHADER_SOURCE))
        });

        let mut validator = naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::default(),
        );
        if let Err(e) = validator.validate(&module) {
            panic!("WGSL failed validation: {e:?}");
        }
    }

    #[test]
    fn the_shader_declares_the_entry_points_the_pipeline_asks_for() {
        let module = naga::front::wgsl::parse_str(SHADER_SOURCE).unwrap();
        let names: Vec<&str> = module
            .entry_points
            .iter()
            .map(|e| e.name.as_str())
            .collect();
        assert!(names.contains(&"vs_main"), "entry points were {names:?}");
        assert!(names.contains(&"fs_main"), "entry points were {names:?}");
    }

    #[test]
    fn the_uniform_block_is_the_size_the_shader_expects() {
        // Thirteen vec4<f32>s.
        assert_eq!(UNIFORM_SIZE, 13 * 16);
        // Uniform buffers must be 16-byte aligned in WGSL's address space.
        assert_eq!(UNIFORM_SIZE % 16, 0);
    }

    #[test]
    fn as_bytes_covers_the_whole_struct() {
        let u = GradeUniforms::from_params(&GradeParams::default(), &ViewState::default());
        assert_eq!(u.as_bytes().len(), UNIFORM_SIZE as usize);
    }

    #[test]
    fn a_neutral_grade_packs_to_neutral_uniforms() {
        let u = GradeUniforms::from_params(&GradeParams::default(), &ViewState::default());
        assert_eq!(u.exposure_wb, [0.0, 0.0, 0.0, 0.0]);
        assert_eq!(u.contrast_sat, [1.0, 0.435, 1.0, 0.0]);
        assert_eq!(u.gamma, [1.0, 1.0, 1.0, 0.0]);
        assert_eq!(u.gain, [1.0, 1.0, 1.0, 0.0]);
        assert_eq!(u.lift, [0.0; 4]);
    }

    #[test]
    fn packing_clamps_a_wild_grade_before_it_reaches_the_gpu() {
        let wild = GradeParams {
            exposure: 1e9,
            gamma: [0.0, -1.0, 1e9],
            contrast: -50.0,
            ..Default::default()
        };
        let u = GradeUniforms::from_params(&wild, &ViewState::default());
        assert_eq!(u.exposure_wb[0], 10.0);
        assert!(u.gamma[0] >= 0.01 && u.gamma[2] <= 4.0);
        assert_eq!(u.contrast_sat[0], 0.0);
        assert!(u.as_bytes().iter().count() > 0);
    }

    #[test]
    fn colour_spaces_map_to_the_indices_the_shader_switches_on() {
        for (space, expected) in [
            (InputColorSpace::Rec709, 0.0),
            (InputColorSpace::SLog3, 1.0),
            (InputColorSpace::LogC3, 2.0),
        ] {
            let p = GradeParams {
                input_space: space,
                ..Default::default()
            };
            let u = GradeUniforms::from_params(&p, &ViewState::default());
            assert_eq!(u.exposure_wb[3], expected, "{space:?} packed wrong");
        }
    }

    #[test]
    fn no_wipe_packs_as_negative_so_the_shader_disables_it() {
        let u = GradeUniforms::from_params(&GradeParams::default(), &ViewState::default());
        assert!(u.flags[3] < 0.0, "got {}", u.flags[3]);

        let view = ViewState {
            wipe: Some(0.5),
            ..Default::default()
        };
        let u = GradeUniforms::from_params(&GradeParams::default(), &view);
        assert_eq!(u.flags[3], 0.5);
    }

    #[test]
    fn an_out_of_range_wipe_is_clamped_not_wrapped() {
        let view = ViewState {
            wipe: Some(5.0),
            ..Default::default()
        };
        let u = GradeUniforms::from_params(&GradeParams::default(), &view);
        assert_eq!(u.flags[3], 1.0);
    }

    #[test]
    fn bypass_is_set_by_either_the_grade_or_the_viewer() {
        let bypassed_grade = GradeParams {
            bypass: true,
            ..Default::default()
        };
        let u = GradeUniforms::from_params(&bypassed_grade, &ViewState::default());
        assert_eq!(u.flags[0], 1.0);

        let view = ViewState {
            bypass: true,
            ..Default::default()
        };
        let u = GradeUniforms::from_params(&GradeParams::default(), &view);
        assert_eq!(u.flags[0], 1.0);
    }

    #[test]
    fn lut_intensity_is_clamped_and_gated_on_a_loaded_lut() {
        let view = ViewState {
            lut_intensity: 9.0,
            has_lut: false,
            ..Default::default()
        };
        let u = GradeUniforms::from_params(&GradeParams::default(), &view);
        assert_eq!(u.flags[1], 1.0, "intensity clamps to 1");
        assert_eq!(u.flags[2], 0.0, "no LUT loaded, so the stage is off");
    }

    #[test]
    fn the_working_format_is_not_eight_bit() {
        // The bug this port exists to fix: the WebGL engine used RGBA8 for
        // every framebuffer while advertising a float pipeline.
        assert_eq!(WORKING_FORMAT, wgpu::TextureFormat::Rgba16Float);
        assert_ne!(WORKING_FORMAT, wgpu::TextureFormat::Rgba8Unorm);
    }
}
