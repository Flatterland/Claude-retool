//! EasyColor Studio — native desktop application.
//!
//! Windows first: winit for the window, wgpu on D3D12 (Vulkan as a fallback)
//! for the grade, egui for the interface. No Chromium, no Node, no WebView, no
//! JavaScript bridge — the whole thing is one native binary.
//!
//! The picture is graded into an offscreen `Rgba16Float` target and handed to
//! egui as a texture, so the colour pipeline never round-trips through an
//! 8-bit surface. The render loop only does work when something actually
//! changed; see `AppState::is_dirty`.

// On Windows a release build should not also open a console window behind the
// app. Debug builds keep it, because that is where the logs go.
#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

mod app;
mod media;
mod render;
mod ui;

use std::sync::Arc;

use app::AppState;
use media::FrameSource;
use render::{GradeUniforms, ViewState, UNIFORM_SIZE, WORKING_FORMAT};

use winit::application::ApplicationHandler;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::window::{Window, WindowId};

/// Everything that needs a live GPU device.
struct Gfx {
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,

    pipeline: wgpu::RenderPipeline,
    bind_layout: wgpu::BindGroupLayout,
    uniform_buffer: wgpu::Buffer,
    sampler: wgpu::Sampler,

    /// The uploaded source frame.
    source_texture: wgpu::Texture,
    source_view: wgpu::TextureView,
    /// The identity LUT stands in when none is loaded, so the shader always has
    /// something bound and needs no separate pipeline variant.
    lut_view: wgpu::TextureView,
    /// Offscreen target the graded picture lands in.
    graded_texture: wgpu::Texture,
    graded_view: wgpu::TextureView,
    graded_size: (u32, u32),

    egui_renderer: egui_wgpu::Renderer,
    /// egui's handle to `graded_texture`.
    graded_egui_id: Option<egui::TextureId>,
}

impl Gfx {
    fn new(window: Arc<Window>, frame: &FrameSource) -> Result<Self, String> {
        let size = window.inner_size();
        // Defaults to the primary backends: D3D12 on Windows, with Vulkan as
        // the fallback. WGPU_BACKEND overrides it for debugging.
        let instance = wgpu::Instance::default();

        let surface = instance
            .create_surface(window.clone())
            .map_err(|e| format!("could not create a surface: {e}"))?;

        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
        }))
        .map_err(|e| {
            format!("no suitable GPU found: {e}. EasyColor needs a discrete GPU with D3D12 or Vulkan support.")
        })?;

        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("easycolor.device"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default(),
            ..Default::default()
        }))
        .map_err(|e| format!("could not open the GPU device: {e}"))?;

        let caps = surface.get_capabilities(&adapter);
        let surface_format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: surface_format,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode: caps.present_modes[0],
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &config);

        let bind_layout = render::bind_group_layout(&device);
        let pipeline = render::pipeline(&device, &bind_layout, WORKING_FORMAT);

        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("easycolor.uniforms"),
            size: UNIFORM_SIZE,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("easycolor.sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        let (source_texture, source_view) =
            create_source_texture(&device, frame.width, frame.height);
        let lut_view = create_identity_lut(&device, &queue);
        let (graded_texture, graded_view) =
            create_graded_texture(&device, frame.width, frame.height);

        let egui_renderer = egui_wgpu::Renderer::new(
            &device,
            surface_format,
            egui_wgpu::RendererOptions::default(),
        );

        Ok(Self {
            surface,
            device,
            queue,
            config,
            pipeline,
            bind_layout,
            uniform_buffer,
            sampler,
            source_texture,
            source_view,
            lut_view,
            graded_texture,
            graded_view,
            graded_size: (frame.width, frame.height),
            egui_renderer,
            graded_egui_id: None,
        })
    }

    fn resize(&mut self, width: u32, height: u32) {
        if width == 0 || height == 0 {
            // Minimising reports a zero size; reconfiguring at zero is invalid.
            return;
        }
        self.config.width = width;
        self.config.height = height;
        self.surface.configure(&self.device, &self.config);
    }

    /// Upload the source frame, reallocating only when the size changed.
    fn upload_frame(&mut self, frame: &FrameSource) {
        if self.graded_size != (frame.width, frame.height) {
            let (t, v) = create_source_texture(&self.device, frame.width, frame.height);
            self.source_texture = t;
            self.source_view = v;
            let (gt, gv) = create_graded_texture(&self.device, frame.width, frame.height);
            self.graded_texture = gt;
            self.graded_view = gv;
            self.graded_size = (frame.width, frame.height);
            // The old egui registration points at a freed texture.
            self.graded_egui_id = None;
        }

        self.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.source_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            frame.as_bytes(),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(frame.bytes_per_row()),
                rows_per_image: Some(frame.height),
            },
            wgpu::Extent3d {
                width: frame.width,
                height: frame.height,
                depth_or_array_layers: 1,
            },
        );
    }

    /// Run the grade into the offscreen target.
    fn render_grade(&mut self, params: &easycolor_core::GradeParams, view: &ViewState) {
        let uniforms = GradeUniforms::from_params(params, view);
        self.queue
            .write_buffer(&self.uniform_buffer, 0, uniforms.as_bytes());

        let bind_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("easycolor.grade.bind_group"),
            layout: &self.bind_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&self.source_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&self.lut_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        });

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("easycolor.grade.encoder"),
            });
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("easycolor.grade.pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &self.graded_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &bind_group, &[]);
            // A full-screen triangle: three vertices, no vertex buffer.
            pass.draw(0..3, 0..1);
        }
        self.queue.submit(Some(encoder.finish()));
    }
}

