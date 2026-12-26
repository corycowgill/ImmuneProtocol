// Reactions to what happened in the field each step: sounds (panned toward their source),
// centre-screen announcements, hit and damage feedback, and progress that is saved, such as
// finishing training. The simulation only reports events; this decides what the player sees
// and hears.
import { callsign } from './i18n.mjs';
import { session } from './session.mjs';
import { isTouch, pad } from './dom.mjs';
import { tutorialKey, writeSetting } from './settings-store.mjs';
import { branches, nodeHitUntil } from './hud.mjs';
import { hudFeed, keycap, noteHit, noteKill } from './hud-feed.mjs';
import { actionKey, padActionKey } from './keybinds.mjs';
import { achievements } from './achievement-system.mjs';
import { LEVEL_BOSSES } from './level-bosses.mjs';
import { heardFrom } from './audio.mjs';
import { lastKill } from './time-warp.mjs';

// The centre announcement. `tone` sets its colour and weight: '' for news, 'good' for something won,
// 'danger' for something that needs an answer now.
export function announce(title, detail = '', duration = 2.45, tone = '') {
  hudFeed.banner = { title, detail, tone, duration };
  session.announcementTimer = duration;
}
// The finale's news comes a step apart, so each piece waits until the one before it has been read.
// `sound` plays when it shows.
function announceNext(title, detail, duration, tone, sound) {
  hudFeed.bannersNext.push({ title, detail, tone, duration, sound });
  if (!hudFeed.banner) nextAnnouncement();
}
// The announcement on screen has run its time.
export function nextAnnouncement() {
  const next = hudFeed.bannersNext.shift();
  if (!next) return clearAnnouncement();
  announce(next.title, next.detail, next.duration, next.tone);
  if (next.sound) session.audio.play(next.sound);
}
// A boss's fall is read before the countdown takes over the centre of the screen: for this long in all,
// half the countdown. hud.mjs drawWaveOutro waits for it.
const FALL_SECONDS = 2;
function startCountdown() {
  const { banner } = hudFeed, read = banner ? banner.duration - session.announcementTimer : 0;
  if (!banner?.fall || read >= FALL_SECONDS) return clearAnnouncement();
  hudFeed.bannersNext.length = 0;
  Object.assign(banner, { detail: banner.fall, duration: FALL_SECONDS });
  session.announcementTimer = FALL_SECONDS - read;
}
export function clearAnnouncement() {
  hudFeed.banner = null;
  hudFeed.bannersNext.length = 0;
  session.announcementTimer = 0;
}

// The last step whose events reached the achievement tracker, so a step re-applied after a
// dialog (extraction) is not counted twice.
let observedStep = null;

// Seconds.
const HIT_MARK = .19;
// Over in a moment: nothing to tell once that moment has passed. Every other event changes what the
// player has to know (a wave, a boss, a suit, a gash, an objective) and is told however late it comes.
const MOMENTARY = new Set(['shot', 'hit', 'kill', 'damage', 'enemyAttack', 'explosion', 'stun', 'throw', 'melee', 'dash', 'jump', 'land', 'mantle',
  'slide', 'crouch', 'step', 'dodge', 'reload', 'swap', 'dry', 'repair', 'repairStart', 'repairStop', 'guard', 'grip', 'ping', 'surge', 'turret', 'drone', 'boost']);
const lasting = event => event.type === 'kill' ? event.enemyType === 'colony' : !MOMENTARY.has(event.type) && event.stage !== 'ability';
const SILENT = { play() {} };
const OWN_KILLS = new Set(['player', 'melee', 'grenade', 'stun', 'boost']);
// What marks the crosshair: a rocket's splash, a grenade and a bash land as surely as a bullet.
const OWN_HITS = new Set(['player', 'melee', 'grenade']);

export function applyEvents() {
  const { events, missed } = session.sim;
  // What happened while a co-op client drew nothing (coop-client.mjs takeEvents). All of it still counts
  // for achievements, each step at its own time; of the rest only what lasts is told, without a sound.
  if (missed) {
    session.sim.missed = null;
    for (const step of missed) {
      observe(step.events, step.clock);
      tell(step.events.filter(lasting), SILENT);
    }
    // Of the news that queued up meanwhile only the last still holds, so it shows at once.
    const { bannersNext } = hudFeed;
    if (bannersNext.length) { bannersNext.splice(0, bannersNext.length - 1); nextAnnouncement(); }
  }
  if (events.length && events[0] !== observedStep) {
    observedStep = events[0];
    observe(events, session.sim.clock);
  }
  tell(events, session.audio);
}

