"""Motion capture-quality clips for the Nanonaut from NVIDIA's Kimodo text-to-motion model
(nvidia/Kimodo-SOMA-RP-v1.2, trained on 700 hours of optical motion capture), run on a Hugging
Face ZeroGPU Space with the logged-in account (hf auth login).

    python tools/nanonaut/motion.py [clip ...] [--force]   -> tools/nanonaut/motion/<clip>.npz

Each NPZ holds Kimodo's SOMA skeleton (77 joints, Y up, +Z forward, metres, 30 fps):
posed_joints [T, 77, 3], global_rot_mats, foot_contacts and the root path. build_nanonaut.py
retargets them onto the Nanonaut's skeleton by joint positions. The prompts describe a soldier
holding a rifle so the body carries its weight like one; the hands are put back on the carbine by
IK in the build. manifest.json records each clip's prompt, seed and duration."""
import json, os, shutil, sys, time
from gradio_client import Client
from huggingface_hub import get_token

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'motion')
SPACE = os.environ.get('KIMODO_SPACE', 'hugging-apps/kimodo-motion')
# clip: (prompt, seconds, seed). WANT: the direction a clip should travel (x left, z forward); for
# those, several seeds are tried and the take that travels closest to it without turning is kept.
WANT = {'DashF': (0, 1), 'DashB': (0, -1), 'DashL': (1, 0), 'DashR': (-1, 0), 'Sprint': (0, 1), 'RunL': (1, 0), 'RunR': (-1, 0), 'RunBack': (0, -1), 'Slide': (0, 1), 'Vault': (0, 1), 'StrafeL': (1, 0), 'StrafeR': (-1, 0), 'DodgeL': (1, 0), 'DodgeR': (-1, 0), 'Walk': (0, 1), 'WalkBack': (0, -1), 'Run': (0, 1)}
TRIES = int(os.environ.get('TRIES', 8))
CLIPS = {
    'Stand': ('A soldier stands still in a ready combat stance holding a rifle at the shoulder, feet apart, knees slightly bent, shifting weight slightly.', 4, 11),
    'Walk': ('A soldier walks forward at a steady tactical pace, aiming a rifle forward down the sights.', 4, 7),
    'WalkBack': ('A soldier walks backward slowly and steadily, aiming a rifle forward.', 4, 5),
    'StrafeL': ('A soldier walks sideways to his left, stepping sideways without turning, chest and rifle facing straight ahead the whole time.', 4, 3),
    'StrafeR': ('A soldier walks sideways to his right, stepping sideways without turning, chest and rifle facing straight ahead the whole time.', 4, 3),
    'Run': ('A soldier runs forward fast holding a rifle across his chest.', 4, 9),
    'Crouch': ('A soldier kneels down on his right knee and stays kneeling, aiming a rifle forward.', 4, 4),
    'CrouchWalk': ('A soldier moves forward slowly in a low crouch, knees deeply bent, holding a rifle.', 4, 6),
    'DodgeL': ('A soldier quickly dives sideways to his left, lands and comes up crouched.', 2, 8),
    'DodgeR': ('A soldier quickly dives and rolls to his right, then comes up crouched.', 2, 8),
    'Stagger': ('A soldier is hit hard in the chest, flinches and staggers one step backward, then recovers.', 2, 2),
    'DeathBack': ('A soldier is shot, his knees buckle and he collapses backward onto the ground and lies still.', 3, 12),
    # Upper body: the carbine is placed from these hands in the build (grip in the right, barrel toward the left).
    'Aim': ('A soldier stands still aiming a rifle at shoulder height, both hands on the rifle, looking down the sights, breathing steadily.', 4, 21),
    'LowReady': ('A soldier stands holding a rifle at low ready across his chest with both hands, muzzle pointed down, scanning left and right.', 4, 22),
    'Cover': ('A soldier crouches low behind cover holding his rifle upright close to his chest with both hands, ducking his head.', 4, 23),
    'Reload': ('A soldier standing holds his rifle with his right hand, removes the magazine with his left hand, inserts a new magazine and pulls the charging handle, then aims again.', 3, 24),
    'Fire': ('A soldier stands firing a rifle in short controlled bursts, the rifle kicking against his shoulder, both hands on the rifle.', 3, 25),
    # Lobby idle: relaxed, rifle held low across the body, as in other multiplayer games' lobbies.
    'AtEase': ('A relaxed soldier stands waiting with his rifle held at low ready, angled down toward the floor in front of him, '
               'both hands on the rifle, shifting his weight.', 6, 31),
    'DeathFront': ('A soldier is shot in the back, stumbles forward and falls face down onto the ground and lies still.', 3, 12),
    # The suit's moves (abilities.mjs), for the players' bodies: the game drives each from its event
    # or state (the jump is scrubbed through by the suit's own airtime).
    'Jump': ('A soldier holding a rifle across his chest with both hands bends his knees, jumps straight up, tucks his legs in the air, '
             'and lands on both feet, absorbing the landing with bent knees, then stands ready.', 2.2, 41),
    'Slide': ('A soldier sprinting forward with a rifle drops into a baseball slide on his left hip, legs out in front, '
              'rifle held across his chest, slides along the ground and comes up into a crouch.', 2.2, 43),
    'Mantle': ('A soldier climbs up onto a chest-high ledge in front of him, hands on top of the ledge, pulls himself up, '
               'swings a knee onto it and stands up on top.', 2.6, 45),
    'Vault': ('A soldier runs at a waist-high wall, plants his left hand on it and vaults over it sideways, '
              'landing on his feet on the other side and running on, holding a rifle in his right hand.', 2.0, 47),
    # Locomotion at the game's pace (a run is 6.9 m/s, a sprint 10.8): the walks and the jog above are
    # far slower, and played fast enough they churn. Sideways and backward runs keep the chest and
    # rifle facing ahead, as the game's strafing does.
    'Sprint': ('A soldier sprints forward at full speed, rifle held low in his right hand, left arm pumping hard, leaning forward, long powerful strides.', 3, 61),
    'RunL': ('A soldier runs fast sideways to his left with quick crossover side steps, chest and rifle facing straight ahead the whole time.', 3, 62),
    'RunR': ('A soldier runs fast sideways to his right with quick crossover side steps, chest and rifle facing straight ahead the whole time.', 3, 63),
    'RunBack': ('A soldier runs backward quickly with short fast steps, chest and rifle facing forward, aiming ahead.', 3, 64),
    # The suit's dash (a 0.2 s thruster burst): one explosive lunge step, the body low and leaning
    # into it, and a recovery; and the pivot steps of a turn on the spot.
    'DashF': ('A soldier holding a rifle at the ready bursts forward with two fast explosive steps, body low and driving forward, and stops.', 1.2, 81),
    'DashB': ('A soldier holding a rifle at the ready makes one explosive hop backward, body low, then recovers to a ready stance facing forward.', 1.2, 72),
    'DashL': ('A soldier holding a rifle at the ready makes one explosive side lunge to his left, pushing off his right foot, body low, then recovers, still facing forward.', 1.2, 73),
    'DashR': ('A soldier holding a rifle at the ready makes one explosive side lunge to his right, pushing off his left foot, body low, then recovers, still facing forward.', 1.2, 74),
    'TurnL': ('A soldier standing at the ready with a rifle turns ninety degrees to his left in place with two small pivot steps.', 1.2, 75),
    'TurnR': ('A soldier standing at the ready with a rifle turns ninety degrees to his right in place with two small pivot steps.', 1.2, 76),
    'Bash': ('A soldier holding a rifle with both hands steps forward and strikes hard with the butt of the rifle in a quick melee blow, '
             'then pulls back to a ready stance.', 1.4, 49),
    'Throw': ('A soldier holding a rifle in his right hand throws a grenade overhand with his left hand, stepping into the throw, '
              'then brings his left hand back to the rifle.', 1.6, 51),
}