fn create_source_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("easycolor.source"),
        size: wgpu::Extent3d {
            width: width.max(1),
            height: height.max(1),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        // Float, not Rgba8: the source keeps its full decoded precision.
        format: wgpu::TextureFormat::Rgba32Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    (texture, view)
}

fn create_graded_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("easycolor.graded"),
        size: wgpu::Extent3d {
            width: width.max(1),
            height: height.max(1),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: WORKING_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    (texture, view)
}

/// A 2x2x2 identity LUT, bound whenever no real LUT is loaded.
fn create_identity_lut(device: &wgpu::Device, queue: &wgpu::Queue) -> wgpu::TextureView {
    const N: u32 = 2;
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("easycolor.lut.identity"),
        size: wgpu::Extent3d {
            width: N,
            height: N,
            depth_or_array_layers: N,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D3,
        format: wgpu::TextureFormat::Rgba32Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });

    let mut data = Vec::with_capacity((N * N * N * 4) as usize);
    for b in 0..N {
        for g in 0..N {
            for r in 0..N {
                data.extend_from_slice(&[
                    r as f32 / (N - 1) as f32,
                    g as f32 / (N - 1) as f32,
                    b as f32 / (N - 1) as f32,
                    1.0,
                ]);
            }
        }
    }
    // SAFETY: f32 has no invalid bit patterns and the vec is contiguous.
    let bytes = unsafe {
        core::slice::from_raw_parts(
            data.as_ptr() as *const u8,
            core::mem::size_of_val(&data[..]),
        )
    };
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        bytes,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(N * 4 * 4),
            rows_per_image: Some(N),
        },
        wgpu::Extent3d {
            width: N,
            height: N,
            depth_or_array_layers: N,
        },
    );
    texture.create_view(&wgpu::TextureViewDescriptor::default())
}

/// The winit application.
#[derive(Default)]
struct EasyColor {
    window: Option<Arc<Window>>,
    gfx: Option<Gfx>,
    egui_ctx: egui::Context,
    egui_state: Option<egui_winit::State>,
    state: Option<AppState>,
}

impl ApplicationHandler for EasyColor {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        let attrs = Window::default_attributes()
            .with_title("EasyColor Studio")
            .with_inner_size(winit::dpi::LogicalSize::new(1600.0, 980.0))
            .with_min_inner_size(winit::dpi::LogicalSize::new(1100.0, 720.0));

