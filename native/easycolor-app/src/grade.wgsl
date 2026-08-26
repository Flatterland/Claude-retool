// EasyColor grade shader.
//
// Stage for stage, this is `easycolor-core::color`. The Rust module is the
// reference; when the maths changes there, it changes here, and
// `tests/shader_matches_core.rs` re-derives the constants from the core crate so
// the two cannot silently diverge.
//
// Everything runs in f32 and the render target is Rgba16Float. The WebGL engine
// this replaces did all of its work in RGBA8, which is what produced banding in
// skies and gradients no matter what the UI claimed.

struct GradeUniforms {
    // x: exposure, y: temperature, z: tint, w: input colour space as a float
    exposure_wb: vec4<f32>,
    // x: contrast, y: pivot, z: saturation, w: vibrance
    contrast_sat: vec4<f32>,
    lift: vec4<f32>,
    gamma: vec4<f32>,
    gain: vec4<f32>,
    offset: vec4<f32>,
    shadows: vec4<f32>,
    midtones: vec4<f32>,
    highlights: vec4<f32>,
    shadows_color: vec4<f32>,
    highlights_color: vec4<f32>,
    // x: hue rotate (radians), y: film density, z: vignette amount,
    // w: vignette feather
    look: vec4<f32>,
    // x: bypass, y: LUT intensity, z: has LUT, w: split-screen wipe position
    // (negative disables the wipe)
    flags: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: GradeUniforms;
@group(0) @binding(1) var src_tex: texture_2d<f32>;
@group(0) @binding(2) var src_sampler: sampler;
@group(0) @binding(3) var lut_tex: texture_3d<f32>;
@group(0) @binding(4) var lut_sampler: sampler;

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

// Full-screen triangle: cheaper than a quad and avoids the diagonal seam.
@vertex
fn vs_main(@builtin(vertex_index) index: u32) -> VertexOutput {
    var out: VertexOutput;
    let x = f32((index << 1u) & 2u);
    let y = f32(index & 2u);
    out.uv = vec2<f32>(x, y);
    out.clip_position = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
    return out;
}

fn luma(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// Sony S-Log3 to linear.
fn slog3_to_linear(x: f32) -> f32 {
    if (x >= 171.2102946929 / 1023.0) {
        return pow(10.0, (x * 1023.0 - 420.0) / 261.5) * (0.18 + 0.01) - 0.01;
    }
    return (x * 1023.0 - 95.0) * 0.01125000 / (171.2102946929 - 95.0);
}

// ARRI Log-C3 (EI 800) to linear.
fn logc3_to_linear(x: f32) -> f32 {
    if (x > 0.149658) {
        return (pow(10.0, (x - 0.385537) / 0.247190) - 0.052272) / 5.555556;
    }
    return (x - 0.092809) / 5.367655;
}

fn apply_input_transform(c: vec3<f32>, space: f32) -> vec3<f32> {
    if (space < 0.5) {
        return c;
    }
    var lin: vec3<f32>;
    if (space < 1.5) {
        lin = vec3<f32>(slog3_to_linear(c.r), slog3_to_linear(c.g), slog3_to_linear(c.b));
    } else {
        lin = vec3<f32>(logc3_to_linear(c.r), logc3_to_linear(c.g), logc3_to_linear(c.b));
    }
    return clamp(pow(max(lin, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn apply_white_balance(c: vec3<f32>, temp: f32, tint: f32) -> vec3<f32> {
    let factor = vec3<f32>(
        1.0 + temp * 0.25 + tint * 0.1,
        1.0 - tint * 0.2,
        1.0 - temp * 0.25 + tint * 0.1
    );
    return clamp(c * factor, vec3<f32>(0.0), vec3<f32>(10.0));
}

fn apply_lift_gamma_gain(
    c: vec3<f32>,
    lift: vec3<f32>,
    gamma: vec3<f32>,
    gain: vec3<f32>,
    offset: vec3<f32>
) -> vec3<f32> {
    var v = c + offset;
    v = gain * (v * (vec3<f32>(1.0) - lift) + lift);
    v = max(v, vec3<f32>(0.0));
    let safe_gamma = max(gamma, vec3<f32>(0.01));
    return pow(v, vec3<f32>(1.0) / safe_gamma);
}

fn apply_saturation(c: vec3<f32>, sat: f32, vibrance: f32) -> vec3<f32> {
    let l = luma(c);
    let max_chan = max(c.r, max(c.g, c.b));
    let min_chan = min(c.r, min(c.g, c.b));
    let current_sat = (max_chan - min_chan) / (max_chan + 0.001);
    let vib_factor = 1.0 + vibrance * (1.0 - current_sat);
    return vec3<f32>(l) + (c - vec3<f32>(l)) * (sat * vib_factor);
}

// Smoothstep that tolerates inverted or degenerate edges. Matches
// `safe_smoothstep` in the core crate; the plain built-in returns garbage when
// edge0 >= edge1, which the tonal-zone weights rely on not happening.
fn safe_smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let low = min(edge0, edge1);
    let high = max(edge0, edge1);
    if (high - low < 0.0001) {
        return select(0.0, 1.0, x >= low);
    }
    let t = clamp((x - low) / (high - low), 0.0, 1.0);
    let res = t * t * (3.0 - 2.0 * t);
    return select(res, 1.0 - res, edge0 > edge1);
}

fn apply_tonal_zones(
    c: vec3<f32>,
    shd: vec3<f32>,
    mid: vec3<f32>,
    hgt: vec3<f32>,
    shd_color: vec3<f32>,
    hgt_color: vec3<f32>
) -> vec3<f32> {
    let l = luma(c);
    let shadow_w = safe_smoothstep(0.5, 0.0, l);
    let highlight_w = safe_smoothstep(0.5, 1.0, l);
    let mid_w = clamp(1.0 - shadow_w - highlight_w, 0.0, 1.0);
    let adjustment = (shd * shd_color) * shadow_w
        + mid * mid_w
        + (hgt * hgt_color) * highlight_w;
    return c + adjustment;
}

fn rgb_to_hsv(c: vec3<f32>) -> vec3<f32> {
    let max_c = max(c.r, max(c.g, c.b));
    let min_c = min(c.r, min(c.g, c.b));
    let d = max_c - min_c;
    var h = 0.0;
    if (d >= 1e-6) {
        if (max_c == c.r) {
            h = ((c.g - c.b) / d) % 6.0 / 6.0;
        } else if (max_c == c.g) {
            h = ((c.b - c.r) / d + 2.0) / 6.0;
        } else {
            h = ((c.r - c.g) / d + 4.0) / 6.0;
        }
    }
    if (h < 0.0) {
        h = h + 1.0;
    }
    let s = select(d / max_c, 0.0, max_c < 1e-6);
    return vec3<f32>(h, s, max_c);
}

fn hsv_to_rgb(hsv: vec3<f32>) -> vec3<f32> {
    let h = fract(hsv.x) * 6.0;
    let s = hsv.y;
    let v = hsv.z;
    let i = floor(h);
    let f = h - i;
    let p = v * (1.0 - s);
    let q = v * (1.0 - s * f);
    let t = v * (1.0 - s * (1.0 - f));
    let idx = i32(i) % 6;
    switch idx {
        case 0: { return vec3<f32>(v, t, p); }
        case 1: { return vec3<f32>(q, v, p); }
        case 2: { return vec3<f32>(p, v, t); }
        case 3: { return vec3<f32>(p, q, v); }
        case 4: { return vec3<f32>(t, p, v); }
        default: { return vec3<f32>(v, p, q); }
    }
}

fn apply_hue_rotate(c: vec3<f32>, angle: f32) -> vec3<f32> {
    if (abs(angle) < 0.001) {
        return c;
    }
    var hsv = rgb_to_hsv(c);
    hsv.x = fract(hsv.x + angle / 6.28318530718);
    return hsv_to_rgb(hsv);
}

fn apply_film_density(c: vec3<f32>, density: f32) -> vec3<f32> {
    if (density <= 0.001) {
        return c;
    }
    let d = clamp(vec3<f32>(1.0) - c, vec3<f32>(0.0), vec3<f32>(1.0));
    return clamp(c * (vec3<f32>(1.0) - density * d * 0.85), vec3<f32>(0.0), vec3<f32>(10.0));
}

fn vignette_factor(uv: vec2<f32>, amount: f32, feather: f32) -> f32 {
    if (abs(amount) < 0.001) {
        return 1.0;
    }
    let d = uv - vec2<f32>(0.5);
    let dist = length(d) * 1.41421356;
    let edge = safe_smoothstep(1.0 - max(feather, 0.01), 1.0, dist);
    return 1.0 - edge * amount;
}

fn grade(c_in: vec3<f32>, uv: vec2<f32>) -> vec3<f32> {
    var c = apply_input_transform(c_in, u.exposure_wb.w);
    c = c * pow(2.0, u.exposure_wb.x);
    c = apply_white_balance(c, u.exposure_wb.y, u.exposure_wb.z);
    c = clamp((c - vec3<f32>(u.contrast_sat.y)) * u.contrast_sat.x + vec3<f32>(u.contrast_sat.y),
              vec3<f32>(0.0), vec3<f32>(10.0));
    c = apply_lift_gamma_gain(c, u.lift.rgb, u.gamma.rgb, u.gain.rgb, u.offset.rgb);
    c = apply_tonal_zones(c, u.shadows.rgb, u.midtones.rgb, u.highlights.rgb,
                          u.shadows_color.rgb, u.highlights_color.rgb);
    c = apply_saturation(c, u.contrast_sat.z, u.contrast_sat.w);
    c = apply_hue_rotate(c, u.look.x);
    c = apply_film_density(c, u.look.y);

    // 3D LUT, mixed by intensity so a look can be auditioned at part strength.
    if (u.flags.z > 0.5 && u.flags.y > 0.001) {
        let looked = textureSampleLevel(lut_tex, lut_sampler, clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)), 0.0).rgb;
        c = mix(c, looked, clamp(u.flags.y, 0.0, 1.0));
    }

    c = c * vignette_factor(uv, u.look.z, u.look.w);
    return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let src = textureSample(src_tex, src_sampler, in.uv);

    // Bypass, and the A/B wipe: left of the split shows the source so a
    // colourist can compare against the ungraded picture in place.
    let wipe = u.flags.w;
    let show_source = u.flags.x > 0.5 || (wipe >= 0.0 && in.uv.x < wipe);
    if (show_source) {
        return vec4<f32>(src.rgb, src.a);
    }
    return vec4<f32>(grade(src.rgb, in.uv), src.a);
}