def take_score(npz, want):
    """How far a take strays from the intended travel direction (radians), plus how much it turns."""
    import math
    import numpy as np
    if not want:
        return 0.0
    d = np.load(npz)
    r, pj = d['root_positions'], d['posed_joints']
    travel = r[-1] - r[0]
    off = abs(math.atan2(travel[0] * want[1] - travel[2] * want[0], travel[0] * want[0] + travel[2] * want[1]))
    hips = pj[:, 67] - pj[:, 72]
    face = np.unwrap(np.arctan2(-hips[:, 2], hips[:, 0]))
    # A right-handed rifle hold: the left hand leads the right along the facing direction.
    forward = np.stack([-hips[:, 2], np.zeros(len(hips)), hips[:, 0]], 1)
    forward /= np.linalg.norm(forward, axis=1, keepdims=True)
    lead = pj[:, 14] - pj[:, 42]
    hand = float(np.mean(np.einsum('ij,ij->i', lead, forward)) / max(1e-6, np.mean(np.linalg.norm(lead, axis=1))))
    return off + .5 * float(np.ptp(face)) + 2 * max(0, .5 - hand)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    force = '--force' in sys.argv
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
    # In a cloud session the network proxy adds the account's token to requests for the Space's
    # host, so no token is sent from here (an HF_TOKEN placeholder would be taken as the token and
    # the run would fall back to the small anonymous ZeroGPU quota): run with HF_TOKEN unset.
    client = Client(SPACE, token=get_token(), httpx_kwargs={'timeout': 600})
    for name in args or CLIPS:
        prompt, seconds, seed = CLIPS[name]
        path = os.path.join(OUT, name + '.npz')
        entry = {'prompt': prompt, 'seconds': seconds, 'seed': seed, 'model': 'nvidia/Kimodo-SOMA-RP', 'space': SPACE}
        if os.path.exists(path) and not force and all(manifest.get(name, {}).get(k) == v for k, v in entry.items()):
            print('cached', name, flush=True)
            continue
        best = None
        for take in range(TRIES if name in WANT else 1):
            for attempt in range(3):
                try:
                    _, files, info = client.predict(prompt, float(seconds), None, seed + take * 101, 100, 2.0, 2.0, True, api_name='/generate')
                    break
                except Exception as error:  # ZeroGPU queues can drop a request; try again
                    print('retry', name, error, flush=True)
                    time.sleep(5)
            else:
                raise SystemExit('Kimodo failed for ' + name)
            npz = next(f for f in files if f.endswith('.npz'))
            score = take_score(npz, WANT.get(name))
            print(f'  {name} seed {seed + take * 101}: score {score:.2f}', flush=True)
            if best is None or score < best[0]:
                best = (score, npz, seed + take * 101, info)
        score, npz, entry['chosen_seed'], info = best
        shutil.copy(npz, path)
        manifest[name] = {**entry, 'info': info}
        json.dump(manifest, open(manifest_path, 'w'), indent=1)
        print('wrote', name, info, flush=True)


if __name__ == '__main__':
    main()