        let window = match event_loop.create_window(attrs) {
            Ok(w) => Arc::new(w),
            Err(e) => {
                eprintln!("EasyColor: could not create a window: {e}");
                event_loop.exit();
                return;
            }
        };

        let state = AppState::new(FrameSource::grey_card(1920, 1080));
        let gfx = match Gfx::new(window.clone(), &state.frame) {
            Ok(g) => g,
            Err(e) => {
                // A GPU failure is fatal, but it should say why rather than
                // vanishing.
                eprintln!("EasyColor: {e}");
                event_loop.exit();
                return;
            }
        };

        let egui_state = egui_winit::State::new(
            self.egui_ctx.clone(),
            egui::ViewportId::ROOT,
            &window,
            Some(window.scale_factor() as f32),
            None,
            Some(gfx.device.limits().max_texture_dimension_2d as usize),
        );

        self.window = Some(window);
        self.gfx = Some(gfx);
        self.egui_state = Some(egui_state);
        self.state = Some(state);
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        let (Some(window), Some(gfx), Some(egui_state), Some(state)) = (
            self.window.as_ref(),
            self.gfx.as_mut(),
            self.egui_state.as_mut(),
            self.state.as_mut(),
        ) else {
            return;
        };

        // Let egui see the event first; it reports whether it consumed it.
        let response = egui_state.on_window_event(window, &event);
        if response.repaint {
            state.touch();
        }

        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(size) => {
                gfx.resize(size.width, size.height);
                state.touch();
            }
            WindowEvent::RedrawRequested => {
                if let Err(e) = draw_frame(window, gfx, egui_state, &self.egui_ctx, state) {
                    eprintln!("EasyColor: frame dropped: {e}");
                }
            }
            _ => {}
        }

        // Only ask for another frame when something actually changed. This is
        // the fix for the WebGL app's unconditional requestAnimationFrame loop,
        // which re-rendered and re-measured the scopes every tick even while
        // paused with nothing on screen moving.
        if state.is_dirty() {
            window.request_redraw();
        }
    }
}

fn draw_frame(
    window: &Arc<Window>,
    gfx: &mut Gfx,
    egui_state: &mut egui_winit::State,
    egui_ctx: &egui::Context,
    state: &mut AppState,
) -> Result<(), String> {
    gfx.upload_frame(&state.frame);
    gfx.render_grade(&state.params, &state.view);

    // Register (or re-register) the graded picture with egui.
    let graded_id = match gfx.graded_egui_id {
        Some(id) => id,
        None => {
            let id = gfx.egui_renderer.register_native_texture(
                &gfx.device,
                &gfx.graded_view,
                wgpu::FilterMode::Linear,
            );
            gfx.graded_egui_id = Some(id);
            id
        }
    };

    let raw_input = egui_state.take_egui_input(window);
    let mut file_request = None;
    let full_output = egui_ctx.run_ui(raw_input, |egui_ui| {
        ui::handle_shortcuts(egui_ui.ctx(), state);
        file_request = ui::draw(egui_ui, state);

        // The viewer fills whatever is left after the panels.
        egui::CentralPanel::no_frame().show(egui_ui, |egui_ui| {
            let available = egui_ui.available_size();
            let (w, h) = gfx.graded_size;
            let aspect = w as f32 / h.max(1) as f32;
            // Fit the picture without distorting it.
            let mut size = egui::vec2(available.x, available.x / aspect);
            if size.y > available.y {
                size = egui::vec2(available.y * aspect, available.y);
            }
            egui_ui.centered_and_justified(|egui_ui| {
                egui_ui.add(egui::Image::from_texture(egui::load::SizedTexture::new(
                    graded_id, size,
                )));
            });
        });
    });

    if let Some(request) = file_request {
        handle_file_request(request, state);
    }

    egui_state.handle_platform_output(window, full_output.platform_output);
    let paint_jobs = egui_ctx.tessellate(full_output.shapes, full_output.pixels_per_point);

    // wgpu 29 reports acquisition as an enum rather than a Result. Timeout,
    // occlusion and an outdated surface are all "skip this frame and come
    // back", not errors worth surfacing to the user.
    let frame = match gfx.surface.get_current_texture() {
        wgpu::CurrentSurfaceTexture::Success(f) => f,
        wgpu::CurrentSurfaceTexture::Suboptimal(f) => {
            gfx.surface.configure(&gfx.device, &gfx.config);
            f
        }
        wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
            gfx.surface.configure(&gfx.device, &gfx.config);
            return Ok(());
        }
        wgpu::CurrentSurfaceTexture::Timeout | wgpu::CurrentSurfaceTexture::Occluded => {
            return Ok(());
        }
        other => return Err(format!("could not acquire a surface texture: {other:?}")),
    };
    let view = frame
        .texture
        .create_view(&wgpu::TextureViewDescriptor::default());

    let mut encoder = gfx
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("easycolor.egui.encoder"),
        });

    for (id, delta) in &full_output.textures_delta.set {
        gfx.egui_renderer
            .update_texture(&gfx.device, &gfx.queue, *id, delta);
    }
    let screen = egui_wgpu::ScreenDescriptor {
        size_in_pixels: [gfx.config.width, gfx.config.height],
        pixels_per_point: full_output.pixels_per_point,
    };
    gfx.egui_renderer
        .update_buffers(&gfx.device, &gfx.queue, &mut encoder, &paint_jobs, &screen);

    {
        let pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("easycolor.egui.pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: 0.043,
                        g: 0.055,
                        b: 0.078,
                        a: 1.0,
                    }),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        gfx.egui_renderer
            .render(&mut pass.forget_lifetime(), &paint_jobs, &screen);
    }

    gfx.queue.submit(Some(encoder.finish()));
    frame.present();

    for id in &full_output.textures_delta.free {
        gfx.egui_renderer.free_texture(id);
    }

    state.clear_dirty();
    Ok(())
}

