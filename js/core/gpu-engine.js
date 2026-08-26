/**
 * EasyColor - GPU Rendering & Color Grading Shader Engine
 * High-performance WebGL2 32-bit floating-point pipeline with Aspect Ratio Preservation & S-Log3 CST.
 */

export class GPUEngine {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance'
    });

    if (!gl) {
      throw new Error('WebGL 2.0 is not supported in this browser.');
    }
    this.gl = gl;

    this.floatBufferExt = gl.getExtension('EXT_color_buffer_float');
    this.floatLinearExt = gl.getExtension('OES_texture_float_linear');

    // Query GPU texture capabilities
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 8192;

    this.initBuffers();
    this.initShaders();
    this.initTextures();
    this.initLUT();

    this.viewportWidth = canvas.width;
    this.viewportHeight = canvas.height;
    this.sourceWidth = 3840;
    this.sourceHeight = 2160;
    this.currentViewRect = { x: 0, y: 0, width: canvas.width, height: canvas.height };

    this.falseColorEnabled = false;
    this.bypassAll = false;
    this.grainTime = 0;
  }

  initBuffers() {
    const gl = this.gl;
    const positions = new Float32Array([
      -1, -1,  0, 0,
       1, -1,  1, 0,
      -1,  1,  0, 1,
      -1,  1,  0, 1,
       1, -1,  1, 0,
       1,  1,  1, 1,
    ]);

    this.quadVAO = gl.createVertexArray();
    this.quadVBO = gl.createBuffer();
    gl.bindVertexArray(this.quadVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVBO);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    gl.bindVertexArray(null);
  }

  initShaders() {
    const gl = this.gl;

    const vsSource = `#version 300 es
    layout(location = 0) in vec2 a_position;
    layout(location = 1) in vec2 a_texCoord;
    out vec2 v_texCoord;
    void main() {
      v_texCoord = vec2(a_texCoord.x, 1.0 - a_texCoord.y);
      gl_Position = vec4(a_position, 0.0, 1.0);
    }`;

    const fsSource = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    precision highp sampler3D;

    in vec2 v_texCoord;
    out vec4 fragColor;

    uniform sampler2D u_sourceTexture;
    uniform sampler2D u_curveTexture;
    uniform sampler3D u_lutTexture;
    uniform bool u_useLUT;
    uniform float u_lutIntensity;
    uniform vec2 u_resolution;

    // Color Space Transform (CST)
    uniform int u_inputColorSpace; // 0: Rec.709, 1: Sony S-Log3/S-Gamut3.Cine, 2: ARRI Log-C3

    // Node Parameters
    uniform vec3 u_temperatureTint;
    uniform vec4 u_contrastPivot;
    uniform vec4 u_lift;
    uniform vec4 u_gamma;
    uniform vec4 u_gain;
    uniform vec4 u_offset;
    uniform vec3 u_shadows;
    uniform vec3 u_midtones;
    uniform vec3 u_highlights;
    uniform vec3 u_shadowsColor;
    uniform vec3 u_highlightsColor;
    uniform float u_hueRotate;
    uniform float u_colorBoost;

    // Qualifier / Keyer
    uniform bool u_useQualifier;
    uniform vec3 u_qualifierHue;
    uniform vec3 u_qualifierSat;
    uniform vec3 u_qualifierLum;
    uniform bool u_qualifierInvert;
    uniform bool u_showQualifierMatte;

    // Power Window / Mask
    uniform bool u_useMask;
    uniform int u_maskType;
    uniform vec2 u_maskCenter;
    uniform vec2 u_maskSize;
    uniform float u_maskRotation;
    uniform float u_maskFeather;
    uniform bool u_maskInvert;

    // Film Effects
    uniform float u_filmGrain;
    uniform float u_grainTime;
    uniform float u_vignetteAmount;
    uniform float u_vignetteFeather;
    uniform bool u_falseColor;
    uniform bool u_bypass;

    // Helpers
    vec3 rgb2hsv(vec3 c) {
      vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
      vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
      vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
      float d = q.x - min(q.w, q.y);
      float e = 1.0e-10;
      return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
    }

    vec3 hsv2rgb(vec3 c) {
      vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
      vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
      return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
    }

    float getLuma(vec3 rgb) {
      return dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    }

    // Native Mathematical Sony S-Log3 / S-Gamut3.Cine to Rec.709 Transform
    vec3 convertSLog3ToRec709(vec3 slog) {
      vec3 lin;
      for (int i = 0; i < 3; i++) {
        float y = slog[i];
        if (y >= 0.16736) {
          lin[i] = (pow(10.0, (y * 1023.0 - 420.0) / 261.5) - 0.01) * (0.18 / 0.9);
        } else {
          lin[i] = (y * 1023.0 - 95.0) * (0.01 / (171.2102946929 - 95.0));
        }
      }
      
      mat3 sGamut3CineTo709 = mat3(
         1.5866, -0.0914, -0.0045,
        -0.4947,  1.1498, -0.1077,
        -0.0919, -0.0584,  1.1122
      );
      vec3 lin709 = sGamut3CineTo709 * lin;
      
      vec3 out709;
      for (int i = 0; i < 3; i++) {
        float x = max(0.0, lin709[i]);
        float tonemapped = (x * (1.0 + x * 0.28)) / (x + 0.24) * 0.96;
        out709[i] = pow(clamp(tonemapped, 0.0, 1.0), 1.0 / 2.2);
      }
      return out709;
    }

    vec3 convertLogC3ToRec709(vec3 logc) {
      vec3 lin;
      const float cut = 0.010591;
      const float a = 5.555556;
      const float b = 0.052272;
      const float c = 0.247190;
      const float d = 0.385537;
      const float e = 5.367655;
      const float f = 0.092809;
      for (int i = 0; i < 3; i++) {
        float y = logc[i];
        if (y > e * cut + f) {
          lin[i] = (pow(10.0, (y - d) / c) - b) / a;
        } else {
          lin[i] = (y - f) / e;
        }
      }
      mat3 awgTo709 = mat3(
         1.6175, -0.0709, -0.0002,
        -0.5372,  1.1211, -0.0817,
        -0.0803, -0.0502,  1.0819
      );
      vec3 lin709 = awgTo709 * lin;
      vec3 out709;
      for (int i = 0; i < 3; i++) {
        float x = max(0.0, lin709[i]);
        float tonemapped = (x * (1.0 + x * 0.25)) / (x + 0.22) * 0.95;
        out709[i] = pow(clamp(tonemapped, 0.0, 1.0), 1.0 / 2.2);
      }
      return out709;
    }

    vec3 applyWhiteBalance(vec3 color, float temp, float tint) {
      vec3 factor = vec3(
        1.0 + temp * 0.25 + tint * 0.1,
        1.0 - tint * 0.2,
        1.0 - temp * 0.25 + tint * 0.1
      );
      return clamp(color * factor, 0.0, 10.0);
    }

    vec3 applyContrast(vec3 color, float contrast, float pivot) {
      return clamp(((color - pivot) * contrast) + pivot, 0.0, 10.0);
    }

    vec3 applyLiftGammaGain(vec3 color, vec3 lift, vec3 gamma, vec3 gain, vec3 offset) {
      vec3 c = color + offset;
      c = gain * (c * (1.0 - lift) + lift);
      c = max(c, vec3(0.0));
      vec3 safeGamma = max(gamma, vec3(0.01));
      c = pow(c, 1.0 / safeGamma);
      return c;
    }

    vec3 applySaturation(vec3 color, float sat, float vibrance) {
      float luma = getLuma(color);
      float maxChan = max(color.r, max(color.g, color.b));
      float minChan = min(color.r, min(color.g, color.b));
      float currentSat = (maxChan - minChan) / (maxChan + 0.001);
      float vibFactor = 1.0 + vibrance * (1.0 - currentSat);
      return mix(vec3(luma), color, sat * vibFactor);
    }

    vec3 applyHueRotate(vec3 color, float angle) {
      if (abs(angle) < 0.001) return color;
      vec3 hsv = rgb2hsv(color);
      hsv.x = fract(hsv.x + angle / 6.2831853);
      return hsv2rgb(hsv);
    }

    vec3 applyTonalZones(vec3 color, vec3 shd, vec3 mid, vec3 hgt, vec3 shdColor, vec3 hgtColor) {
      float luma = getLuma(color);
      float shadowWeight = smoothstep(0.5, 0.0, luma);
      float highlightWeight = smoothstep(0.5, 1.0, luma);
      float midtoneWeight = 1.0 - shadowWeight - highlightWeight;

      vec3 adjustment = (shd * shdColor) * shadowWeight +
                        mid * midtoneWeight +
                        (hgt * hgtColor) * highlightWeight;
      return color + adjustment;
    }

    vec3 applyCurves(vec3 color, sampler2D curveTex) {
      float r = texture(curveTex, vec2(clamp(color.r, 0.0, 1.0), 0.125)).r;
      float g = texture(curveTex, vec2(clamp(color.g, 0.0, 1.0), 0.375)).g;
      float b = texture(curveTex, vec2(clamp(color.b, 0.0, 1.0), 0.625)).b;
      float master = texture(curveTex, vec2(clamp(getLuma(color), 0.0, 1.0), 0.875)).a;
      return vec3(r, g, b) * master;
    }

    float calculateQualifierMatte(vec3 color) {
      if (!u_useQualifier) return 1.0;
      vec3 hsv = rgb2hsv(color);
      
      float hueDist = abs(hsv.x - u_qualifierHue.x);
      hueDist = min(hueDist, 1.0 - hueDist);
      float hueHalfWidth = u_qualifierHue.y * 0.5;
      float hueSoft = max(u_qualifierHue.z, 0.001);
      float hueMatte = 1.0 - smoothstep(hueHalfWidth, hueHalfWidth + hueSoft, hueDist);

      float satMin = u_qualifierSat.x;
      float satMax = u_qualifierSat.y;
      float satSoft = max(u_qualifierSat.z, 0.001);
      float satMatte = smoothstep(satMin - satSoft, satMin, hsv.y) * (1.0 - smoothstep(satMax, satMax + satSoft, hsv.y));

      float lum = getLuma(color);
      float lumMin = u_qualifierLum.x;
      float lumMax = u_qualifierLum.y;
      float lumSoft = max(u_qualifierLum.z, 0.001);
      float lumMatte = smoothstep(lumMin - lumSoft, lumMin, lum) * (1.0 - smoothstep(lumMax, lumMax + lumSoft, lum));

      float matte = hueMatte * satMatte * lumMatte;
      if (u_qualifierInvert) matte = 1.0 - matte;
      return clamp(matte, 0.0, 1.0);
    }

    float calculateMask(vec2 uv) {
      if (!u_useMask || u_maskType == 0) return 1.0;
      vec2 center = u_maskCenter;
      vec2 d = uv - center;

      float cosA = cos(u_maskRotation);
      float sinA = sin(u_maskRotation);
      vec2 rotD = vec2(d.x * cosA - d.y * sinA, d.x * sinA + d.y * cosA);

      float mask = 1.0;
      if (u_maskType == 1 || u_maskType == 3) {
        // Ellipse or Vignette
        vec2 radii = max(u_maskSize, vec2(0.01));
        float dist = length(rotD / radii);
        float feather = max(u_maskFeather, 0.001);
        mask = 1.0 - smoothstep(1.0 - feather, 1.0 + feather, dist);
      } else if (u_maskType == 2) {
        // Rectangle
        vec2 halfSize = max(u_maskSize, vec2(0.01));
        vec2 dBox = abs(rotD) - halfSize;
        float dist = max(dBox.x, dBox.y);
        float feather = max(u_maskFeather, 0.001) * 0.5;
        mask = 1.0 - smoothstep(-feather, feather, dist);
      }

      if (u_maskInvert) mask = 1.0 - mask;
      return clamp(mask, 0.0, 1.0);
    }

    float generateGrain(vec2 uv, float time) {
      vec2 p = uv * u_resolution + vec2(time * 123.456, time * 789.123);
      float noise = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      return (noise - 0.5) * 2.0;
    }

    vec3 applyFalseColor(float luma) {
      if (luma < 0.02) return vec3(0.5, 0.0, 0.5);
      if (luma < 0.10) return vec3(0.0, 0.0, 1.0);
      if (luma >= 0.38 && luma <= 0.44) return vec3(0.0, 0.8, 0.2);
      if (luma >= 0.55 && luma <= 0.65) return vec3(1.0, 0.4, 0.7);
      if (luma > 0.98) return vec3(1.0, 0.0, 0.0);
      if (luma > 0.90) return vec3(1.0, 0.8, 0.0);
      return vec3(luma);
    }

    void main() {
      vec4 baseColor = texture(u_sourceTexture, v_texCoord);
      if (u_bypass) {
        fragColor = baseColor;
        return;
      }

      vec3 c = baseColor.rgb;

      // 0. Native Input Color Space Transform (CST)
      if (u_inputColorSpace == 1) {
        c = convertSLog3ToRec709(c);
      } else if (u_inputColorSpace == 2) {
        c = convertLogC3ToRec709(c);
      }

      // 1. Exposure
      float exposure = u_temperatureTint.z;
      c *= exp2(exposure);

      // 2. White Balance
      c = applyWhiteBalance(c, u_temperatureTint.x, u_temperatureTint.y);

      // 3. Contrast & Pivot
      c = applyContrast(c, u_contrastPivot.x, u_contrastPivot.y);

      // 4. Lift / Gamma / Gain / Offset
      vec3 liftRGB = u_lift.rgb + vec3(u_lift.w);
      vec3 gammaRGB = u_gamma.rgb + vec3(u_gamma.w);
      vec3 gainRGB = u_gain.rgb + vec3(u_gain.w);
      vec3 offsetRGB = u_offset.rgb + vec3(u_offset.w);
      c = applyLiftGammaGain(c, liftRGB, gammaRGB, gainRGB, offsetRGB);

      // 5. Tonal Zones
      c = applyTonalZones(c, u_shadows, u_midtones, u_highlights, u_shadowsColor, u_highlightsColor);

      // 6. Curves
      c = applyCurves(c, u_curveTexture);

      // 7. Saturation & Vibrance
      c = applySaturation(c, u_contrastPivot.z, u_contrastPivot.w);

      // 8. Hue Rotation
      c = applyHueRotate(c, u_hueRotate);

      // 9. 3D LUT
      if (u_useLUT) {
        vec3 lutSample = texture(u_lutTexture, clamp(c, 0.0, 1.0)).rgb;
        c = mix(c, lutSample, u_lutIntensity);
      }

      // Calculate Qualifiers & Masks
      float qualMatte = calculateQualifierMatte(baseColor.rgb);
      float maskMatte = calculateMask(v_texCoord);
      float totalMatte = qualMatte * maskMatte;

      c = mix(baseColor.rgb, c, totalMatte);

      if (u_showQualifierMatte && u_useQualifier) {
        fragColor = vec4(vec3(qualMatte), 1.0);
        return;
      }

      // 10. Film Grain
      if (u_filmGrain > 0.0) {
        float luma = getLuma(c);
        float grainWeight = 4.0 * luma * (1.0 - luma);
        float grain = generateGrain(v_texCoord, u_grainTime) * u_filmGrain * 0.15 * grainWeight;
        c += vec3(grain);
      }

      // 11. Vignette
      if (u_vignetteAmount > 0.0) {
        float dist = length((v_texCoord - vec2(0.5)) * vec2(u_resolution.x / u_resolution.y, 1.0));
        float vig = smoothstep(u_vignetteFeather, u_vignetteFeather + 0.5, dist);
        c *= (1.0 - vig * u_vignetteAmount);
      }

      // 12. False Color Mode
      if (u_falseColor) {
        c = applyFalseColor(getLuma(c));
      }

      fragColor = vec4(clamp(c, 0.0, 10.0), baseColor.a);
    }`;

    this.program = this.createShaderProgram(vsSource, fsSource);
    this.extractUniformLocations();
  }

  createShaderProgram(vsSource, fsSource) {
    const gl = this.gl;
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSource);
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      throw new Error(`Vertex Shader Error: ${gl.getShaderInfoLog(vs)}`);
    }

    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSource);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      throw new Error(`Fragment Shader Error: ${gl.getShaderInfoLog(fs)}`);
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program Link Error: ${gl.getProgramInfoLog(prog)}`);
    }
    return prog;
  }

  extractUniformLocations() {
    const gl = this.gl;
    const p = this.program;
    this.uniforms = {
      sourceTexture: gl.getUniformLocation(p, 'u_sourceTexture'),
      curveTexture: gl.getUniformLocation(p, 'u_curveTexture'),
      lutTexture: gl.getUniformLocation(p, 'u_lutTexture'),
      useLUT: gl.getUniformLocation(p, 'u_useLUT'),
      lutIntensity: gl.getUniformLocation(p, 'u_lutIntensity'),
      inputColorSpace: gl.getUniformLocation(p, 'u_inputColorSpace'),
      resolution: gl.getUniformLocation(p, 'u_resolution'),
      temperatureTint: gl.getUniformLocation(p, 'u_temperatureTint'),
      contrastPivot: gl.getUniformLocation(p, 'u_contrastPivot'),
      lift: gl.getUniformLocation(p, 'u_lift'),
      gamma: gl.getUniformLocation(p, 'u_gamma'),
      gain: gl.getUniformLocation(p, 'u_gain'),
      offset: gl.getUniformLocation(p, 'u_offset'),
      shadows: gl.getUniformLocation(p, 'u_shadows'),
      midtones: gl.getUniformLocation(p, 'u_midtones'),
      highlights: gl.getUniformLocation(p, 'u_highlights'),
      shadowsColor: gl.getUniformLocation(p, 'u_shadowsColor'),
      highlightsColor: gl.getUniformLocation(p, 'u_highlightsColor'),
      hueRotate: gl.getUniformLocation(p, 'u_hueRotate'),
      colorBoost: gl.getUniformLocation(p, 'u_colorBoost'),
      useQualifier: gl.getUniformLocation(p, 'u_useQualifier'),
      qualifierHue: gl.getUniformLocation(p, 'u_qualifierHue'),
      qualifierSat: gl.getUniformLocation(p, 'u_qualifierSat'),
      qualifierLum: gl.getUniformLocation(p, 'u_qualifierLum'),
      qualifierInvert: gl.getUniformLocation(p, 'u_qualifierInvert'),
      showQualifierMatte: gl.getUniformLocation(p, 'u_showQualifierMatte'),
      useMask: gl.getUniformLocation(p, 'u_useMask'),
      maskType: gl.getUniformLocation(p, 'u_maskType'),
      maskCenter: gl.getUniformLocation(p, 'u_maskCenter'),
      maskSize: gl.getUniformLocation(p, 'u_maskSize'),
      maskRotation: gl.getUniformLocation(p, 'u_maskRotation'),
      maskFeather: gl.getUniformLocation(p, 'u_maskFeather'),
      maskInvert: gl.getUniformLocation(p, 'u_maskInvert'),
      filmGrain: gl.getUniformLocation(p, 'u_filmGrain'),
      grainTime: gl.getUniformLocation(p, 'u_grainTime'),
      vignetteAmount: gl.getUniformLocation(p, 'u_vignetteAmount'),
      vignetteFeather: gl.getUniformLocation(p, 'u_vignetteFeather'),
      falseColor: gl.getUniformLocation(p, 'u_falseColor'),
      bypass: gl.getUniformLocation(p, 'u_bypass'),
    };
  }

  initTextures() {
    const gl = this.gl;

    this.sourceTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    this.curveTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.updateIdentityCurves();
  }

  initLUT() {
    const gl = this.gl;
    const size = 16;
    const lutData = new Uint8Array(size * size * size * 4);
    let idx = 0;
    for (let b = 0; b < size; b++) {
      for (let g = 0; g < size; g++) {
        for (let r = 0; r < size; r++) {
          lutData[idx++] = Math.round((r / (size - 1)) * 255);
          lutData[idx++] = Math.round((g / (size - 1)) * 255);
          lutData[idx++] = Math.round((b / (size - 1)) * 255);
          lutData[idx++] = 255;
        }
      }
    }

    this.lutTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, this.lutTexture);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lutData);
    this.hasLUT = false;
    this.lutIntensity = 1.0;
  }

  load3DLUTData(size, dataFloatArray) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTexture);
    
    let formatted;
    if (this.floatBufferExt) {
      formatted = new Float32Array(size * size * size * 4);
      for (let i = 0; i < size * size * size; i++) {
        formatted[i * 4 + 0] = dataFloatArray[i * 3 + 0];
        formatted[i * 4 + 1] = dataFloatArray[i * 3 + 1];
        formatted[i * 4 + 2] = dataFloatArray[i * 3 + 2];
        formatted[i * 4 + 3] = 1.0;
      }
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, size, size, size, 0, gl.RGBA, gl.FLOAT, formatted);
    } else {
      formatted = new Uint8Array(size * size * size * 4);
      for (let i = 0; i < size * size * size; i++) {
        formatted[i * 4 + 0] = Math.round(dataFloatArray[i * 3 + 0] * 255);
        formatted[i * 4 + 1] = Math.round(dataFloatArray[i * 3 + 1] * 255);
        formatted[i * 4 + 2] = Math.round(dataFloatArray[i * 3 + 2] * 255);
        formatted[i * 4 + 3] = 255;
      }
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, formatted);
    }

    this.hasLUT = true;
  }

  updateIdentityCurves() {
    const gl = this.gl;
    const curveData = new Uint8Array(256 * 4 * 4);
    for (let i = 0; i < 256; i++) {
      for (let row = 0; row < 4; row++) {
        const offset = (row * 256 + i) * 4;
        curveData[offset + 0] = i;
        curveData[offset + 1] = i;
        curveData[offset + 2] = i;
        curveData[offset + 3] = 255;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveData);
  }

  updateCurvesData(redSpline, greenSpline, blueSpline, masterSpline) {
    const gl = this.gl;
    const curveData = new Uint8Array(256 * 4 * 4);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      const rVal = Math.round(Math.max(0, Math.min(1, redSpline ? redSpline(t) : t)) * 255);
      const gVal = Math.round(Math.max(0, Math.min(1, greenSpline ? greenSpline(t) : t)) * 255);
      const bVal = Math.round(Math.max(0, Math.min(1, blueSpline ? blueSpline(t) : t)) * 255);
      const mVal = Math.round(Math.max(0, Math.min(1, masterSpline ? masterSpline(t) : t)) * 255);

      let idx = (0 * 256 + i) * 4;
      curveData[idx + 0] = rVal;
      idx = (1 * 256 + i) * 4;
      curveData[idx + 1] = gVal;
      idx = (2 * 256 + i) * 4;
      curveData[idx + 2] = bVal;
      idx = (3 * 256 + i) * 4;
      curveData[idx + 3] = mVal;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveData);
  }

  uploadVideoFrame(sourceElement) {
    const gl = this.gl;
    const w = sourceElement.videoWidth || sourceElement.naturalWidth || sourceElement.width || 3840;
    const h = sourceElement.videoHeight || sourceElement.naturalHeight || sourceElement.height || 2160;
    this.sourceWidth = w;
    this.sourceHeight = h;

    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceElement);
  }

  uploadImage(imageElement) {
    const gl = this.gl;
    this.sourceWidth = imageElement.naturalWidth || imageElement.width || 3840;
    this.sourceHeight = imageElement.naturalHeight || imageElement.height || 2160;

    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageElement);
  }

  // Calculate Aspect-Ratio Preserving Destination Box (Letterbox / Pillarbox)
  computeFittedViewport() {
    const canvasW = this.canvas.width;
    const canvasH = this.canvas.height;
    const srcW = this.sourceWidth || 3840;
    const srcH = this.sourceHeight || 2160;

    const srcAspect = srcW / srcH;
    const canvasAspect = canvasW / Math.max(1, canvasH);

    let fitW, fitH, offX, offY;
    if (srcAspect > canvasAspect) {
      // Source is wider than canvas -> Letterbox (black bars top & bottom)
      fitW = canvasW;
      fitH = canvasW / srcAspect;
      offX = 0;
      offY = (canvasH - fitH) / 2;
    } else {
      // Source is taller than canvas -> Pillarbox (black bars left & right)
      fitH = canvasH;
      fitW = canvasH * srcAspect;
      offX = (canvasW - fitW) / 2;
      offY = 0;
    }

    this.currentViewRect = {
      x: Math.round(offX),
      y: Math.round(offY),
      width: Math.round(fitW),
      height: Math.round(fitH),
      srcWidth: srcW,
      srcHeight: srcH,
      aspect: srcAspect
    };

    return this.currentViewRect;
  }

  render(params, targetFramebuffer = null) {
    const gl = this.gl;
    this.grainTime += 0.016;

    const fit = this.computeFittedViewport();

    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFramebuffer);

    if (!targetFramebuffer) {
      // Clear entire canvas with studio dark background
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0.027, 0.035, 0.055, 1.0); // #07090e
      gl.clear(gl.COLOR_BUFFER_BIT);

      // Render fitted aspect-ratio box (OpenGL Y starts from bottom)
      const glBottomY = this.canvas.height - (fit.y + fit.height);
      gl.viewport(fit.x, glBottomY, fit.width, fit.height);
    } else {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.uniform1i(this.uniforms.sourceTexture, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.uniform1i(this.uniforms.curveTexture, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTexture);
    gl.uniform1i(this.uniforms.lutTexture, 2);

    gl.uniform1i(this.uniforms.useLUT, (this.hasLUT && (params.useLUT !== false)) ? 1 : 0);
    gl.uniform1f(this.uniforms.lutIntensity, params.lutIntensity ?? 1.0);
    gl.uniform1i(this.uniforms.inputColorSpace, params.inputColorSpace ?? 0);
    gl.uniform2f(this.uniforms.resolution, fit.width, fit.height);

    const temp = params.temperature ?? 0.0;
    const tint = params.tint ?? 0.0;
    const exp = params.exposure ?? 0.0;
    gl.uniform3f(this.uniforms.temperatureTint, temp, tint, exp);

    const contrast = params.contrast ?? 1.0;
    const pivot = params.pivot ?? 0.435;
    const sat = params.saturation ?? 1.0;
    const vibrance = params.vibrance ?? 0.0;
    gl.uniform4f(this.uniforms.contrastPivot, contrast, pivot, sat, vibrance);

    const lift = params.lift || { r: 0, g: 0, b: 0, master: 0 };
    const gamma = params.gamma || { r: 1, g: 1, b: 1, master: 0 };
    const gain = params.gain || { r: 1, g: 1, b: 1, master: 0 };
    const offset = params.offset || { r: 0, g: 0, b: 0, master: 0 };

    gl.uniform4f(this.uniforms.lift, lift.r || 0, lift.g || 0, lift.b || 0, lift.master || 0);
    gl.uniform4f(this.uniforms.gamma, gamma.r ?? 1, gamma.g ?? 1, gamma.b ?? 1, gamma.master || 0);
    gl.uniform4f(this.uniforms.gain, gain.r ?? 1, gain.g ?? 1, gain.b ?? 1, gain.master || 0);
    gl.uniform4f(this.uniforms.offset, offset.r || 0, offset.g || 0, offset.b || 0, offset.master || 0);

    const shd = params.shadows || { r: 0, g: 0, b: 0 };
    const mid = params.midtones || { r: 0, g: 0, b: 0 };
    const hgt = params.highlights || { r: 0, g: 0, b: 0 };
    const shdColor = params.shadowsColor || { r: 1, g: 1, b: 1 };
    const hgtColor = params.highlightsColor || { r: 1, g: 1, b: 1 };

    gl.uniform3f(this.uniforms.shadows, shd.r || 0, shd.g || 0, shd.b || 0);
    gl.uniform3f(this.uniforms.midtones, mid.r || 0, mid.g || 0, mid.b || 0);
    gl.uniform3f(this.uniforms.highlights, hgt.r || 0, hgt.g || 0, hgt.b || 0);
    gl.uniform3f(this.uniforms.shadowsColor, shdColor.r || 1, shdColor.g || 1, shdColor.b || 1);
    gl.uniform3f(this.uniforms.highlightsColor, hgtColor.r || 1, hgtColor.g || 1, hgtColor.b || 1);

    gl.uniform1f(this.uniforms.hueRotate, (params.hueRotate || 0) * (Math.PI / 180));
    gl.uniform1f(this.uniforms.colorBoost, params.colorBoost ?? 1.0);

    const qual = params.qualifier;
    if (qual && qual.enabled) {
      gl.uniform1i(this.uniforms.useQualifier, 1);
      gl.uniform3f(this.uniforms.qualifierHue, qual.hueCenter ?? 0.08, qual.hueWidth ?? 0.1, qual.hueSoftness ?? 0.05);
      gl.uniform3f(this.uniforms.qualifierSat, qual.satMin ?? 0.1, qual.satMax ?? 0.9, qual.satSoftness ?? 0.05);
      gl.uniform3f(this.uniforms.qualifierLum, qual.lumMin ?? 0.1, qual.lumMax ?? 0.9, qual.lumSoftness ?? 0.05);
      gl.uniform1i(this.uniforms.qualifierInvert, qual.invert ? 1 : 0);
      gl.uniform1i(this.uniforms.showQualifierMatte, qual.showMatte ? 1 : 0);
    } else {
      gl.uniform1i(this.uniforms.useQualifier, 0);
      gl.uniform1i(this.uniforms.showQualifierMatte, 0);
    }

    const mask = params.mask;
    if (mask && mask.enabled) {
      gl.uniform1i(this.uniforms.useMask, 1);
      gl.uniform1i(this.uniforms.maskType, mask.type || 1);
      gl.uniform2f(this.uniforms.maskCenter, mask.x ?? 0.5, mask.y ?? 0.5);
      gl.uniform2f(this.uniforms.maskSize, mask.rx ?? 0.3, mask.ry ?? 0.25);
      gl.uniform1f(this.uniforms.maskRotation, mask.rotation ?? 0.0);
      gl.uniform1f(this.uniforms.maskFeather, mask.feather ?? 0.2);
      gl.uniform1i(this.uniforms.maskInvert, mask.invert ? 1 : 0);
    } else {
      gl.uniform1i(this.uniforms.useMask, 0);
    }

    gl.uniform1f(this.uniforms.filmGrain, params.filmGrain ?? 0.0);
    gl.uniform1f(this.uniforms.grainTime, this.grainTime);
    gl.uniform1f(this.uniforms.vignetteAmount, params.vignetteAmount ?? 0.0);
    gl.uniform1f(this.uniforms.vignetteFeather, params.vignetteFeather ?? 0.4);
    gl.uniform1i(this.uniforms.falseColor, this.falseColorEnabled ? 1 : 0);
    gl.uniform1i(this.uniforms.bypass, this.bypassAll ? 1 : 0);

    gl.bindVertexArray(this.quadVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  readPixel(u, v) {
    const gl = this.gl;
    const fit = this.currentViewRect;
    const x = Math.floor(fit.x + Math.max(0, Math.min(1, u)) * (fit.width - 1));
    const y = Math.floor(fit.y + Math.max(0, Math.min(1, v)) * (fit.height - 1));
    const glY = this.canvas.height - 1 - y;

    const pixel = new Uint8Array(4);
    gl.readPixels(x, glY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return {
      r: pixel[0] / 255,
      g: pixel[1] / 255,
      b: pixel[2] / 255,
      a: pixel[3] / 255,
      rawR: pixel[0],
      rawG: pixel[1],
      rawB: pixel[2]
    };
  }

  resize(width, height) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.viewportWidth = width;
    this.viewportHeight = height;
  }
}
