// Pixel ceilings apply before the user's fixed or dynamic resolution scale.
export const presets = {
  low:    { pixels: 950000, dpr: .87, detail: .35, particles: .3, shadow: 0, samples: 0, bloom: 0 },
  medium: { pixels: 1440000, dpr: 1, detail: .65, particles: .6, shadow: 512, samples: 0, bloom: 3 },
  high:   { pixels: 2073600, dpr: 1.45, detail: .9, particles: .85, shadow: 1024, samples: 2, bloom: 4 },
  ultra:  { pixels: 2300000, dpr: 1.45, detail: 1, particles: 1, shadow: 1024, samples: 4, bloom: 6 },
};

export function qualityFor(value, constrained) {
  if (constrained) return value === 'high' ? 'high' : 'low';
  return Object.hasOwn(presets, value) ? value : 'high';
}