/// Anything the UI asked for that needs the filesystem.
fn handle_file_request(request: ui::UiRequest, state: &mut AppState) {
    match request {
        ui::UiRequest::OpenLut => {
            let Some(path) = rfd::FileDialog::new()
                .add_filter("3D LUT", &["cube"])
                .pick_file()
            else {
                return;
            };
            let name = path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "LUT".to_string());
            match std::fs::read_to_string(&path) {
                Ok(text) => {
                    if let Err(e) = state.load_lut(&name, &text) {
                        state.last_error = Some(format!("Could not read that LUT: {e}"));
                    }
                }
                Err(e) => {
                    state.last_error = Some(format!("Could not open {}: {e}", path.display()))
                }
            }
        }
        ui::UiRequest::ExportLut { size } => {
            let Some(path) = rfd::FileDialog::new()
                .add_filter("3D LUT", &["cube"])
                .set_file_name("EasyColor_Grade.cube")
                .save_file()
            else {
                return;
            };
            let title = path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "EasyColor".to_string());
            match state.export_lut(size, &title) {
                Ok(text) => {
                    if let Err(e) = std::fs::write(&path, text) {
                        state.last_error = Some(format!("Could not save the LUT: {e}"));
                    }
                }
                Err(e) => state.last_error = Some(format!("Could not bake that LUT: {e}")),
            }
        }
        ui::UiRequest::OpenImage => {
            // Still and video decoding is the next piece of work; see
            // native/README.md. Say so rather than silently doing nothing.
            state.last_error =
                Some("Media import is not wired up yet — see native/README.md".to_string());
        }
    }
}

fn main() {
    env_logger::init();

    let event_loop = match EventLoop::new() {
        Ok(e) => e,
        Err(e) => {
            eprintln!("EasyColor: could not start the event loop: {e}");
            std::process::exit(1);
        }
    };
    // Wait for events rather than spinning: an idle grading app should not burn
    // a core doing nothing.
    event_loop.set_control_flow(ControlFlow::Wait);

    let mut app = EasyColor::default();
    if let Err(e) = event_loop.run_app(&mut app) {
        eprintln!("EasyColor: {e}");
        std::process::exit(1);
    }
}
