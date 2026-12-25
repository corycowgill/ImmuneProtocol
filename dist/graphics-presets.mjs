// Pixel ceilings apply before the user's fixed or dynamic resolution scale.
export const presets = {
  low:    { pixels: 950000, dpr: .87, detail: .35, particles: .3, shadow: 0, samples: 0, bloom: 0 },
  medium: { pixels: 1440000, dpr: 1, detail: .65, particles: .6, shadow: 512, samples: 0, bloom: 3 },
  high:   { pixels: 2073600, dpr: 1.45, detail: .9, particles: .85, shadow: 1024, samples: 2, bloom: 4 },
  ultra:  { pixels: 2300000, dpr: 1.45, detail: 1, particles: 1, shadow: 1024, samples: 4, bloom: 6 },
};
// Low on a phone or tablet. Its screen has two or three small pixels to the CSS pixel, and .87 of
// one, drawn without edge smoothing, came out as stair steps. So the ceiling is as high as a strong
// phone can use, edges are multisampled, and the frame rate decides how much of it is drawn.
export const phone = { ...presets.low, pixels: 900000, dpr: 1.6, samples: 4 };

// What the frame-rate governor (render-scale.mjs, which explains the fields) may do.
export const plans = {
  // A quality chosen by hand is kept: only the resolution moves.
  chosen: [{ floor: .6 }],
  // Automatic on a desktop: High; then Medium's pipeline (no multisampling, reflections or lens
  // blur); then also no close-up tissue, contact shading or small dressing. None of it needs a
  // shader that High has not already built, which Low (drawn straight to the screen) would.
  // The gains are cautious guesses: they only choose the size to begin a step at.
  automatic: [{ floor: .6, soft: .75 }, { floor: .6, soft: .68, gain: .92 }, { floor: .5, gain: .82 }],
  // `top`: the pixel ratio of a phone's full scale. Below `swift` a frame costs what it did at the
  // old .87; the multisampling goes when even that is too much, and the last floor is the old one.
  phone(top) {
    const old = Math.min(1, presets.low.dpr / top);
    return [{ floor: old * .83, swift: old * .85, cautious: true }, { floor: old * .6, gain: .7 }];
  },
};
export const PHONE_START = .78;

// 'auto' (or nothing saved): the game chooses, and may trade detail for speed.
export function qualityFor(value, constrained) {
  if (constrained) return value === 'high' ? 'high' : 'low';
  return Object.hasOwn(presets, value) ? value : 'high';
}
