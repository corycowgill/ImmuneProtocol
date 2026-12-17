// Times in milliseconds. Never turn a missing sample into a zero-duration frame.
export function percentile(samples, fraction) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return +sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2);
}

export function frameStats(gaps, passesByFrame, validTimers) {
  const timed = validTimers && passesByFrame.length && passesByFrame.every(row => Object.keys(row).length);
  const names = timed ? new Set(passesByFrame.flatMap(Object.keys)) : [];
  const passes = {};
  for (const name of names) passes[name] = percentile(passesByFrame.map(row => row[name] ?? 0), .5);
  const totals = timed ? passesByFrame.map(row => Object.values(row).reduce((a, b) => a + b, 0)) : [];
  const elapsed = gaps.reduce((a, b) => a + b, 0);
  return {
    gpu: percentile(totals, .5), gpu95: percentile(totals, .95), passes,
    gap: percentile(gaps, .5), gap95: percentile(gaps, .95), gap99: percentile(gaps, .99),
    fps: elapsed > 0 ? +(1000 * gaps.length / elapsed).toFixed(1) : null,
    hitches: gaps.filter(ms => ms > 50).length,
  };
}
