/**
 * EasyColor - Curated Cinematic Looks, Famous Film Stocks & Sony S-Log3 LUTs
 */

export const PRESETS_LIBRARY = {
  'slog3-to-rec709': {
    name: 'Sony S-Log3 → Rec.709 (Native CST)',
    description: 'Mathematical color space transform from Sony S-Log3 / S-Gamut3.Cine to standard Rec.709 display color with calibrated tone mapping.',
    params: {
      inputColorSpace: 1,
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
      halationAmount: 0.0,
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
      halationAmount: 0.15,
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
      halationAmount: 0.08,
      vignetteAmount: 0.1,
      vignetteFeather: 0.4
    }
  },

  'fuji-eterna': {
    name: 'Fujifilm Eterna 500T',
    description: 'Legendary Fuji motion picture stock. Muted contrast, rich greenish-cyan shadow roll-off, and gentle pastel highlights.',
    params: {
      inputColorSpace: 0,
      temperature: -0.04,
      tint: 0.03,
      exposure: 0.05,
      contrast: 0.92,
      pivot: 0.45,
      saturation: 0.88,
      vibrance: -0.08,
      lift: { r: -0.02, g: 0.02, b: 0.03, master: 0.02 },
      gamma: { r: 0.97, g: 1.01, b: 1.02, master: 0.0 },
      gain: { r: 1.02, g: 0.98, b: 0.95, master: -0.02 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.90, g: 1.04, b: 1.08 },
      highlightsColor: { r: 1.04, g: 0.98, b: 0.92 },
      filmGrain: 0.22,
      halationAmount: 0.20,
      vignetteAmount: 0.18,
      vignetteFeather: 0.45
    }
  },

  'kodachrome-64': {
    name: 'Kodak Kodachrome 64',
    description: 'The National Geographic signature look. Incredibly vibrant reds, deep warm yellows, dense blacks, and distinct analog saturation.',
    params: {
      inputColorSpace: 0,
      temperature: 0.16,
      tint: -0.06,
      exposure: 0.12,
      contrast: 1.28,
      pivot: 0.36,
      saturation: 1.35,
      vibrance: 0.25,
      lift: { r: 0.02, g: -0.01, b: -0.03, master: -0.06 },
      gamma: { r: 1.08, g: 0.98, b: 0.90, master: 0.0 },
      gain: { r: 1.15, g: 1.06, b: 0.85, master: 0.08 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.05, g: 0.95, b: 0.90 },
      highlightsColor: { r: 1.18, g: 1.08, b: 0.82 },
      filmGrain: 0.18,
      halationAmount: 0.35,
      vignetteAmount: 0.32,
      vignetteFeather: 0.35
    }
  },

  'cinestill-800t': {
    name: 'CineStill 800T (Night Tungsten & Red Halation)',
    description: 'Remjet-free Kodak Vision3 500T with pronounced glowing red halation blooms around lights and neon glow.',
    params: {
      inputColorSpace: 0,
      temperature: -0.15,
      tint: -0.05,
      exposure: 0.15,
      contrast: 1.18,
      pivot: 0.40,
      saturation: 1.20,
      vibrance: 0.20,
      lift: { r: 0.04, g: 0.01, b: 0.06, master: -0.03 },
      gamma: { r: 1.04, g: 0.97, b: 1.05, master: 0.0 },
      gain: { r: 1.12, g: 0.96, b: 0.90, master: 0.05 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.88, g: 0.96, b: 1.18 },
      highlightsColor: { r: 1.25, g: 0.92, b: 0.85 },
      filmGrain: 0.32,
      halationAmount: 0.65, // High signature CineStill halation!
      vignetteAmount: 0.28,
      vignetteFeather: 0.4
    }
  },

  'kodak-portra-400': {
    name: 'Kodak Portra 400',
    description: 'The gold standard portrait stock. Soft natural skin tones, smooth organic highlight rolloff, and balanced warmth.',
    params: {
      inputColorSpace: 0,
      temperature: 0.08,
      tint: -0.03,
      exposure: 0.06,
      contrast: 1.06,
      pivot: 0.44,
      saturation: 1.08,
      vibrance: 0.12,
      lift: { r: 0.01, g: 0.0, b: -0.01, master: -0.01 },
      gamma: { r: 1.03, g: 0.99, b: 0.96, master: 0.0 },
      gain: { r: 1.06, g: 1.02, b: 0.95, master: 0.02 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.02, g: 0.98, b: 0.96 },
      highlightsColor: { r: 1.08, g: 1.02, b: 0.92 },
      filmGrain: 0.16,
      halationAmount: 0.22,
      vignetteAmount: 0.16,
      vignetteFeather: 0.4
    }
  },

  'kodak-vision3': {
    name: 'Kodak Vision3 500T',
    description: 'Modern Hollywood feature film staple. High latitude, rich shadow detail, and subtle warm tungsten glow.',
    params: {
      inputColorSpace: 0,
      temperature: -0.08,
      tint: -0.02,
      exposure: 0.05,
      contrast: 1.14,
      pivot: 0.42,
      saturation: 1.10,
      vibrance: 0.15,
      lift: { r: -0.01, g: 0.0, b: 0.02, master: -0.03 },
      gamma: { r: 1.01, g: 0.99, b: 0.98, master: 0.0 },
      gain: { r: 1.05, g: 1.01, b: 0.92, master: 0.03 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.94, g: 0.98, b: 1.10 },
      highlightsColor: { r: 1.10, g: 1.02, b: 0.88 },
      filmGrain: 0.24,
      halationAmount: 0.28,
      vignetteAmount: 0.20,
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
      halationAmount: 0.30,
      vignetteAmount: 0.25,
      vignetteFeather: 0.4
    }
  },

  'teal-orange': {
    name: 'Teal & Orange Blockbuster',
    description: 'Hollywood action blockbuster aesthetic. High complementary color separation between skin tones and cool backgrounds.',
    params: {
      inputColorSpace: 0,
      temperature: 0.18,
      tint: -0.08,
      exposure: 0.05,
      contrast: 1.24,
      pivot: 0.40,
      saturation: 1.22,
      vibrance: 0.3,
      lift: { r: -0.06, g: 0.02, b: 0.08, master: -0.04 },
      gamma: { r: 1.06, g: 0.96, b: 0.90, master: 0.0 },
      gain: { r: 1.14, g: 1.02, b: 0.80, master: 0.04 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.75, g: 1.05, b: 1.30 },
      highlightsColor: { r: 1.25, g: 1.05, b: 0.75 },
      filmGrain: 0.15,
      halationAmount: 0.25,
      vignetteAmount: 0.22,
      vignetteFeather: 0.4
    }
  },

  'ilford-hp5': {
    name: 'Ilford HP5 Plus 400 (B&W)',
    description: 'Iconic British monochrome film stock with punchy micro-contrast, deep blacks, and rich analog grain.',
    params: {
      inputColorSpace: 0,
      temperature: 0.0,
      tint: 0.0,
      exposure: 0.1,
      contrast: 1.32,
      pivot: 0.42,
      saturation: 0.0, // Pure Black & White
      vibrance: 0.0,
      lift: { r: 0.0, g: 0.0, b: 0.0, master: -0.06 },
      gamma: { r: 1.0, g: 1.0, b: 1.0, master: 0.02 },
      gain: { r: 1.0, g: 1.0, b: 1.0, master: 0.06 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.0, g: 1.0, b: 1.0 },
      highlightsColor: { r: 1.0, g: 1.0, b: 1.0 },
      filmGrain: 0.45,
      halationAmount: 0.18,
      vignetteAmount: 0.20,
      vignetteFeather: 0.4
    }
  },

  'agfa-vista': {
    name: 'Agfa Vista 200',
    description: 'Vintage warm European consumer film stock with distinct poppy cherry reds and cyan skies.',
    params: {
      inputColorSpace: 0,
      temperature: 0.14,
      tint: -0.04,
      exposure: 0.08,
      contrast: 1.18,
      pivot: 0.40,
      saturation: 1.25,
      vibrance: 0.20,
      lift: { r: 0.03, g: 0.0, b: -0.02, master: -0.03 },
      gamma: { r: 1.05, g: 0.98, b: 0.94, master: 0.0 },
      gain: { r: 1.12, g: 1.04, b: 0.88, master: 0.03 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 1.08, g: 0.94, b: 0.90 },
      highlightsColor: { r: 1.15, g: 1.06, b: 0.85 },
      filmGrain: 0.22,
      halationAmount: 0.32,
      vignetteAmount: 0.24,
      vignetteFeather: 0.4
    }
  },

  'technicolor-3strip': {
    name: 'Technicolor 3-Strip (1930s-1950s)',
    description: 'Golden age Hollywood 3-dye imbibition process with hyper-saturated primaries and glamorous warmth.',
    params: {
      inputColorSpace: 0,
      temperature: 0.12,
      tint: -0.02,
      exposure: 0.10,
      contrast: 1.26,
      pivot: 0.38,
      saturation: 1.45,
      vibrance: 0.35,
      lift: { r: 0.0, g: -0.02, b: 0.02, master: -0.04 },
      gamma: { r: 1.10, g: 1.02, b: 0.92, master: 0.0 },
      gain: { r: 1.18, g: 1.08, b: 0.82, master: 0.05 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.95, g: 0.90, b: 1.10 },
      highlightsColor: { r: 1.20, g: 1.10, b: 0.80 },
      filmGrain: 0.12,
      halationAmount: 0.40,
      vignetteAmount: 0.28,
      vignetteFeather: 0.4
    }
  },

  'nordic-mood': {
    name: 'Moody Nordic Scandi',
    description: 'Cool, muted Nordic drama palette with deep cyan-tinted shadows and clean pale highlights.',
    params: {
      inputColorSpace: 0,
      temperature: -0.18,
      tint: 0.04,
      exposure: -0.05,
      contrast: 1.12,
      pivot: 0.45,
      saturation: 0.82,
      vibrance: -0.1,
      lift: { r: -0.04, g: 0.01, b: 0.05, master: 0.01 },
      gamma: { r: 0.95, g: 1.0, b: 1.05, master: 0.0 },
      gain: { r: 0.98, g: 1.02, b: 1.08, master: -0.02 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.8, g: 1.05, b: 1.2 },
      highlightsColor: { r: 0.95, g: 1.02, b: 1.08 },
      filmGrain: 0.3,
      halationAmount: 0.12,
      vignetteAmount: 0.2,
      vignetteFeather: 0.4
    }
  },

  'cyberpunk-neon': {
    name: 'Cyberpunk Neon Glow',
    description: 'High-contrast futuristic night palette with vivid electric magenta highlights and deep blue-violet shadows.',
    params: {
      inputColorSpace: 0,
      temperature: -0.10,
      tint: 0.15,
      exposure: 0.1,
      contrast: 1.30,
      pivot: 0.35,
      saturation: 1.35,
      vibrance: 0.4,
      lift: { r: 0.02, g: -0.04, b: 0.08, master: -0.05 },
      gamma: { r: 1.08, g: 0.90, b: 1.12, master: 0.0 },
      gain: { r: 1.15, g: 0.85, b: 1.20, master: 0.06 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.85, g: 0.80, b: 1.35 },
      highlightsColor: { r: 1.30, g: 0.80, b: 1.25 },
      filmGrain: 0.2,
      halationAmount: 0.50,
      vignetteAmount: 0.35,
      vignetteFeather: 0.4
    }
  },

  'bleach-bypass': {
    name: 'Bleach Bypass (Silver Retention)',
    description: 'Gritty action film process retaining silver emulsion. High contrast, reduced saturation, and hard specular edge definition.',
    params: {
      inputColorSpace: 0,
      temperature: -0.05,
      tint: 0.0,
      exposure: 0.05,
      contrast: 1.38,
      pivot: 0.40,
      saturation: 0.55,
      vibrance: -0.25,
      lift: { r: -0.03, g: -0.02, b: -0.01, master: -0.05 },
      gamma: { r: 1.0, g: 1.0, b: 1.0, master: 0.0 },
      gain: { r: 1.08, g: 1.08, b: 1.08, master: 0.08 },
      offset: { r: 0.0, g: 0.0, b: 0.0, master: 0.0 },
      shadowsColor: { r: 0.95, g: 0.95, b: 1.0 },
      highlightsColor: { r: 1.05, g: 1.05, b: 1.0 },
      filmGrain: 0.35,
      halationAmount: 0.15,
      vignetteAmount: 0.3,
      vignetteFeather: 0.4
    }
  }
};
