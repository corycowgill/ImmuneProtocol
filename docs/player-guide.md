# Immune Protocol player guide

Everything you need to play: modes, missions, bosses, weapons, controls, co-op and settings. For building, testing and asset pipelines, see the [development guide](development.md).

- [Getting started](#getting-started)
- [Modes and progression](#modes-and-progression)
- [How a mission plays](#how-a-mission-plays)
- [Campaign missions](#campaign-missions)
- [Bosses](#bosses)
- [Checkpoints](#checkpoints)
- [Difficulty](#difficulty)
- [Weapons and the Armory](#weapons-and-the-armory)
- [Nano companions: turret or medic drone](#nano-companions-turret-or-medic-drone)
- [The tissue sealer](#the-tissue-sealer)
- [Controls](#controls)
- [Suit abilities](#suit-abilities)
- [Organ hazards and raised ground](#organ-hazards-and-raised-ground)
- [Pathogens and the disease guide](#pathogens-and-the-disease-guide)
- [Achievements](#achievements)
- [Operator profiles](#operator-profiles)
- [Online co-op](#online-co-op)
- [Settings](#settings)
- [Language](#language)
- [Ending, credits and music](#ending-credits-and-music)

## Getting started

[Play on GitHub Pages](https://corycowgill.github.io/ImmuneProtocol/). Online co-op works from there too; the [co-op server](https://immune-protocol-coop.onrender.com/) also hosts the full game. You need a browser that supports WebGL 2. The game runs on desktop with keyboard and mouse or an Xbox controller, and on phones and tablets with touch controls.

**Install it as an app.** On a phone or tablet, add the game to your home screen: in Safari on iPhone or iPad tap Share, then **Add to Home Screen**; in Chrome on Android tap the menu, then **Install app** (or **Add to Home screen**). It then opens full screen in landscape, without the browser's bars, and keeps what it has loaded so later launches are faster and the campaign plays offline. Story videos and online co-op still need a connection. Desktop Chrome and Edge offer the same through the install icon in the address bar.

The game opens with an illustrated lab loading screen while it prepares weapons, pathogens, suits and arenas; its progress bar shows how far along it is, with rotating dispatches from the lab. The Hallucinated Games studio intro plays over it before the main menu. Use Skip intro, press Escape, or open the game with `?nointro` to go straight to the menu. Skipping the intro still waits for preparation to finish. If a required model or artwork fails to load, the game shows a retry screen rather than letting you deploy with missing assets. Each deployment, restart and mission transition has its own short loading screen too.

Your first Arterial Junction deployment begins with one guided breach. Shoot the bacillus off the tissue, move into repair range, and hold Repair until the wound seals. The second node and turret become available as the rest of Wave 1 begins. Training uses the stock carbine until the breach is sealed. The browser remembers completed training for later deployments.

The first time each move would help, a short hint shows the key for it: dash when a pathogen first winds up at you, jump next to raised ground, raised ground when an acid flood, contraction or squeeze is coming, bash when a pathogen latches nearby, a grenade into a crowd, a stun charge when a node is swarmed, and dragging the turret. Each appears once. Turn them off with **Settings > Controls > Ability hints**; **Reset to defaults** shows them all again.

## Modes and progression

The title screen lists every mode in one menu and an operator card that shows your campaign route, best score, difficulty and equipped weapons.

**Campaign.** Choose **Start campaign** (or **Continue campaign**) to open the deployment briefing: the mission route with secured and locked missions, the arena, its waves, tissue nodes and hazard, the pathogens you will face, and your difficulty, field upgrade and loadout, with a shortcut to the Armory. Select **Begin campaign** to deploy. Between missions, equip one field upgrade. Your browser saves completed missions and the chosen upgrade at each checkpoint. **Continue campaign** shows the next mission and takes you back to its start. The final report shows the tissue preserved in all ten missions, total score, and pathogens neutralized.

You can start any mission you have reached, not only the next one: pick it in the deployment screen. Replaying an earlier mission keeps your results before it and replaces the later ones as you play on; starting a mission you reached in an earlier campaign records the missions you skipped with no score.

| Field upgrade | Effect |
| --- | --- |
| Fast Sealer | Restores 18 tissue points per repair pulse. |
| Deep Magazine | Adds 12 rounds to the equipped magazine. |
| Insulated Suit | Reduces suit damage from stomach acid, intestinal pressure waves, and haustral squeezes by 40%. |
| Turret Stabilizer | Extends the turret's slow from 1.4 to 2.2 seconds. |

**Free Mode** opens the same deployment briefing with every mission available. Select a mission, set difficulty, field upgrade and loadout, then select **Deploy**. Free Mode runs leave your campaign checkpoint, mission progression, and best score intact.

**Endless** holds one arena against waves that never stop. Choose **Endless** on the title screen, pick an arena, set difficulty, field upgrade and loadout, then deploy. Every wave is harder than the last:

- **More pathogens.** Each wave is built from the arena's own waves, with 12% more of the roster added every wave, and always more pathogens than the wave before. Arterial Junction opens with 45 and fields about 200 by wave 10 and nearly 500 by wave 30.
- **Faster arrivals.** Pathogens arrive about 3.5% sooner each wave, down to twice the authored rate by wave 20.
- **Tougher pathogens.** Each wave adds 5% health (+45% by wave 10) and 3% damage to tissue and your suit (+27% by wave 10).
- **Bosses.** The arena's boss joins every fifth wave once its roster has arrived, and comes back with 25% more health each time.

At most 80 pathogens are on the field at once; the rest wait at their inlets and count toward the threats left. Brood nests and antibody caches appear as usual, and clearing a wave restores some suit integrity. There are no wave checkpoints: the run ends when a tissue node or your suit fails, and the report shows how many waves you cleared. Your best run in each arena (most waves, then score) is saved for your operator and shown on the Endless deployment screen.

Endless is available in the six arenas built from plain waves: Arterial Junction, Bronchial Fork, Intestinal Bend, Colonic Reservoir, Lymph Node and Inner Ear. Capillary Junction, Heart Valve, Gastric Chamber and Neural Cortex keep their scripted objectives and are not offered. Endless runs leave your campaign progress and best score untouched.

**Practice Mega Virus.** Reaching the Mega Virus in Neural Cortex in either mode unlocks this option, which starts directly at Wave 3 with fresh supplies.

**Online co-op** is covered [below](#online-co-op).

## How a mission plays

Each mission asks you to defend two or three tissue nodes. Each node has its own integrity meter and direction marker, and losing any node ends the mission. A node under attack turns red in both, with its integrity on the marker, and its marker stays at the edge of the screen while you look away. Tissue nodes are solid cover for pathogens too: your shots stop at a node, so a pathogen on its far side needs a clear line around it. A suit standing in a node to repair it can still fire outward. The ground tells you how the fight stands before any meter does: a wave spreads dead, black tissue from its inlets toward the nodes, every pathogen you kill drives it back, and the rot round a node grows as it fails and shrinks as you seal it. When the wave is cleared, a front of light heals what is left of it, except round the nodes that are still hurt.

**The swarm.** Every wave fields five times the pathogens it was first written with (three times in Arterial Junction), arriving close together, so the arena fills up and the fight should feel close to overrun. More pathogens commit to attacks at once (up to four on Easy, six on Medium and seven on Hard), and each strike from an ordinary pathogen does less damage, so a swarm is survivable when you fight it and lethal when you ignore it. Bosses keep their own damage. On Medium, the Intestinal Bend and Colonic Reservoir send their waves a little more slowly. Your score and kills are shown in the top right during a mission.

**Reading the swarm.** Ordinary waves mix **Swarm Pincers, Spore Crossfire, Colony Convoys, Decoy Rushes, Tissue Sieges and Predator Packs** using their existing enemies. Nothing on screen names an encounter, marks where it will enter or labels what a pathogen is doing: you read the swarm from the pathogens themselves, their windups and their sounds. Groups compress into short pushes with breathing room afterward. Fresh deployments vary the mix, while wave-checkpoint retries keep the same one.

Pathogens think for themselves. They see and hear you, remember where you were, route around obstacles and coordinate with nearby colony members. Lungers surround targets, spitters strafe and use cover, bacteria split their approaches to tissue, and armoured guards can protect wounded colony members. If you hide, they investigate your last known position.

**Surges.** In Arterial Junction each wave comes as three surges, the last the biggest. Clear the field and the next one is five seconds away, enough to reload and mend a node; leave some alive and it comes about fifteen seconds after the last arrival. The time left shows under the wave counter. Endless in the same arena keeps one unbroken, larger stream.

**Boosts.** At every pause in a mission three cards open under the wave counter: after each wave but the last, and once at the start of Capillary Junction (whose breaks have supplies of their own) and Heart Valve. Take one with **1**, **2** or **3**, the D-pad (left, up, right: each card from its own side) or a tap; it lasts until the mission ends. The cards close by themselves after eight seconds, and the fight goes on without one if you ignore them. Every offer holds at least two specials that you do not have yet, never a card that would do nothing for your weapon or this mission, and never the same cards twice running.

| Special | What it does |
| --- | --- |
| Cytotoxic rounds | A critical kill bursts and hurts what is near it. |
| Antibody arc | Every third hit jumps to the nearest pathogen for 70% of its damage. |
| Phagocyte | A kill within 4.5 m mends 1 suit integrity. |
| Cytokine pulse | Reloading an empty magazine stuns everything within 6 m. |
| Lysozyme dash | Dashing through a pathogen burns it and throws it aside. |
| Complement cascade | Each repair pulse strikes the three pathogens nearest the tissue. |

The other cards are the weapon charms' own effects: critical zones, damage, reload, magazine, spread and so on. The specials you hold are shown as small marks beside your suit integrity and light up when one goes off. In Endless, where a run outlasts the cards, a special can come again and grows stronger, up to three times. Bosses are never struck by a special.

**Brood nests.** Missions give you reasons to leave your node. From the second wave on (the first in two-wave missions), a brood nest takes root on the far side of the arena and hatches a fast larva every few seconds, up to eight; the last wave roots two. A wave is not clear until every nest is destroyed, and the player who destroys one scores 600.

**Antibody caches.** Partway through each wave a cache drifts in for 45 seconds: the first suit to reach it gets 40 suit integrity, a full magazine and 250 score. The Mega Virus leaves one for every suit where it falls.

Nests and caches are marked on screen, with an arrow at the screen edge when they are out of view. The training breach, Heart Valve, Capillary Junction and the Mega Virus keep their own scripted objectives instead.

**The arenas.** The playable floor is 110 × 154 m, with tissue nodes 40–60 m apart, and pathogens enter 20 m or more from the node they attack. The artery floor is broken up by ten clots that block movement and line of sight for you and force pathogens to flow around them. Tissue organs, villus groves, biofilm mounds and crystal clusters do the same in the organ arenas. When the last pathogen of a wave dies, a short countdown runs before the next wave, the Armory or the mission report, so you can see the area clear.

**Combat feedback.** Shots leave their mark. A round that misses lands where it would really strike the floor, the chamber wall or a clot and leaves a puncture wound in the tissue, with a flash of light, a puff of tissue mist and sparks (the Lancet also chips fragments loose). A pathogen you hit flashes, is knocked back along the shot, sprays its own fluid and keeps the hole you made; fire in one place opens a crater. Holes are dark and wet: only a weak spot glows. A shot that throws sparks instead has met armour or a shield. Rockets burst in a fireball that burns down to drifting smoke, throws sparks and tissue, lights the weapon in your hands and chars the ground; an antibody grenade burns jade. A blast close to you clears fast, so you can still see what it hit. The shotgun's pump and the Lancet's bolt are worked between shots, and spent cases land and lie around you, and a barrel smokes after a long burst. Marks fade after about half a minute. Your muzzle flash lights the tissue around you, and a hit on your own suit jolts the camera (not with reduced motion). Up to three arcs around the crosshair show where recent hits came from, thicker for heavier ones. At 30% or less the suit reading turns red and the edges of the view close in until you recover. Each species has its own death animation, debris and sound, from viruses that swell and rupture to drones that short out and blow apart, and a heavy weapon shows in it: up close the shotgun tears a body apart, the Lancet's round goes clean through, a blast throws it, and one that dies of a stun charge burns out to cinders.

**Sound.** Every arena rings in its own way: short in the gut, long in the stomach and the heart, bright in the lungs and the ear. A sound far off is duller, but a pathogen winding up is always heard clearly, and one behind you sounds a little darker than one in front. Kills in quick succession play a rising scale. When your suit is nearly gone the music closes in and you hear your own heart, until you are mended. In solo play the shot that ends a wave holds time for a moment (not with reduced motion).

**A run of kills.** Beside the crosshair, clear of it and of a raised sight, each kill shows the points it gave. Fell the next within 1.6 seconds and the points add up, a count (×2, ×3 …) climbs, and a thin line shows the time left to carry the run on. Kills with any weapon, a bash or a grenade count; the turret's do not. The longest run of a mission goes into its grade.

**Pause.** The pause screen shows the wave, score, tissue and objective, and offers **Restart mission**, **Restart from wave N**, Settings, Achievements, the field manual, and **Quit to main menu**, which asks you to press it twice.

## Campaign missions

The campaign starts in the bloodstream, then moves through the lungs, stomach, small intestine, colon, a lymph node, the inner ear, and the brain. Every organ hazard raises a pulsing curtain around its zone during its warning.

| Mission | What to watch for |
| --- | --- |
| Arterial Junction | Learn to intercept attackers and repair the core before defending three nodes through five waves, under a river of red blood cells pumped through a beating valve. |
| Capillary Junction | Read the Amber and Teal attack forecasts, deploy support between waves, and choose whether to stay for Overtime. |
| Heart Valve | Four valves open in turn around a full-size chamber. Sprint between them, shoot the colonies through each opening and seal the four wounds while their valves are shut. |
| Bronchial Fork | Survive three waves, reopen both bronchi, and keep them open through a full breath. |
| Gastric Chamber | Close the intake and drain the acid basin under fire, then defend the newly exposed lower passage. |
| Intestinal Bend | Defend three nodes in a swaying villus forest and climb the villus terraces to ride out the pressure wave that sweeps the whole bend. |
| Colonic Reservoir | Hold three nodes in the microbiome while haustral squeezes sweep the chamber from side to side. |
| Lymph Node | A patrolling macrophage digests every pathogen it touches, and crushes suits. Lure infections into its path while you hold three nodes. |
| Inner Ear | Place your turret, or station your drone, outside the resonance zones to keep it working. Resonance rotates between three nodes. |
| Neural Cortex | Survive two waves, then fight the Mega Virus as its connected bodies take turns exposing their cores. |

### Capillary Junction

Capillary Junction has three waves with staggered attacks. The HUD names the next targeted node, the incoming pathogen, and the time until it enters. In Wave 3, an Amber virus rush arrives six seconds before the Teal bacillus breach.

During each break, use **1** to reinforce Amber, **2** to reinforce Teal, or **3** to start the next wave with a full magazine. You can also select the options on screen, or use the controller's D-pad: left reinforces Amber, right reinforces Teal, and up selects Load magazines. Reinforcement starts when the first attacker enters the chosen inlet.

In the breach wave, a bacillus tear can leave a gash that keeps draining tissue after the attacker dies. Move to the marked wound and hold Repair. Completed sealing pulses stay applied when you stop to fight or dodge. If a gash is still open after the last enemy falls, seal it to extract.

After securing Capillary Junction, choose **Extract** to bank the result or **Stay for overtime**. Both nodes, your remaining suit health and ammo, and your turret carry into overtime. Stop the Teal breach, clear the Amber spore pressure, and seal any gash to earn 2,000 bonus points. If you lose in overtime, retry Capillary Junction from Wave 1.

### Heart Valve

Four valves (Mitral, Tricuspid, Aortic and Pulmonary) sit at the edges of a full-size chamber, each with a tissue wound a few metres in front of its mouth and three spore colonies rooted on the floor behind it. The valves beat a quarter-cycle apart, so their open windows roll around the chamber: each opens for 3.6 s and shuts for 7.2 s. While a valve is open its colonies spit through the aperture at its wound, or at a suit standing in line with it, and each time it opens on living colonies it spews a spore out into the chamber. Shots, rockets and grenades only reach the colonies through an open aperture; the sleeve's muscle stops everything else. A wound can only be sealed while its own valve is shut. Flank patrols, Rogue Bots and Crawlers among them, come in from the four quarters between the valves. Four papillary muscles and two clots give cover on the long runs, so sprint and dash between valves. Each wound's marker says how long until its valve opens. The mission ends when every colony and flank threat is gone and all four wounds are restored.

### Bronchial Fork

Move to each blocked bronchus after the third wave and hold Repair to reopen it. Completed pulses carry over while you stop to fight. Once both bronchi are open, keep both tissue nodes at **45% integrity or higher** through one full breath. If integrity drops below 45%, that side clogs again. Watch the exhale timer when crossing the central airway, and clear any surviving pathogens before leaving.

### Gastric Chamber

Acid surges flood the entire chamber, so get onto one of the rugae islands during each warning and fight from island to island while it lasts. Clear the first wave, then hold Repair at the intake on the west bank. Closing it diverts acid into the drain channel. Cross to the east bank and hold Repair at the drain valve. Completed pulses carry over if you stop to fight. Once the basin empties, watch the lower passage behind the insertion point. The final wave uses it to flank both tissue nodes.

### Neural Cortex and the Mega Virus

The Mega Virus is Neural Cortex's third wave. Its connected membranes protect three cores. Follow the pulse to the core about to open, then shoot the exposed tissue. When the shell closes, clear spawned viruses, reload, and repair. Neural overload blocks repairs at the highlighted node during exposure. In the final phase, Shellbacks and Splitters pressure opposite sides.

**The Mega Nano Bot.** The Mega Virus is not the end. It leaves an antibody cache for each suit under where it hung; a few seconds later an alarm sounds and the **Mega Nano Bot** descends into the cortex: a hovering war machine the size of a house, with a human brain sealed in the glass dome on its back as its processor. It is untouchable while it descends, and the mission is won only when it falls.

- **Where to shoot.** Its health bar takes over from the Mega Virus's and always says what to do: *Shielded · shoot the 3 pylons*, then *Shield down · shoot the brain* with the seconds left. Markers sit on the pylons (cyan) and on the brain (pink) while each is the target, the shield flares when it turns a shot, and *Shielded · shoot the pylons* flashes under your crosshair if you are firing at the wrong thing.
- **Shield.** A shield bubble over its glass dome guards the brain, fed by beams from three cyan **pylons** that stand outside it on the rim of the hull; the armoured hull turns every shot meanwhile. While shielded it slowly turns on the spot, so a pylon on its far side comes round to you; with only far-side pylons left it swings round faster. Shoot the pylons; when the last one breaks the shield drops for twelve seconds and the machine reels for the first three. Now shoot the **brain** in the dome: it is the weak point (brain hits count for 125%), while the armoured hull turns 90% of every hit. When the window closes, or the machine reaches a new phase, the shield reboots with fresh, tougher pylons.
- **Missile salvo.** Marked circles appear on and around each suit and on the weakest node, and missiles land on them a second and a half later. Step out of the circles.
- **Laser sweep.** The belly cannon shows its aiming line, then sweeps a burning beam across the floor through where you stand. Jump it as it comes across, or put scenery between you and the machine.
- **Drone bay.** The bay drops open and launches Rogue Bots, and later Crawlers.
- **EMP.** A pulse knocks out every turret and medic drone near it for seven seconds and stings suits inside it. Keep your companion away from it, or expect to fight without it for a moment.

It has three phases (above two thirds of its health, above one third, and the rest), each attacking faster with bigger salvos and wider sweeps. When it falls its brain overloads and flickers out, the dome bursts, the thrusters cut out and it crashes into the cortex before its reactor blows. Clear any survivors after it falls.

## Bosses

Every mission ends with a boss. Once the final wave has sent its last pathogen the boss breaks in, usually 16 to 28 metres in front of you: the floor swells and tears open under it, or it drops through the roof if it flies. A health bar replaces the wave counter and fills while it comes through. It does not attack until it has roared, about 2.7 seconds after the first tremor, and it cannot be killed before then, though shots at it already do some damage. The wave cannot clear until it is dead. Killing one scores 2,500 for the suit that lands the last shot (the Mega Nano Bot, 5,000). Bosses have more health against a larger co-op squad.

| Mission | Boss | How it fights | How to beat it |
| --- | --- | --- | --- |
| Arterial Junction | Thrombus Titan | Armoured from every side (shots do 40%). Lines up a suit and charges in a straight line. | Sidestep so the charge carries it into the arena wall. It is stunned for about four seconds and takes 170% damage. |
| Capillary Junction | Capillary Leech | Latches onto a node, drains it and heals itself. | Deal 13% of its health while it is latched to knock it loose and stagger it; it then heads for the other node. |
| Heart Valve | Twelve colonies | Rooted on the floor behind the four valves, three each. | Shoot them while their valve is open. |
| Bronchial Fork | Mold Crown | Circles overhead out of melee reach, firing six-shot spore volleys at suits, lobbing at the weakest node and seeding spitters. | Keep moving under the volleys and shoot upward between them. |
| Gastric Chamber | Pylori Drill | Burrows where nothing can hit it, trailing a tremor, then erupts under a node or a suit. | Follow the tremor, get clear of the eruption, and punish it during the seven seconds it stays up. |
| Intestinal Bend | Tapeworm | A head leading seven segments on a circuit of the nodes, biting each as it passes. The head takes 8% damage while any segment survives and speeds up as they die. | Destroy every segment, then the exposed head. |
| Colonic Reservoir | Biofilm Colossus | Regrows health after five seconds without being hit, sheds brood at 75%, 50% and 25%, and slams suits within nine metres. | Keep someone firing at all times and back off when the slam warning shows. |
| Lymph Node | Rogue Macrophage | Drags a suit toward itself to engulf it, and eats any pathogen that touches it to heal. Its pull smears your visor; an engulf puts you inside its milky cytoplasm for a moment and leaves a heavy coat your suit wipes off once you are free. | Deal 5% of its health during the pull to break it and stagger it. Keep the swarm away from it. |
| Inner Ear | Otolith Screamer | Hovers and charges a sonic pulse that hits every suit it has a clear line to. Below half health it relocates and pulses faster. | Be behind an obstacle when the pulse fires. |
| Neural Cortex | Mega Virus | Three cores (see [above](#neural-cortex-and-the-mega-virus)). | Shoot the exposed core. |
| Neural Cortex | Mega Nano Bot | Arrives after the Mega Virus: a shielded war machine with missile salvos, a floor-sweeping laser, a drone bay and an EMP that downs turrets and drones (see [above](#neural-cortex-and-the-mega-virus)). | Break its three shield pylons, then shoot the brain in its dome while the shield is down. Leave the salvo circles and jump the laser. |

Boss attacks are read from the boss itself: its windup, glow and sound. While a boss is open to extra damage its skin dulls, its outline beats gold (red on the Colossus, which is that colour already) and heat shows in its splits. The boss bar shows only its name and health, with no attack callouts, danger overlays or countdowns. Ground bosses route around terrain; clots can stop the Titan's charge, cover can break the Macrophage's pull, and the Screamer stays still during its pulse warning. While a boss is using a major attack, fewer minions attack at once. Half-health phases change the pressure but keep readable windups, and the Drill, Colossus and Screamer leave clear punish windows. The Heart colony warns before tearing, and Mega Virus rockets must still reach the exposed core they were aimed at.

## Checkpoints

**Grades.** A mission you win is graded **S**, **A**, **B** or **C**, whatever its score. The report shows what each part gave out of what it could, and what would lift the weakest:

| Part | Points | Full marks for |
| --- | --- | --- |
| Lowest tissue | 30 | The lowest any node fell to, against what a good player keeps in that arena. Mending it later does not take a low point back. |
| Time | 20 | Finishing as quickly as a good player. The clock stops when the mission is secured, so staying for Overtime costs no time. |
| Accuracy | 20 | Two shots in three on a pathogen. Practice in the drill does not count. |
| Best chain | 20 | The longest run of kills. In co-op it is your squad's longest. |
| Retries | 10 | None, each costs three or four points. In co-op it is suits that went down. |

The deployment screen shows your best grade for the mission at the chosen difficulty, and the mission list its letter. Campaign and Free Mode both count toward it; co-op shows the squad's grade but does not save it, and Endless and Mega Virus practice have none. The score and its records are what they always were.

**When a mission is lost,** the report names what did most of the harm in the last ten seconds to the suit or the tissue that fell, with its picture, how to beat it, and how close you were: what the boss had left, or how many pathogens were left in the wave.

Each wave is a checkpoint. If a mission fails after the first wave, the report offers **Retry from wave N**: the mission resumes at the start of the wave you lost, with the score, kills, boosts, tissue node integrity, turret and junction support exactly as they were when that wave began, and the field cleared. Suits come back with at least half their integrity. **Restart mission** starts over from wave 1. The pause menu also has **Restart from wave N**. In the Bronchial Fork the final airway objective is its own checkpoint, and in Capillary Junction so is Overtime. In co-op, readying up after a loss retries the squad from the checkpoint, with every suit's score and integrity restored.

## Difficulty

Choose **Easy**, **Medium**, or **Hard** on the deployment briefing. Hover, focus, or select an option to see exactly what it changes. The choice is saved in the browser and applies when each campaign or Free Mode mission starts, so you can change it between missions. The pause screen and mission report name the difficulty you're playing. Medium is the standard balance that every mission is tuned around, measured with a scripted player (see the development guide).

| | Easy | Medium | Hard |
| --- | --- | --- | --- |
| Pathogens per wave | One in three removed | Standard | Half as many again in Arterial Junction, about a quarter to a fifth more in Colonic Reservoir and Intestinal Bend, one in seven more in Capillary Junction and Bronchial Fork, a few more in Neural Cortex |
| Spawn timing | 30% slower (half that in Intestinal Bend and Colonic Reservoir, which Medium already slows) | Standard | 10% faster in Arterial Junction, Capillary Junction and Lymph Node; elsewhere as on Medium, or slower (by up to a fifth, in Gastric Chamber) |
| Pathogen and Mega Virus health | −25% | Standard | +15% |
| Tissue damage | −35% (−20% in Intestinal Bend and Colonic Reservoir, which Medium already eases) | Standard | 5–20% more, most of all in Gastric Chamber; as on Medium in Arterial Junction and Heart Valve, a little less in Colonic Reservoir |
| Suit damage, including hazards | −40% | Standard | +15% (less in the hardest missions) |
| Soldiers firing on one suit at once | One | Two | Three |
| Tissue restored per repair pulse | +30% | Standard | −15% |
| Auto-turret placements | Two, so you can move it once | One | One |

**The campaign's curve.** Some missions adjust these to keep the campaign climbing toward its finale rather than spiking in the middle. On Medium, Intestinal Bend and Colonic Reservoir send slower, thinner waves (one pathogen in six and one in five held back) whose attacks tear tissue less (−44% and −45%), and the Bend is 10% kinder to the suit; attacks tear tissue 15% less in the lungs and 25% less in the stomach; Inner Ear, whose boss is a match for a suit on its own, eases both tissue (−10%) and suit damage (−15%), and so does the Lymph Node (−10% each); and Neural Cortex, the finale, sends faster waves with a few extra, tougher pathogens (+15% health) that tear tissue 5% harder. Hard keeps half again as many pathogens in Arterial Junction and leaves two seconds between its surges instead of five, and pushes the finale further still. It eases the tissue and suit damage of the Bronchial Fork, Gastric Chamber, Intestinal Bend and Colonic Reservoir and lets their waves come a little more slowly, and the suit damage of the Lymph Node and Inner Ear, so every mission can be won. Endless and online co-op keep numbers of their own: there, the missions are not eased this far.

Capillary Junction thins or reinforces each surge but always keeps the pathogen that triggers its forecast, and Overtime follows the same rules. The Heart Valve colonies and flank patrol, the bronchus and gastric counterattacks, the lower-passage flank, and the Mega Virus brood keep their numbers and timing; only their health and damage change. Online co-op plays at the difficulty its host picks. The best score on the main menu counts runs from every difficulty.

## Weapons and the Armory

You carry two weapons, a primary and a secondary, from the first mission. Pick any two different weapons in the **Armory**. Switch between them with **1** and **2**, the mouse wheel, **Y** on a controller, or the **Swap** button (two opposing arrows) on touchscreens. Each weapon keeps its own magazine when you switch. Drawing a weapon takes a moment, and you can't fire until it's up. Missions start with the primary. Every weapon has unlimited reserve ammunition.

| Weapon | Role | How it plays |
| --- | --- | --- |
| Needle Carbine | Assault | Accurate automatic fire, 30 rounds. The default primary. |
| Lancet Rifle | Sniper | 110 damage per bolt-action shot, once a second, 5 rounds. Deep zoom and a scope overlay when aimed, with near-perfect accuracy; wild from the hip. |
| Burst Scattergun | Shotgun | Nine pellets per shell, 6 shells. Devastating up close; damage falls off sharply past 7 m and bottoms out at 22 m. |
| Phage Launcher | Rocket | Two rockets that fly visibly and burst on impact, splashing every pathogen within about 5 m (Shellback armor doesn't stop splash). Very slow 3.9 s reload. |
| Sting Pistol | Sidearm | Light 11-damage rounds at 830 rounds a minute, 16 per magazine, half-second reload, and a little extra move speed. The default secondary. |

Every weapon spreads its shots in a cone. Aiming down sights (hold right click or LT) narrows the cone and zooms in, and the crosshair widens and narrows with the current spread. In third person the crosshair stays on screen while you aim. The Lancet's scope zooms furthest.

### The Armory

Open the Armory from the title menu, deployment briefing or between-mission report. It opens on your primary weapon. Pick a slot, then choose what to change. On a phone, tap the current slot to switch items and **View** to inspect the model.

- **Loadout** shows your primary, secondary, [companion](#nano-companions-turret-or-medic-drone) and [sealer](#the-tissue-sealer). Choosing the other carried gun swaps the two weapons.
- **Gunsmith** groups parts by attachment point. Choose a category such as Barrel or Optic and browse the options. The sealer has fixed parts.
- **Customize** changes finish, accent, skin, decal, sticker and charm. Some charms also affect stats.

| Action | Controller (Xbox labels) | Keyboard |
| --- | --- | --- |
| Change mode | LB / RB | Q / E |
| Switch item in any mode | LT / RT | Tab to the slot, then Enter |
| Browse choices | D-pad up / down | ↑ / ↓ |
| Change category or Loadout slot while browsing | D-pad left / right | ← / → |
| Equip and save | A | Enter |
| Full comparison | X | Select Stats |
| Go back one level | B | Esc |

Hover or move focus to preview weapons, parts and finishes. Drag or use the right stick to turn the model. Green and red show gains and losses. The check marks the equipped choice. **Done** exits directly. **Reset** asks before restoring factory parts and finishes for just the selected item.

Builds for all five weapons are saved in the browser and work alongside your field upgrade. Each weapon has its own cosmetics:

- **Body finish**: Factory ivory, Obsidian, Arctic, Crimson, Moss, Desert, Gunmetal, Midnight navy, Cobalt, Deep teal, Toxic lime, Plum, Bubblegum, Rose gold, Burnt copper or Ash gray, and an **accent color**.
- **Skins** that wrap the polymer furniture in a pattern: Tiger, Zebra, Winter camo, Woodland camo, Urban digital, Carbon fiber, and the glowing Cyberpunk and Molten core. The body finish still colors the metal.
- **Decals** printed along the side: Racing stripes, Hot rod flames, Kill tally, Hazard chevrons, Circuit traces, Barcode, Unit 07, Paint splatter, Capsid parade, Double helix, Claw marks, Pixel fade, Lightning, Shooting stars, Contagion tape, Pinstripe, Medic crosses, or Resonance. On the Phage Launcher they wrap around the tube.
- **Stickers** printed on the receiver: Biohazard, Happy virus, Voltage, Big heart, Pathogen skull, Gold star, Hallucinated crest, Double helix, Antibody, Hot shot, Snowflake, Tiger paw, Crosshair, Lab cat, Pizza slice, Rainbow, or Peace.
- **Charms** that dangle and swing beside your support hand and buff the weapon while it's in your hands:

| Charm | Buff | Effect |
| --- | --- | --- |
| Lucky clover | Luck | Critical hit zones 30% larger |
| Macrophage fang | Strength | +10% damage |
| Quicksilver hourglass | Reload speed | Reloads 20% faster, swaps 25% faster |
| Flagellum feather | Movement speed | +8% move speed |
| Steady eye | Accuracy | 30% tighter spread |
| Ration capsule | Capacity | 25% larger magazines |
| Gambler's die | Fortune | Critical hit zones 18% larger, +4% damage |
| Antibody | Precision | +6% damage, 10% tighter spread |
| Frost crystal | Composure | Reloads 10% faster, 12% tighter spread |
| Heart locket | Agility | +5% move speed, swaps 20% faster |
| Tiger claw | Ferocity | +7% damage, critical zones 10% larger |
| Berserker skull | Fury | +15% damage, but 12% wider spread |
| Spare cell | Endurance | 15% larger magazines, reloads 8% faster |
| Shooting star | All-rounder | +3% damage, 5% faster reloads, +3% move speed, 5% tighter spread |

More finishes, accents, skins, stickers and decals are unlocked by [achievements](#achievements).

## Nano companions: turret or medic drone

Every suit brings one nano companion. Pick it in the Armory's Loadout tab under **Companion**; the choice is saved with your loadout and shown on the deployment briefing. In co-op each player picks their own, so a squad can field two turrets and a drone, three drones, or any mix.

### The auto-turret

You can deploy one turret per mission on clear ground ahead of you, or place it twice on Easy. Hold the turret control (Q, RB, or the touch turret button, which shows a turret in a frame while the turret is out) at any time to pick it up: it slides along the clear ground in front of you and holds fire until you release. It fires on automatic at a third of the Needle Carbine's rate (22 damage about three times a second), at targets within 20 meters that it has a clear line to. It favours pathogens latched onto tissue, its hits slow pathogens, and it can knock a given pathogen out of an attack once every 1.6 seconds. Put it near an approach to the node you plan to leave. A turret placed on raised ground gains 12% range per metre of height.

Fit its parts in Gunsmith:

- **Barrel**: heavy for damage or short for rate.
- **Receiver**: cryo for a longer slow, or shock to stagger attacks every second.
- **Sensor**: long-range to 26 m, or close-in for faster fire.

Dress it in Customize with the same finishes, accents, skins, decals, stickers and charms as your guns. A charm's damage buff carries over to the turret. The turret you place uses your build, in co-op too, and every player who brought a turret places their own.

### The medic drone

The medic drone is a small quad-rotor medic that flies just ahead of your right shoulder, in the upper right of your view, and follows you everywhere, banking as it flies. It mends one target at a time: whichever suit (yours or a teammate's) or tissue node within 8 m of it has lost the most, with a green beam from its belly emitter. Mending is steady rather than fast: **2 points a second** on suits and **1 point a second** on tissue, against about 16 a second from the tissue sealer, so it tops a defence up between pushes rather than saving one in the middle of a fight. It mends a suit only once that suit has gone **2 seconds without being hit**, so it can't out-heal a pathogen chewing on you, and it waits out a suit's hits by mending a nearby node instead. It follows the sealer's rules: no mending through the Neural Cortex overload, and a heart wound only while its valve is shut. It never fights and can't be hurt. In the Inner Ear the resonance jams it, as it jams a turret on the floor, unless it hovers over the cochlea's perch.

Press the turret control (Q, RB, or the touch drone button, which shows the drone over a pin) to **station** the drone where it is: it holds that spot and keeps mending around it, for example over the node you are about to leave. Press again (the drone with a return arrow) to bring it back to your shoulder. The HUD shows what it is doing: following, stationed, mending a suit or tissue, or jammed. Mended tissue scores like a sealer repair.

Fit its parts in Gunsmith:

| Slot | Options |
| --- | --- |
| Emitter | **Field** (2 points a second on suits, 1 on tissue), **Triage** (suits 40% faster, tissue 40% slower) or **Graft** (tissue 40% faster, suits 40% slower) |
| Field | **Service** (8 m), **Wide** (11 m, 15% slower) or **Focus** (5 m, 15% faster) |
| Rotors | **Service**, **Sprint** (flies 35% faster, mends 5% slower) or **Heavy** (flies 30% slower, mends 10% faster) |

Dress it in Customize like a gun: finish, accent, skin, decals along its sides, a sticker on its top deck, and a charm hanging under its back-left arm. A charm's damage buff carries over as extra mending, the way it carries over to turret damage.

**Turret or drone?** The turret holds one approach hard and protects tissue. The drone keeps your suit alive and patches whatever is near it. In headless balance tests on Medium, a scripted player that never dodges won slightly more often with the drone (because suit damage is what usually ends its runs), and lost more of its missions to tissue failing; with the turret it lost more to its suit failing.

## The tissue sealer

The tissue sealer is your repair tool: hold Repair (E, LB) by a damaged tissue node, an open gash, a blocked bronchus or a gastric valve. Each pulse every 0.82 seconds restores 13 tissue (about 16 a second) within 5.4 m; the Fast Sealer field upgrade raises it to 18 a pulse, Easy adds 30% and Hard takes 15%. You can't fire while sealing. Tissue nodes are solid: you walk or dash around one, not through it, and the sealer reaches it from its edge. So are the bases of the great vessels that come down to the artery floor. In balance tests, moving the sealer between 11 and 15 a pulse made no measurable difference to win rates, so its numbers are unchanged: missions are lost in the fighting, not in the repairs.

Select **Sealer** in the Armory to paint it like your guns in Customize: finish (which also tints its frame and fittings), accent (its reagent cell, sight glass and indicator), skin, decals along both sides of its housing, a sticker on its top deck, and a charm swinging from its front collar. On the sealer these are cosmetic: a charm never changes how it repairs.

## Controls

| Action | Keyboard and mouse | Xbox controller |
| --- | --- | --- |
| Move | WASD | Left stick |
| Look | Mouse or arrow keys | Right stick |
| Fire | Left click or Enter | Hold RT |
| Jump | Space | A |
| Dash (dodges hits during the first 0.3 s) | C | B |
| Crouch (press again to stand); slide while sprinting | X | D-pad left |
| Bash | V or F | Click the right stick |
| Antibody grenade | G | D-pad up |
| Stun charge | T | D-pad down |
| Aim | Hold right click | Hold LT |
| Sprint | Shift | Click the left stick |
| Reload | R | X |
| Repair | Hold E near a damaged tissue node or open gash | Hold LB |
| Deploy auto-turret, or station / recall the medic drone | Q | RB |
| Drag the placed turret to a new spot | Hold Q | Hold RB |
| Switch weapon | 1 / 2 or mouse wheel | Y |
| Ping (co-op) | Z or middle click | D-pad → |
| Pause | Esc or P | Menu ☰ |

**Rebinding.** Every keyboard binding can be changed in **Settings > Key bindings**: press an action's button, then the new key (Esc cancels). Choosing a key another action already uses swaps the two. Esc always pauses and the arrow keys always look, so you can never lock yourself out. The field manual, HUD and hints always show your current keys. **Reset key bindings** restores the defaults. Controller buttons can be changed the same way in **Settings > Controller buttons**: choose an action, release the button you chose it with, then press the new one. Menu always pauses and the menus keep A, B and the D-pad, so you cannot lock yourself out; **Reset controller buttons** restores the defaults. During a Capillary Junction break the D-pad still picks support.

**Controller.** Connect an Xbox controller to your device and press a button with the game tab focused. Use the D-pad or left stick to navigate menus, **A** to select, and **B** to go back. Enter co-op callsigns and room codes with your keyboard.

**Aim assist** helps controller and touch players (never the mouse), in Settings → Controls. **Standard** slows your aim over a target, carries your view along with a moving one while you steer, and pulls the crosshair most of the way onto a target near it when you press aim. **Precision** keeps only the slowdown, and **Off** turns it off. It only helps onto targets you can see, never one behind scenery or a tissue node, and it aims at a soldier's chest.

**Touch.** On touchscreens, move with the joystick, drag to look, and use the action buttons. Each button shows a drawn icon rather than a word: a reticle to **fire**, a frag grenade, a lightning bolt in a ring for the **stun charge**, an up arrow for **jump**, a kneeling figure for **crouch**, chevrons for **dash**, a fist for **bash**, opposing arrows to **swap** weapons, a turret (or the medic drone) for your companion, a magazine in a turning arrow to **reload**, and a wrench to **repair**. When mouse capture is unavailable, drag the view to look. Phones use a compact HUD in landscape and portrait: tissue bars across the top, small health and ammo readouts, and touch buttons in the lower corners. Dots under the grenade and stun buttons count what you carry, a ring around dash and bash shows them recharging, and a button that would help right now (reload on an empty magazine, repair at a damaged node, bash while something holds you) pulses. The field manual's touch section shows each icon beside what it does.

**Motion tracker.** A round radar in the top-right corner shows what is around you within 30 m, with the way you face at the top and the view cone shaded: red dots for pathogens (larger for bigger ones, with a ▲ or ▼ when one is well above or below you, and a ringed pink diamond for a boss), orange rings for brood nests, green crosses for antibody caches, small teal squares for your turret and medic drone, and yellow dots for squadmates. Tissue nodes are diamonds in their HUD colours, turning red when critical or under attack, with a ring while under attack. Nodes, bosses and squadmates beyond range sit on the rim, pointing the way to them. A ping sweeps out from the centre every 1.6 seconds (not with Reduce motion). Score remains available in Pause.

If your browser blocks audio until you interact, click the game or press a key once to turn it on.

## Suit abilities

The grenade and stun counts and the dash and bash charge bars sit above your suit integrity. In co-op each suit has its own abilities.

- **Dash** throws the suit about 5 m in the direction you are moving (backwards if you are standing still). Any hit that lands in the first 0.3 s is dodged outright: in solo play time slows for a beat and the view drains to steel while you reposition. It recharges in 1.1 s. A pathogen winding up is the moment to dash.
- **Jump** clears about a metre: hop a crawler or a spore's burst. You keep steering in the air. A press just before you land still counts; so does one of fire, bash, dash, throw, reload or swap a moment before the suit is ready for it.
- **Crouch** drops you low behind cover and slows you to about half a walk; press it again, sprint or jump to stand (not while something low is overhead). Crouched you also fit under a vessel run too low to walk under. **Slide**: crouch while sprinting forward and you slide about 6 m, fast at first, ending crouched.
- **Mantle**: jump at a ledge you cannot quite clear and the suit grabs it and pulls itself up and over, onto anything up to about 2.4 m (your off hand reaches for the ledge and the weapon swings aside, and you cannot fire, for the moment it takes). Something waist-high and thin, with open ground just past it, you **vault** clean over instead. Walk up gentle slopes and short steps without jumping.
- **Bash** swings the weapon butt in front of you, landing a tenth of a second after the press on whatever is in its reach then. It deals 36 damage, knocks pathogens back several metres and staggers them, and tears off any pathogen latched onto a tissue node within 4 m, even behind you. It recharges in 0.7 s.
- **Antibody grenade** arcs where you aim, bounces, and bursts after 1.5 s or on contact with a pathogen: 150 damage in a 6 m blast that also throws smaller pathogens off the tissue they held. You carry two, restocked at every wave start, and each antibody cache adds one (up to three).
- **Stun charge** sticks to the first pathogen it touches or rests where it lands, then discharges: every pathogen within 7 m freezes for 3.2 s and drops its attack. Bosses and nests are only slowed. You carry one, restocked every wave (up to two).

## Organ hazards and raised ground

Organ hazards are a real threat to your suit, not just a nuisance: a full acid surge in the stomach costs about a third of your integrity, and the gut's contraction, the colon's squeeze and the macrophage's crush hit harder still. The lungs' exhale batters you as it pushes you back, and the inner ear's resonance shakes your suit while it slows you. Raised ground that clears a hazard is the best way to ride it out, and the Insulated Suit field upgrade still cuts acid, contraction and squeeze damage by 40%.

Every arena has raised ground. The suit walks up steps under 0.42 m and up ramps, jumps onto anything up to about 1.1 m, mantles onto ledges up to about 2.4 m, and drops off edges. The low scenery is climbable too: the artery's clots and the low runs of its great vessels (walk under the high ones), the stomach's mucosal mounds and the colon's biofilm mounds. Tall scenery (alveolar columns, villi, crystals, neurons, the heart's walls) and the arena's edge still stop you. Every arena also has three ledges, 1.6, 1.9 and 2.2 m tall, set back from the nodes: too tall to hop onto, so jump and grab one to climb up for a view over the fight. You can climb up a great vessel only so far (4.5 m); past that it is too steep. Crawlers walk the floor and must go around raised ground, so high ground keeps them off you. Floating pathogens drift over it and rise toward a suit on a perch, and spore throwers lob their spit in an arc over raised ground and at a suit standing on it, and pathogens around a clot or mound can see a suit standing on top of it. Viruses, flagellates and spore throwers fly up and over a clot or mound to attack a suit standing on it, so high ground is an advantage, not a hiding place. Grenades and stun charges bounce off its edges and settle on top. A turret placed on raised ground gains 12% range per metre of height.

| Arena | Raised ground |
| --- | --- |
| Arterial Junction | A plaque overlook with a walkable ramp beside each node, a tall shelf in the middle you have to jump onto for a view over all three nodes, and low ridges across the inlet lanes to hop over or stand on. |
| Capillary Junction | Overlooks outside both nodes, a shelf between them, ridges on the way in. |
| Heart Valve | A shelf at the hub to see every valve from, overlooks in two far quarters, and low ridges to hop on the runs between valves. |
| Lungs | Alveolar platforms that rise and fall about 0.8 m with every breath (no turret on them), and bronchial ridges along the airway. |
| Stomach | Acid floods the whole chamber in surges. 78 rugae islands are scattered everywhere: one beside each node and valve for repairs, a backbone so you are never more than a few seconds from safety, walk-up mounds, and small stepping pads for jump chains. Standing on any of them keeps you out of the acid. |
| Intestines | The contraction sweeps the whole bend, so eleven stepped villus terraces stand across it, each six walkable steps up to 2.28 m. The crest reaches about 1.7 m, so the top two tiers ride it out. Nowhere in the wave's path is more than about 22 m from a terrace. |
| Colon | Haustral folds a jump tall (1.05 m), with walk-up pads beside them. On a fold's crest the squeeze passes beneath you. |
| Lymph Node | A three-tier lookout in the middle of the follicle. |
| Inner Ear | The cochlea: a spiral stair to a 2.5 m perch. A turret on the perch stands above the resonance and never jams. |
| Neural Cortex | A walkway of raised synapse pads between the nodes, each a jump apart. |

**How pathogens come in.** Pathogens squeeze up through the floor at their inlets or push out of the arena's openings; soldiers and drones drop from above. It takes a little over half a second. Until they are through they neither move nor attack, and shots count in full.

**White blood cells.** Friendly neutrophils patrol the bloodstream, colon and lymph node arenas, hunting stray bacteria, and the lymph node's macrophage roams its follicle. They are harmless, and you can walk straight through one. Inside, the view fills with milky cytoplasm; coming out, the visor is left coated in plasm that sags and drips for a moment before your suit wipes it off with the off hand (your weapon dips while it does), leaving a few streaks that clear on their own. **Visor cracks.** As your suit integrity falls, the visor glass cracks: the first at 70%, toward the edge of the glass, then more at 52%, 36%, 22% and 10%, the last near the middle of your view. Healing back above a crack's level (the medic drone, an antibody cache) seals it with a flash of green sealant. A pathogen that pounces onto your suit does the same with its own fluid (a Grip Phage keeps it there for as long as it clings): it splats across the visor, stays there while the pathogen is still on you, and is wiped off once you are free. Spat globs leave a lighter splat. With **Reduce motion** on, the goo stays still and the visor clears without the hand.

## Pathogens and the disease guide

Open **Disease guide** on the main menu to browse every pathogen. Each entry shows its animated 3D model (drag to turn it, or choose **Provoke** to see its attack windup), a description and counter tactics, its health, speed, damage and score, the missions it attacks in, and three facts. The stats and mission lists come straight from the game rules, so they stay current.

Biological pathogens lunge, latch or spit:

- **Lungers** coil, then leap at a fixed landing point. Viruses coil before lunging; step sideways during the windup to evade.
- **Latchers** ignore your suit, grab a tissue node and tear. Bacilli head straight for the tissue, brace, and tear until you dislodge them.
- **Ranged** pathogens hang back and spit. Spores swell before spitting a slow projectile; step sideways during the windup.
- **Shellbacks** guard their front with a shield of plates that flashes as it turns a shot. Aim for the bare, smouldering body from the side or rear.
- **Wind-ups** can be read across the arena: a pathogen draws back and its outline burns brighter until it strikes, and a Nanonaut's sight glints just before it fires.
- **Splitters** break into two smaller attackers on death, so keep the area in sight after the first kill.
- **Grip Phages** hunt suits, not tissue. A green phage that senses suits all around it, it leaps at your visor and, if the pounce lands, **clings to it**: your visor is smeared with its fluid, you move at about half speed, and your suit drains (about 2.5% a second on Medium). An alarm under the crosshair names your bash control, and on touchscreens the bash button glows red. **Bash it off** (it is thrown back and stunned), shoot it point-blank, or stun it; it lets go by itself after about four and a half seconds. Each wave that brings them brings a couple, not a swarm. Dashing through the pounce's dodge window stops it latching, and only one can hold a suit at a time.

The hacked **Rogue Bot** hunts human players with a laser cannon: its aiming line commits for a 0.95-second warning, then fires once and cools down. Sidestep or use solid cover. It never attacks or damages tissue. Its ground-running sibling, the **Crawler**, sprints across the floor on eight legs, circles in close and fires a short surgical laser after a brief 0.5-second lock that reaches only 9 m. Keep your distance or step across its line, then shoot it while it recovers.

| Pathogen | Behavior | First seen in |
| --- | --- | --- |
| Crown Virus | Lunger | Arterial Junction |
| Spitting Spore | Ranged | Arterial Junction |
| Bacillus | Latcher | Arterial Junction |
| Valve Colony | Rooted behind a heart valve, spits through it while it is open | Heart Valve |
| Phage Lander | Lunger, lighter and quicker | Arterial Junction, Wave 4 |
| Filovirus | Latcher, tears a little faster | Arterial Junction, Wave 4 |
| Blister Mortar | Ranged, tougher than a spore | Arterial Junction, Wave 5 |
| Shellback | Latcher with an armored front | Bronchial Fork |
| Splitter | Lunger that splits in two on death | Bronchial Fork |
| Whiptail | Lunger, sturdier and harder hitting | Gastric Chamber |
| Amoeba | Latcher, slow and very tough | Gastric Chamber |
| Rogue Cell | Latcher, hits hard | Lymph Node |
| Rogue Bot | Player-only laser drone, patrols and uses cover | Arterial Junction, Wave 3 |
| Crawler | Fast eight-legged ground drone with a short-range laser, player-only | Arterial Junction, Wave 4 |
| Grip Phage | Lunger that clings to a suit's visor and drains it until bashed off | Arterial Junction, Wave 3 |

**Elite pathogens.** Now and then a pathogen arrives mutated. An elite glows in its mutation's colour, wears a glyph floating over it, and shows a coloured ring on the motion tracker:

| Elite | Glow and glyph | What changes |
| --- | --- | --- |
| Armoured | Gold, a shield | Nearly twice the health, a coat that turns about a quarter of every hit, a little slower and bulkier |
| Swift | Cyan, chevrons | Half again as fast, a little tougher, and recovers from its attacks sooner |
| Splitting | Magenta, a split circle | Tougher, and bursts into two fast fragments when it dies |

Elites first appear in the last two waves of Arterial Junction and grow more common through the campaign and with every wave (up to about one pathogen in seven), and in Endless as the waves climb (up to one in four). Easy halves the chance and Hard raises it by 30%. Rogue Bots and Crawlers can only be armoured. Elites are worth 60–80% more score. They never appear in Capillary Junction, the Heart Valve, training or as bosses.

## Achievements

Fifty-nine achievements, worth 1,000 points in all, work like console achievements and trophies. Each has its own artwork, a tier (**bronze**, **silver**, **gold** or **platinum**) and a score. When you earn one, an **Achievement unlocked** banner pops in with the art, the trophy and the score, plays a chime and a light rumble, then folds away; several in a row queue up. In a mission it sits under the wave panel, clear of the crosshair; in menus it appears low in the centre. Earn every other achievement for the platinum, **Immune Protocol**. See [every tile](achievement-artwork.png).

Open **Achievements** from the main menu or the pause screen. The overview shows your completion ring, score and trophy count per tier, what you earned most recently and what you are closest to; tabs (or a picker on narrow screens) group the rest into Campaign, Combat, Bosses, Field ops and Mastery. Locked achievements show their art dimmed under a lock, and counting ones show a progress bar. Select one for large art, its tier, score and date earned. Two are hidden until you earn them.

| Category | Examples |
| --- | --- |
| Campaign | Secure each of the ten missions (*Clot Buster*, *Be Still, My Heart*, *Iron Stomach*, *Hear Me Out* …), finish the campaign (*The President Is Safe*), win on Hard (*House Call*) and win every mission on Hard (*Chief of Medicine*). |
| Combat | Kill milestones from *Patient Zero* to *Pandemic Over* (25,000), 1,000 critical hits, a milestone for each weapon, five kills with one rocket (*Collateral Damage*), four with one grenade, fifteen in five seconds (*Fever Pitch*), melee kills, a six-pathogen stun and 25 perfect dodges. |
| Bosses | Your first boss, then each boss's own trick: run the Thrombus Titan into a wall (*Off the Wall*), knock the Leech loose, destroy all seven Tapeworm segments, break the Macrophage's pull; defeat the Mega Virus and every boss (*Rogues' Gallery*). The Mega Nano Bot has three of its own: destroy it (*Lobotomy*), break all three shield pylons within eight seconds of the shield going up (*Short Circuit*), and destroy it without it ever damaging your suit (*Ghost in the Machine*). It does not count toward *Rogues' Gallery*. |
| Field ops | Brood nests, antibody caches, sealed gashes, tissue restored, turret kills, a co-op win, studying 12 pathogens in the Disease guide, and deploying a weapon with a skin, decal, sticker and charm. |
| Mastery | Win with every node at full integrity, with your suit at 10% or less, without deploying the turret, after a checkpoint retry, through Capillary Overtime, with each field upgrade; score 75,000 and 100,000 in one mission. |

Twenty-three **rewards** are locked until their achievement is earned. They are cosmetic only and never change how a weapon handles. The Armory's Customize tab lists them with a lock and the achievement that unlocks them. Achievement cards, the detail view and the unlock banner name the reward.

| Reward | Earned by |
| --- | --- |
| Skins: Bloodstream, Neural net (glows), Outbreak, Prismatic (holographic) | *Clot Buster*, *Mind Over Matter*, *Pandemic Over*, *Immune Protocol* |
| Finishes: Surgical steel, Presidential gold, Platinum | *Chief of Medicine*, *The President Is Safe*, *Immune Protocol* |
| Accents: Code red, Viral magenta | *House Call*, *Going Viral* |
| Stickers: Trophy, Field medic, Squad up | *Rogues' Gallery*, *Tissue Engineer*, *Squad Goals* |
| Decals: Heartbeat, Blast radius | *Vital Signs*, *Collateral Damage* |
| Boss operator emblems: Biofilm Colossus, Thrombus Titan, Capillary Leech, Tapeworm, Rogue Macrophage, Otolith Screamer, Mold Crown, Pylori Drill, Mega Nano Bot | *Giant Slayer*, *Off the Wall*, *Leech Removal*, *The Worm Has Turned*, *Indigestion*, *Final Diagnosis*, *Take a Deep Breath*, *Iron Stomach*, *Lobotomy* |

Achievements count in the campaign, Free Mode and co-op. In co-op, your own kills, hits, dodges and pickups count for you; squad events such as sealed gashes and bosses count for everyone. Hard-mode achievements need solo runs, even though co-op can be played on Hard. Mega Virus practice earns *Going Viral* but not the Neural Cortex. Progress is saved in the browser for the active operator profile, every few seconds during play and at the end of each mission.

## Operator profiles

Several players can share one computer and browser, each with their own save. The operator chip at the top right of the title screen shows who is playing; select it to open **Operators**, where you can:

- switch operator (the title screen, campaign route, best score, loadout and achievements change straight away, with no reload);
- create a **New operator** with a fresh save (up to eight per browser);
- change the active operator's **callsign** (up to 16 characters, unique on the device) and **emblem**: a helmet close-up of each co-op suit first (Vanguard, Wraith, Lifeline and Bathysphere), then fourteen pathogen portraits, plus eight boss emblems earned through achievements;
- **Delete operator**, after a confirmation that names what will be lost. The last operator cannot be deleted;
- **Back up operator** downloads the active operator's save as a small `.json` file, and **Restore from backup** adds it back as a new operator, on this browser or another device. Restoring never overwrites an existing operator; a clashing callsign gets a number. A backup holds only that operator's progress, never device settings, and the game rejects files that are not operator backups or are from a newer version.

Each operator card shows missions secured, achievements and points, best score and when they last deployed. When more than one operator uses the browser, startup asks **Who's deploying?**; on a brand-new browser it offers to name the first operator.

| Kept per operator | Shared by the device |
| --- | --- |
| Campaign checkpoint and unlocked missions, best score, Endless records, Mega Virus practice unlock, training, briefings and ability hints already seen, weapons, parts and cosmetics, best grades, Free Mode field upgrade, difficulty, co-op callsign and suit, achievements and their progress | Graphics, audio levels and mute, look sensitivity, gameplay and accessibility settings, keyboard and controller bindings |

Saves live in your browser's storage, so clearing site data erases them. Use **Back up operator** to keep a copy. A browser that saved progress before profiles existed moves that save into the first operator, named after its co-op callsign if it had one.

## Online co-op

Two or three players share all ten missions in one room, from Arterial Junction to the Mega Virus fight in Neural Cortex. On [GitHub Pages](https://corycowgill.github.io/ImmuneProtocol/) or the [co-op server's game page](https://immune-protocol-coop.onrender.com/), open **Online co-op**, enter a callsign, and choose **Create room**. Send the invite link to one or two friends. They open it, enter callsigns, and choose **Join room**. The room holds up to three players and starts when all joined players choose **Ready**, with a minimum of two.

**The squad lobby.** Once you're in a room, the miniaturization lab fills the screen with the squad on its pads and a name plate under each seat showing callsign, suit, host and ready state. The host chooses the match on the left: **Campaign** (all ten missions in order, with wave checkpoints) or **Endless** in one of six arenas, and **Easy**, **Medium** or **Hard**. Everyone else sees the host's choices. Changing them unreadies the squad, and they're locked once the squad deploys. Pick your suit on the right, and press **Ready**; the footer counts who's ready.

**Joining at any time.** A third player can join whenever a seat is free: in the lobby, at the checkpoint between missions, or in the middle of a mission, where they drop in at the insertion point with a fresh suit and the squad sees *Teammate joined*.

The free server can take about a minute to wake after 15 minutes of inactivity, and rooms are lost if the server restarts.

In the lobby, each player picks a suit: **Vanguard** (heavy assault armor), **Wraith** (stealth infiltrator), **Lifeline** (field corpsman), or **Bathysphere** (deep-dive pressure suit). Once you're in a room, the lobby becomes a full-screen miniaturization lab in a futuristic hospital: all joined players stand in their suits on the reduction pads of the shrinking machine, beside a holographic patient with the injection site marked, the injection capsule and live operator consoles. A ready player's pad lights up, and when the squad is ready the machine charges. Your teammates see your suit during missions. Suits can be changed in the lobby or at a mission checkpoint, and the browser remembers your choice.

After each mission, all players ready up at the shared checkpoint. A win unlocks the next deployment in the room, while a loss lets the squad retry the current mission. Each deployment starts with fresh suits and supplies and keeps every player's weapon loadout. The squad extracts after stabilizing Capillary Junction and earns a combined campaign report after the final boss. Campaign progress belongs to the active room.

Each suit has its own two weapons, builds, ammo, health and nano companion: its own turret to place, or its own medic drone, which mends teammates as well as you. Co-op plays at the difficulty the host picked. Co-op Endless works like solo Endless: waves never stop, there are no checkpoints, and readying up after a loss runs the arena again from wave 1. Co-op runs don't change your solo Endless records. Each player is dealt their own boosts and chooses for their own suit; the break ends early once everyone has chosen. You share the tissue nodes, the wave timer, and the mission score. Teammates see your shots, rockets, and explosions. If one suit goes down, a teammate can revive it: stand within 2.5 m of the downed suit and hold Repair (E) for 5 seconds. Letting go or stepping away resets the revive. The suit gets back up where it fell with a third of its health. A suit nobody revives returns at the next wave if a surviving teammate clears the current one. While you're down, your view follows a teammate who is still fighting, from over their shoulder; press fire or switch weapon to watch another one, and the view returns to your own suit as soon as someone starts reviving you. Press Repair (E) to call for help: your squad sees *Needs a revive* with how far away you are, and you flash on their motion tracker. Downed teammates always show on the tracker as a red cross.

**Your squad on screen.** Each teammate has a suit bar under the tissue nodes, in their suit's colour, and their name and distance stand over them in the arena. A teammate who goes down turns red in both places, with an arrow at the screen edge when they're out of view.

**Pings.** Press Z (middle click, or D-pad → on a controller) to mark what's under your crosshair for the squad: a pathogen (named, and followed until it dies), a tissue node (*Defend Arterial Core*), or a spot on the floor (*Go here*). Pings show in your suit's colour, with an arrow at the screen edge when they're out of view, and last 8 seconds. Each player has one ping at a time, so a new one replaces the last. Waves follow each other after a short countdown; the Armory is available in the lobby and at the checkpoint between missions. The game keeps a score for each player — points for the pathogens they neutralize and the tissue they repair — and shows it on screen beside the team total, in the mission report, and as campaign totals when the campaign ends. Wave-clear bonuses and turret kills count toward the team score only.

**Disconnects and leaving.** The match never stops for a dropped connection. If you lose yours, the squad plays on and your seat is held for 75 seconds: rejoin in time (reopening the invite link in the same tab works) and you drop back into your suit with the health, ammo and score you left with. While you're away your suit is out of the fight; pathogens ignore it and it takes no damage. A player who leaves, or doesn't make it back in time, takes their suit, turret and drone out of the match, and everyone else carries on. Teammates see a notice when someone drops, rejoins or leaves. A squad that shrinks keeps the campaign going, even down to a single player, but new players can only join in the lobby.

To host your own co-op server, see [Host online co-op on Render](development.md#host-online-co-op-on-render).

## Settings

Settings is available from the main menu and pause screen. All settings are saved in the browser, and **Reset to defaults** restores every one.

| Group | Options |
| --- | --- |
| Controls | Look sensitivity (mouse, touch and the right stick), invert vertical look, aim sensitivity (multiplies look speed while aiming down sights), controller look speed, hold or toggle aim, and ability hints. |
| Key bindings and controller buttons | Rebind every action (see [Controls](#controls)). |
| Video | Graphics quality (Automatic, Low, Medium, High or Ultra on desktop), brightness, field of view (55–90°; optics keep their relative zoom), resolution scale (Dynamic, or a fixed 100/85/70/50%), frame-rate limit (display rate, 144, 120, 90, 60 or 30 FPS), bloom, ambient occlusion, vignette, film grain, chromatic aberration (Medium and above), reflections and depth of field (High and Ultra), and an on-screen frame-rate counter. |
| Audio | Master, music, effects and ambience volume, and mute all audio. |
| Accessibility | Camera shake strength, damage flash strength, and reduce motion (match the system setting, or force it on or off). |

Automatic graphics quality starts from High on a desktop and gives up detail, gradually, if the graphics card cannot keep up; a quality you pick yourself keeps its detail. With Dynamic resolution, the game renders at a lower resolution when the frame rate stays below about 58 FPS at a 60 FPS target, down to 60% per axis, and sharpens again once it has headroom. The target follows the frame limit, or 60 FPS at Display rate. Phones and tablets offer Automatic, Low and High without desktop post-processing; Automatic there is Low, as sharp as the device can draw smoothly. If a heavy scene still runs slowly, try Low graphics.

## Language

The game is available in **English, Spanish (Español), German (Deutsch), French (Français), Simplified Chinese (中文（简体）), Traditional Chinese for Taiwan (中文（繁體）) and Hindi (हिन्दी)**. Choosing a language is the first thing the game asks: on your first visit, as soon as it has loaded, a **Choose your language** screen lists every language in its own script, with the one your browser uses already highlighted (Traditional Chinese for Taiwan, Hong Kong and Macau browsers, Simplified for other Chinese settings, English when the game doesn't speak your browser's language). Creating a **New operator** starts with the same screen, before the callsign and emblem.

The language belongs to the operator, so each operator on the device keeps their own and switching operator switches language. To change it later, open the operator chip on the title screen: **Language** is the first setting of the active operator. It changes at once.

Menus, the HUD and announcements, mission briefings and reports, the Armory, the Disease guide, achievements, settings and the field manual are translated. The cinematics (the studio intro, mission briefing videos and the ending) stay in English for now. Chinese and Hindi use your system's fonts for those scripts.

## Ending, credits and music

Win the Neural Cortex to finish the campaign. Before the final report, a short ending plays: the President wakes and laughs, the doctor celebrates, and a nanonaut returns from the shrink chamber, closing on "The President is safe." The credits roll after it. Both can be skipped like the briefings, and the main menu's **Credits** option replays the credits at any time.

The original soundtrack fades between **Arterial Drift** in the menu and between waves, and **Immune Response** during combat. It starts after you interact with the game. The speaker button mutes both the soundtrack and sound effects.