function observe(events, clock) {
  const localId = session.sim.player?.id;
  achievements.observe(events, {
    isLocal: event => !session.onlineRun || event.playerId == null || event.playerId === localId,
    weapon: session.sim.weaponLoadout?.weapon ?? session.sim.weapon?.weapon,
    clock,
  });
}

// One step's events, with `audio` to play their sounds.
function tell(events, audio) {
  const last = !session.onlineRun && !session.reduceMotion ? lastKill(events, session.sim) : null;
  for (const event of events) {
    const teammate = session.onlineRun && event.playerId && event.playerId !== session.sim.player.id;
    // Counted before it sounds, so what plays with a kill can tell how far the run has come. Turrets and
    // drones have their own tally.
    const ownKill = event.type === 'kill' && !teammate && OWN_KILLS.has(event.source);
    if (ownKill) noteKill(hudFeed.run, event.points);
    if (audio !== SILENT) session.haptics?.event(event, { player: session.sim.player, teammate: !!teammate });
    if (teammate) {
      if (event.type === 'shot') {
        const actor = session.sim.players.find(player => player.id === event.playerId);
        if (actor) audio.play({ type: 'shot', teammate: true, ...heardFrom(actor, session.sim.player), weapon: event.weapon, pellet: event.pellet, blast: event.blast });
        continue;
      }
      if ((event.type === 'kill' || event.type === 'boost') && Number.isFinite(event.x)) {
        // A teammate's kill skips the confirmation tick but the pathogen still dies audibly; their boosts sound from where they are.
        audio.play({ ...event, teammate: true, ...heardFrom(event, session.sim.player) });
        continue;
      }
      if (['dry', 'reload', 'hit', 'kill', 'repairStart', 'repairStop', 'swap'].includes(event.type) ||
        (event.type === 'damage' && event.target === 'player')) continue;
    }
    if (event.type === 'checkpoint' && event.stage === 'restored' && session.onlineRun) {
      announce(event.airway ? 'THE AIRWAY' : 'WAVE ' + pad(event.wave), 'SQUAD RESUMED FROM CHECKPOINT', 3.2);
    }
    if (event.type === 'outro') startCountdown();
    if (event.type === 'suit' && event.stage === 'revive') {
      const revived = session.sim.players?.find(player => player.id === event.targetId);
      if (event.targetId === session.sim.player.id) announce('SUIT REVIVED', 'BACK IN THE FIGHT', 2.5, 'good');
      else if (!teammate) announce('TEAMMATE REVIVED', (callsign(revived?.name) || 'Teammate').toUpperCase() + ' IS BACK UP', 2.2, 'good');
    }
    // A ping clicks for the whole squad; the marker itself is drawn from the snapshot (hud.mjs).
    if (event.type === 'ping') audio.play({ type: 'ping', own: !teammate });
    if (event.type === 'suit' && teammate) {
      const name = (callsign(event.name) || 'Teammate').toUpperCase();
      if (event.stage === 'disconnected') announce('TEAMMATE DISCONNECTED', name + ' IS RECONNECTING', 2.6);
      if (event.stage === 'rejoined') announce('TEAMMATE REJOINED', name + ' IS BACK IN THE FIGHT', 2.4);
      if (event.stage === 'joined') announce('TEAMMATE JOINED', name + ' DROPPED IN', 2.4);
      if (event.stage === 'help') {
        const distance = Math.round(Math.hypot(event.x - session.sim.player.x, event.z - session.sim.player.z));
        announce(name + ' NEEDS A REVIVE', distance + ' M AWAY · CHECK YOUR TRACKER', 2.8, 'danger');
        audio.play({ type: 'outroTick' });
      }
      if (event.stage === 'left') announce('TEAMMATE LEFT', name + ' LEFT THE MATCH', 2.6);
    }
    if (event.type === 'suit' && !teammate) {
      if (event.stage === 'down') announce('SUIT DOWN', 'A TEAMMATE CAN REVIVE YOU WITH THE SEALER', 3.2, 'danger');
      if (event.stage === 'help') announce('HELP CALLED', 'YOUR SQUAD CAN SEE YOU ON THEIR TRACKER', 2);
      if (event.stage === 'respawn') announce('SUIT RESTORED', 'READY FOR THE NEXT WAVE', 2.5, 'good');
    }
    if (event.type === 'tutorial' && event.stage === 'complete') {
      session.trainingComplete = true;
      writeSetting(tutorialKey, true);
      const goal = session.sim.drone ? 'TO STATION YOUR MEDIC DRONE' : 'TO DEPLOY YOUR TURRET';
      announce(session.sim.nodes.length > 2 ? 'DEFEND ALL THREE TISSUE NODES' : 'DEFEND BOTH TISSUE NODES', session.usingGamepad ? 'PRESS ' + keycap(padActionKey('turret').toUpperCase()) + ' ' + goal
        : isTouch ? (session.sim.drone ? 'TAP STATION TO HOLD YOUR DRONE' : 'TAP TURRET TO DEPLOY') : 'PRESS ' + keycap(actionKey('turret').toUpperCase()) + ' ' + goal, 3.8);
      audio.play({ type: 'wave', stage: 'start' });
    }
    if (['branch', 'valve', 'enemyAttack', 'damage', 'hit', 'kill', 'turret', 'drone', 'organ', 'guard', 'boss', 'levelBoss', 'airway', 'gastric', 'explosion', 'stun', 'throw', 'melee', 'dash', 'jump', 'land', 'mantle', 'slide', 'crouch', 'dodge'].includes(event.type) && Number.isFinite(event.x)) {
      const heard = { ...event, ...heardFrom(event, session.sim.player), teammate: !!teammate };
      if (event.type === 'kill') Object.assign(heard, { run: ownKill ? hudFeed.run.count : 0, slow: event === last });
      audio.play(heard);
    } else if (event.type !== 'mission' && event.type !== 'ping' && !event.echo) audio.play(event);
    if (event.type === 'boss') {
      if (event.stage === 'defeated') {
        announce('MEGA VIRUS DOWN', session.sim.enemies.length ? 'CLEAR SURVIVING PATHOGENS' : '', 2.5, 'good');
      }
    }
    if (event.type === 'airway') {
      if (event.stage === 'start') announce('AIRWAY OBSTRUCTION', 'MOVE TO EACH BRONCHUS AND HOLD REPAIR', 3, 'danger');
      if (event.stage === 'opened') announce(event.name.toUpperCase() + ' OPEN', 'WATCH THE TISSUE INTEGRITY', 1.8, 'good');
      if (event.stage === 'blocked') announce(event.name.toUpperCase() + ' BLOCKED', 'REOPEN IT TO RESTART THE BREATH', 2.6, 'danger');
      if (event.stage === 'hold') announce('BOTH BRONCHI OPEN', 'HOLD THROUGH ONE FULL BREATH', 2.8, 'good');
      if (event.stage === 'secured') announce('AIRFLOW RESTORED', session.sim.enemies.length ? 'CLEAR SURVIVING PATHOGENS' : '', 2.4, 'good');
    }
    if (event.type === 'gastric') {
      if (event.stage === 'start') announce('CLOSE THE INTAKE', 'HOLD REPAIR AT THE WEST BANK', 2.8);
      if (event.stage === 'intake-closed') announce('INTAKE CLOSED', 'ACID REROUTED · HEAD TO THE DRAIN', 2.7, 'good');
      if (event.stage === 'draining') announce('DRAIN OPEN', 'WATCH THE LOWER PASSAGE', 2.5, 'good');
    }
    if (event.type === 'levelBoss') {
      // The finale's second act: the Mega Virus is down, and something worse is on its way.
      if (event.stage === 'incoming') {
        announceNext('WARNING · ' + event.name.toUpperCase() + ' INBOUND', 'THE BRAIN WAS ONLY ITS PROCESSOR', 3.6, 'danger', { type: 'boss', stage: 'warning', x: event.x, z: event.z });
      }
      // The Mega Nano Bot has its own sound set (audio.mjs NANOBOT_CUES); the generic boss cues stay out of its way.
      const ownSounds = event.boss === 'nanobot';
      if (event.stage === 'ability' && event.ability === 'shield-down') {
        announce('SHIELD DOWN', 'SHOOT THE BRAIN IN THE DOME', 2.4, 'good');
      }
      if (event.stage === 'ability' && event.ability === 'emp') announce('EMP', 'TURRETS AND DRONES OFFLINE', 2, 'danger');
      if (event.stage === 'arrive') {
        if (!ownSounds) audio.play({ type: 'boss', stage: 'warning', x: event.x, z: event.z });
        (event.boss === 'nanobot' ? announceNext : announce)(event.name.toUpperCase(), event.hint, 4.2, 'danger');
      }
      // The tissue bursts, and then it roars (boss-fx.mjs).
      if (event.stage === 'breach') audio.play({ type: 'explosion', x: event.x, y: event.y, z: event.z, radius: 6, distance: Math.hypot(event.x - session.sim.player.x, event.z - session.sim.player.z) * .4 });
      if (event.stage === 'roar') audio.play({ type: 'boss', stage: 'phase', x: event.x, z: event.z });
      if (event.stage === 'defeated') {
        if (!ownSounds) audio.play({ type: 'boss', stage: 'defeated', x: event.x, z: event.z });
        hudFeed.bannersNext.length = 0;
        const score = event.boss === 'nanobot' ? '+5,000 SCORE' : '+2,500 SCORE';
        announce(event.name.toUpperCase() + ' DOWN', session.sim.enemies.length ? 'CLEAR WHAT IS LEFT' : score, 3, 'good');
        hudFeed.banner.fall = score;
      }
      if (!ownSounds && event.stage === 'ability' && ['charge', 'slam', 'pull', 'pulse-warning', 'burrow', 'volley'].includes(event.ability)) {
        audio.play({ type: 'boss', stage: 'warning', x: event.x, z: event.z });
      }
    }
    if (event.type === 'encounter') {
      if (event.stage === 'warning') {
        audio.play({ type: 'wave', stage: 'start' });
      }
      if (event.stage === 'turn') audio.play({ type: 'wave', stage: 'start' });
    }
    if (event.type === 'nest') {
      if (event.stage === 'spawn') {
        audio.play({ type: 'wave', stage: 'start' });
        announce('BROOD NEST DETECTED', 'CROSS THE ARENA AND DESTROY IT BEFORE IT HATCHES MORE', 3.4, 'danger');
      }
      if (event.stage === 'destroyed') announce('BROOD NEST DESTROYED', '+600 SCORE', 2, 'good');
    }
    if (event.type === 'cache') {
      // The caches that drop as the finale begins leave the Mega Virus's end on screen.
      if (event.stage === 'spawn' && session.sim.boss?.state !== 'defeated') announce('ANTIBODY CACHE INBOUND', 'REACH IT FOR SUIT REPAIR AND A FULL MAGAZINE', 3);
      if (event.stage === 'collect') {
        audio.play({ type: 'repair', complete: true });
        const collector = session.onlineRun ? session.sim.players?.find(player => player.id === event.playerId) : null;
        announce('ANTIBODY CACHE SECURED', collector && collector.id !== session.sim.player.id ? 'COLLECTED BY ' + (callsign(collector.name) || 'Teammate').toUpperCase() : 'SUIT PATCHED · MAGAZINE FULL · +1 GRENADE · +250', 2.2, 'good');
      }
    }
    // A special the suit holds went off: its mark in the HUD lights up.
    if (event.type === 'boost' && event.stage === 'trigger' && !teammate) hudFeed.boostPulses.set(event.id, session.sim.clock);
    // Only your own turret's and drone's orders are announced.
    if (event.type === 'turret' && !teammate) {
      if (event.stage === 'deployed') announce('AUTO-TURRET ONLINE', 'COVERING THIS POSITION', 1.8);
      if (event.stage === 'redeployed' || event.stage === 'moved') announce('AUTO-TURRET REPOSITIONED', 'COVERING THE NEW POSITION', 1.5);
      if (event.stage === 'invalid') announce('PLACEMENT BLOCKED', 'FACE CLEAR GROUND AND TRY AGAIN', 1.8);
    }
    if (event.type === 'drone' && (event.playerId == null || event.playerId === session.sim.player?.id)) {
      if (event.stage === 'stationed') announce('MEDIC DRONE STATIONED', 'MENDING AROUND THIS SPOT', 1.6);
      if (event.stage === 'following') announce('MEDIC DRONE RECALLED', 'FOLLOWING YOUR SUIT', 1.4);
    }
    if (event.type === 'surge' && event.stage === 'arrival') {
      announce(event.threat.toUpperCase(), 'INBOUND TO ' + event.nodeName.toUpperCase(), 1.65, 'danger');
    }
    if (event.type === 'guard' && event.stage === 'block' && event.source !== 'turret' && session.sim.clock >= session.guardHintUntil) {
      announce('FRONTAL SHELL', 'FLANK THE SHELLBACK TO HIT ITS EXPOSED TISSUE', 1.8);
      session.guardHintUntil = session.sim.clock + 4;
    }
    if (event.type === 'gash') {
      const lane = branches[event.branch].name;
      if (event.stage === 'open') announce(lane + ' GASH OPEN', 'SEAL IT TO STOP TISSUE LOSS', 2.5, 'danger');
      else if (event.stage === 'closed') {
        announce(lane + ' GASH SEALED', session.sim.settling ? 'PREPARE FOR EXTRACTION' : 'TISSUE LOSS STOPPED', 2.2, 'good');
        if (session.sim.nodes.some(node => node.id === event.nodeId && node.health < 100)) audio.play({ type: 'repair', complete: true });
      }
    }
    if (event.type === 'kill' && event.enemyType === 'colony' && session.sim.tissue < 100) {
      announce('COLONY NEUTRALIZED', 'CLEAR THE FLANK AND RESTORE THE WOUNDS', 3, 'good');
    }
    // A shot that bounced off a shielded boss: the HUD says why it did nothing.
    if (event.type === 'hit' && event.blocked && ['player', 'melee'].includes(event.source) &&
      (event.playerId == null || event.playerId === session.sim.player.id)) {
      session.shieldedTimer = 1.1;
      session.shieldedBy = event.blocked;
    }
    if (event.type === 'shot' ? event.hit : event.type === 'hit' && event.damage > 0 && OWN_HITS.has(event.source)) {
      // One critical pellet marks the whole blast.
      hudFeed.hit.crit = Boolean(event.crit) || (hudFeed.hit.crit && session.hitTimer === HIT_MARK);
      session.hitTimer = HIT_MARK;
    }
    if (ownKill) session.killTimer = 0.34;
    if (event.type === 'damage' && event.target === 'player' && (event.playerId == null || event.playerId === session.sim.player.id)) {
      session.damageTimer = 0.46;
      // Where the hit came from, for the directional indicator.
      if (Number.isFinite(event.x) && Number.isFinite(event.z)) noteHit(hudFeed.hits, event, session.sim.player, session.sim.clock);
    }
    if (event.type === 'damage' && event.target === 'tissue') {
      if (event.nodeId) nodeHitUntil.set(event.nodeId, session.sim.clock + .9);
      if (session.restoredNode?.id === event.nodeId) session.restoredNode = null;
    }
    if (event.type === 'repair' && event.complete && event.nodeId) {
      session.restoredNode = { id: event.nodeId, until: session.sim.clock + 2.4 };
      if (session.sim.settling) clearAnnouncement();
    }
    if (event.type === 'wave') {
      if (event.stage === 'start') {
        const pattern = session.sim.junctionWave;
        const lane = pattern && branches[pattern.lane]?.name;
        const support = events.find(item => item.type === 'junctionSupply')?.choice;
        let detail = lane ? lane + ' INLET' : '';
        if (session.sim.boss) detail = 'WATCH FOR THE PULSING CORE';
        else if (session.sim.overtime) detail = 'TEAL BREACH · AMBER SPORE PRESSURE';
        else if (support === 'ammo') detail = 'MAGAZINES LOADED';
        else if (support === 'turret') detail = 'TURRET IN POSITION';
        else if (support) detail = branches[support].name + ' INLET REINFORCED';
        if (session.sim.endless) {
          const mission = session.sim.missions[event.wave - 1];
          const boss = mission?.endlessBoss && LEVEL_BOSSES[session.sim.area];
          announce('WAVE ' + pad(event.wave), boss ? boss.name.toUpperCase() + ' INCOMING'
            : (mission?.species.length ?? 0) + ' PATHOGENS INBOUND');
        } else announce(session.sim.boss ? 'MEGA VIRUS' : pattern ? pattern.name.toUpperCase() : session.sim.organWave?.toUpperCase() ?? 'WAVE ' + pad(event.wave), detail);
      } else if (session.sim.settling) {
        announce('INLETS CLEAR', session.sim.gash ? 'SEAL THE GASH TO EXTRACT' : 'REPAIR TISSUE BEFORE EXTRACTION', 2.8, 'good');
      // With boosts on offer the panel says enough, and has this place.
      } else if (event.wave < session.sim.waves && session.sim.gastric?.stage !== 'intake' && !session.sim.boostOffer) {
        announce('WAVE CONTAINED', session.sim.junctionForecast ? 'CHOOSE SUPPORT FOR THE NEXT WAVE' : 'RELOAD AND REPAIR TISSUE', 3, 'good');
      }
    }
  }
}
