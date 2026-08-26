/**
 * EasyColor - Curated Cinematic Looks & Free Sony S-Log3 Conversion LUTs
 */

export const PRESETS_LIBRARY = {
  'slog3-to-rec709': {
    name: 'Sony S-Log3 → Rec.709 (Native CST)',
    description: 'Mathematical color space transform from Sony S-Log3 / S-Gamut3.Cine to standard Rec.709 display color with calibrated tone mapping.',
    params: {
      inputColorSpace: 1, // Native S-Log3 / S-Gamut3.Cine GPU CST
      temperature: 0.0,
      tint: 0.0,
      exposure: 0.0,
      contrast: 1.0,
      pivot: 0.435,
      saturation: 1.0,
      vibrance: 0.0,
      lift: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      gamma: { r: 1.0, g: 1.0, b: 1.0, master: 0.0 },
      gain: { r: 1.0, g: 1.0, b: 1.0, master: 0.0 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.0, g: 1.0, b: 1.0 },
      highlightsColor: { r: 1.0, g: 1.0, b: 1.0 },
      filmGrain: 0.0,
      vignetteAmount: 0.0,
      vignetteFeather: 0.4
    }
  },

  'slog3-to-rec709-typea': {
    name: 'Sony S-Log3 → Rec.709 Type A (Alexa Style)',
    description: 'Filmic S-Log3 conversion with soft highlight shoulder roll-off and warm portrait skin tones.',
    params: {
      inputColorSpace: 1,
      temperature: 0.06,
      tint: -0.02,
      exposure: 0.08,
      contrast: 1.08,
      pivot: 0.42,
      saturation: 1.12,
      vibrance: 0.15,
      lift: { r: -0.01, g: 0.0, b: 0.02, master: -0.02 },
      gamma: { r: 1.02, g: 0.99, b: 0.96, master: 0.0 },
      gain: { r: 1.04, g: 1.01, b: 0.94, master: 0.02 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.95, g: 0.98, b: 1.08 },
      highlightsColor: { r: 1.08, g: 1.03, b: 0.92 },
      filmGrain: 0.1,
      vignetteAmount: 0.15,
      vignetteFeather: 0.4
    }
  },

  'slog3-to-venice-s709': {
    name: 'Sony S-Log3 → Venice s709 Cinema',
    description: 'Official Sony Venice cinema camera look with natural contrast and true-to-life colorimetry.',
    params: {
      inputColorSpace: 1,
      temperature: 0.02,
      tint: 0.0,
      exposure: 0.0,
      contrast: 1.12,
      pivot: 0.44,
      saturation: 1.05,
      vibrance: 0.1,
      lift: { r: 0.0, g: 0.0, b: 0.0, master: -0.02 },
      gamma: { r: 1.0, g: 1.0, b: 1.0, master: 0.0 },
      gain: { r: 1.02, g: 1.0, b: 0.98, master: 0.0 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.0, g: 1.0, b: 1.0 },
      highlightsColor: { r: 1.02, g: 1.0, b: 0.98 },
      filmGrain: 0.05,
      vignetteAmount: 0.1,
      vignetteFeather: 0.4
    }
  },

  'kodak-2383': {
    name: 'Kodak 2383 Film Print',
    description: 'Iconic Hollywood film print look. Deep rich blacks, warm golden highlights, and classic film roll-off.',
    params: {
      inputColorSpace: 0,
      temperature: 0.12,
      tint: -0.04,
      exposure: 0.1,
      contrast: 1.22,
      pivot: 0.38,
      saturation: 1.15,
      vibrance: 0.2,
      lift: { r: -0.02, g: -0.01, b: 0.03, master: -0.04 },
      gamma: { r: 1.05, g: 0.98, b: 0.92, master: 0.0 },
      gain: { r: 1.08, g: 1.02, b: 0.88, master: 0.05 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.9, g: 0.98, b: 1.15 },
      highlightsColor: { r: 1.12, g: 1.04, b: 0.86 },
      filmGrain: 0.25,
      vignetteAmount: 0.25,
      vignetteFeather: 0.4
    }
  },

  'teal-orange': {
    name: 'Teal & Orange Blockbuster',
    description: 'Dynamic complementary color split: cool cyan shadows with punchy warm skin tone highlights.',
    params: {
      inputColorSpace: 0,
      temperature: 0.08,
      tint: 0.02,
      exposure: 0.15,
      contrast: 1.28,
      pivot: 0.42,
      saturation: 1.25,
      vibrance: 0.3,
      lift: { r: -0.08, g: 0.02, b: 0.09, master: -0.05 },
      gamma: { r: 1.08, g: 0.95, b: 0.92, master: 0.0 },
      gain: { r: 1.18, g: 1.02, b: 0.78, master: 0.08 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.75, g: 1.05, b: 1.3 },
      highlightsColor: { r: 1.25, g: 1.05, b: 0.75 },
      filmGrain: 0.15,
      vignetteAmount: 0.35,
      vignetteFeather: 0.35
    }
  },

  'kodak-vision3': {
    name: 'Kodak Vision3 500T',
    description: 'Tungsten-balanced cinematic motion picture stock with soft highlight halation and rich skin tones.',
    params: {
      inputColorSpace: 0,
      temperature: -0.08,
      tint: 0.05,
      exposure: 0.05,
      contrast: 1.12,
      pivot: 0.45,
      saturation: 1.08,
      vibrance: 0.15,
      lift: { r: 0.01, g: -0.02, b: 0.04, master: -0.02 },
      gamma: { r: 1.02, g: 1.01, b: 0.98, master: 0.0 },
      gain: { r: 1.04, g: 1.02, b: 0.94, master: 0.02 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.95, g: 0.96, b: 1.08 },
      highlightsColor: { r: 1.06, g: 1.03, b: 0.92 },
      filmGrain: 0.35,
      vignetteAmount: 0.18,
      vignetteFeather: 0.45
    }
  },

  'nordic-mood': {
    name: 'Moody Nordic Scandi',
    description: 'Cold desaturated aesthetic with muted greens, deep slate shadows, and soft ambient mood.',
    params: {
      inputColorSpace: 0,
      temperature: -0.22,
      tint: -0.06,
      exposure: -0.15,
      contrast: 1.18,
      pivot: 0.40,
      saturation: 0.82,
      vibrance: -0.1,
      lift: { r: -0.04, g: -0.01, b: 0.06, master: 0.02 },
      gamma: { r: 0.94, g: 0.98, b: 1.04, master: 0.0 },
      gain: { r: 0.92, g: 0.96, b: 1.05, master: -0.04 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.85, g: 0.95, b: 1.18 },
      highlightsColor: { r: 0.92, g: 0.96, b: 1.06 },
      filmGrain: 0.20,
      vignetteAmount: 0.4,
      vignetteFeather: 0.3
    }
  },

  'cyberpunk-neon': {
    name: 'Cyberpunk Neon Glow',
    description: 'Stylized futuristic night grade with vibrant magenta and electric cyan color separation.',
    params: {
      inputColorSpace: 0,
      temperature: -0.15,
      tint: 0.28,
      exposure: 0.2,
      contrast: 1.35,
      pivot: 0.35,
      saturation: 1.45,
      vibrance: 0.4,
      lift: { r: 0.05, g: -0.08, b: 0.12, master: -0.08 },
      gamma: { r: 1.15, g: 0.88, b: 1.25, master: 0.0 },
      gain: { r: 1.25, g: 0.95, b: 1.35, master: 0.1 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.8, g: 0.6, b: 1.4 },
      highlightsColor: { r: 1.3, g: 0.8, b: 1.4 },
      filmGrain: 0.12,
      vignetteAmount: 0.45,
      vignetteFeather: 0.35
    }
  },

  'vintage-70s': {
    name: 'Vintage 70s Kodachrome',
    description: 'Warm golden nostalgic tones with lifted matte shadows and golden amber highlights.',
    params: {
      inputColorSpace: 0,
      temperature: 0.32,
      tint: 0.08,
      exposure: 0.08,
      contrast: 1.05,
      pivot: 0.46,
      saturation: 1.12,
      vibrance: 0.1,
      lift: { r: 0.06, g: 0.04, b: -0.04, master: 0.06 },
      gamma: { r: 1.08, g: 1.02, b: 0.92, master: 0.0 },
      gain: { r: 1.15, g: 1.05, b: 0.82, master: -0.02 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.15, g: 1.05, b: 0.85 },
      highlightsColor: { r: 1.2, g: 1.1, b: 0.8 },
      filmGrain: 0.42,
      vignetteAmount: 0.38,
      vignetteFeather: 0.4
    }
  },

  'bleach-bypass': {
    name: 'Bleach Bypass',
    description: 'Silver retention process: intense high contrast, harsh metallic textures, and desaturated color.',
    params: {
      inputColorSpace: 0,
      temperature: -0.05,
      tint: -0.02,
      exposure: 0.0,
      contrast: 1.48,
      pivot: 0.48,
      saturation: 0.45,
      vibrance: -0.2,
      lift: { r: -0.06, g: -0.06, b: -0.06, master: -0.06 },
      gamma: { r: 0.95, g: 0.95, b: 0.95, master: 0.0 },
      gain: { r: 1.15, g: 1.15, b: 1.15, master: 0.12 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.95, g: 0.95, b: 1.0 },
      highlightsColor: { r: 1.05, g: 1.05, b: 1.0 },
      filmGrain: 0.38,
      vignetteAmount: 0.3,
      vignetteFeather: 0.4
    }
  },

  'bw-silver': {
    name: 'B&W Silver Halide Noir',
    description: 'Pure monochrome fine silver print with deep blacks and luminous midtone gradation.',
    params: {
      inputColorSpace: 0,
      temperature: 0.0,
      tint: 0.0,
      exposure: 0.05,
      contrast: 1.35,
      pivot: 0.42,
      saturation: 0.0,
      vibrance: 0.0,
      lift: { r: -0.04, g: -0.04, b: -0.04, master: -0.04 },
      gamma: { r: 1.0, g: 1.0, b: 1.0, master: 0.0 },
      gain: { r: 1.1, g: 1.1, b: 1.1, master: 0.08 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.0, g: 1.0, b: 1.0 },
      highlightsColor: { r: 1.0, g: 1.0, b: 1.0 },
      filmGrain: 0.45,
      vignetteAmount: 0.4,
      vignetteFeather: 0.35
    }
  }
};
