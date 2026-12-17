// Plain HUD data the game hands straight to the canvas interface, without going through the
// page's hidden HTML. New HUD readouts belong here, so the interface carries over to platforms
// with no DOM. The game writes it each frame (hud.mjs drawHud); ui-bindings.mjs reads it.
export const hudFeed = {
  score: null,
  weaponKeys: ['', ''],
  reloadKey: '',
  swapOnly: false,
  // The motion tracker (radar.mjs radarSnapshot), plus the camera's horizontal field of view.
  radar: null,
  // Set while a Grip Phage clings to the suit: { key } names the bash control (null on touch,
  // where the bash button itself pulses).
  grip: null,
  // Where to shoot a boss with weak points (the Mega Nano Bot's pylons, then its brain), on screen:
  // [{ x, y, text }].
  bossTargets: [],
  // Set for a moment after this suit's shot bounces off a shielded boss: { text }.
  shielded: null,
};

// Keep a snapshot of displayed values. Simulation player objects change in place,
// so retaining their references would miss score updates and team changes.
export function scoreSnapshot(previous, sim, online, language, translate) {
  const squad = online ? sim.players : null;
  const count = squad?.length ?? 0;
  if (previous?.language === language && previous.rows.length === count + 1) {
    let unchanged = true;
    for (let i = 0; i <= count; i++) {
      const player = i < count ? squad[i] : sim;
      const row = previous.rows[i];
      if (row.score !== Math.round(player.score ?? 0) || row.kills !== (player.kills ?? 0) ||
          (i < count && (row.name !== (player.name || 'Player') || row.self !== (player.id === sim.player.id)))) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return previous;
  }
  const rows = [];
  for (let i = 0; i <= count; i++) {
    const player = i < count ? squad[i] : sim;
    const name = i < count ? player.name || 'Player' : count ? 'Team' : 'Score';
    const score = Math.round(player.score ?? 0), kills = player.kills ?? 0;
    rows.push({ name, score, kills, points: score.toLocaleString(),
      killLabel: kills === 1 ? '1 kill' : kills + ' kills',
      self: i < count && player.id === sim.player.id, team: i === count && count > 0 });
  }
  const text = rows.map(row => {
    const label = translate(row.name.replace(/\s+/g, ' ').trim());
    return (label + ' ' + row.points + '  ·  ' + translate(row.killLabel)).toUpperCase();
  }).join('     ');
  return { language, rows, text };
}
