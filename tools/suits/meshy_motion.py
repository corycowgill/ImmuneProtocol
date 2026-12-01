"""Turns Meshy library animations into the joint-position takes the suit build retargets.

    blender -b -P tools/suits/meshy_motion.py -- <meshy-anim.glb> <Action=Clip[@travel]> [...]

@travel scales the take's ground travel (0.35 keeps a third of it): Meshy's blown-back death
carries the body 4.6 m, too far for a corpse that should lie where it fell.

Meshy's clips ride on its own rig (Mixamo bone names; meshy_anim.py fetches them). retarget.py
reads Kimodo's SOMA takes: per-frame joint positions (y up, z forward, x to the character's left)
in tools/nanonaut/motion/<Clip>.npz. This samples each action's joints frame by frame at 30 fps
and writes the same layout, so the clip lands on every suit's own skeleton exactly as the Kimodo
clips do. Meshy's hands carry the thumb and middle finger only: the index, ring and pinky follow
the middle finger, spaced across the palm. The eyes (used only for the head's twist) sit either
side of the head along its own left axis."""
import bpy, os, sys
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
SOURCE, PAIRS = argv[0], [a.split('=') for a in argv[1:]]
PAIRS = [(a, c.split('@')[0], float(c.split('@')[1]) if '@' in c else 1.0) for a, c in PAIRS]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'nanonaut', 'motion')
FPS = 30

# SOMA joint index <- Mixamo bone (its head), per side (retarget.py K, FINGER_BASE).
BODY = {0: 'Hips', 1: 'Spine', 2: 'Spine1', 3: 'Spine2', 4: 'Neck', 6: 'Head', 7: 'HeadTop_End'}
SIDE = {0: 'Shoulder', 1: 'Arm', 2: 'ForeArm', 3: 'Hand'}  # + 11 (left) / + 39 (right)
LEG = {0: 'UpLeg', 1: 'Leg', 2: 'Foot', 3: 'ToeBase', 4: 'Toe_End'}  # + 67 (left) / + 72 (right)


def bone_heads(arm):
    mw = arm.matrix_world
    return {pb.name.split(':')[-1]: np.array(mw @ pb.head) for pb in arm.pose.bones}, \
           {pb.name.split(':')[-1]: np.array((mw.to_3x3() @ pb.matrix.to_3x3()).col[0]) for pb in arm.pose.bones}


def frame_joints(arm):
    p, xaxis = bone_heads(arm)
    j = np.zeros((77, 3))
    for k, n in BODY.items():
        j[k] = p[n]
    j[5] = (p['Neck'] + p['Head']) / 2
    # Eyes: either side of the head, a little forward of it.
    head, top = p['Head'], p['HeadTop_End']
    fwd = p['headfront'] - head if 'headfront' in p else np.array([0, -1, 0.])
    up = (top - head) / np.linalg.norm(top - head)
    left = np.cross(up, fwd / np.linalg.norm(fwd))  # facing -Y with Z up: +X is the character's left
    left /= np.linalg.norm(left)
    eyes = head + up * .08 + fwd / np.linalg.norm(fwd) * .09
    j[9], j[10] = eyes + left * .032, eyes - left * .032
    for side, arm_base, leg_base in (('Left', 11, 67), ('Right', 39, 72)):
        for k, n in SIDE.items():
            j[arm_base + k] = p[side + n]
        for k, n in LEG.items():
            j[leg_base + k] = p[side + n]
        hand = p[side + 'Hand']
        # Thumb: slots 0..3 (retarget THUMB_SLOT) at base + 4 = 15 / 43.
        tb = arm_base + 4
        for s in range(4):
            j[tb + s] = p[f'{side}HandThumb{s + 1}']
        mid = [(hand + p[f'{side}HandMiddle1']) / 2] + [p[f'{side}HandMiddle{s}'] for s in (1, 2, 3, 4)]
        # Across the palm, from the middle finger toward the thumb side (index) and away (ring, pinky).
        along = p[f'{side}HandMiddle1'] - hand
        across = p[f'{side}HandThumb1'] - p[f'{side}HandMiddle1']
        across -= along * (across @ along) / (along @ along)
        across = across / (np.linalg.norm(across) + 1e-9) * .022
        for finger, base, k in (('Index', 19, 1), ('Middle', 24, 0), ('Ring', 29, -1), ('Pinky', 34, -2)):
            b = base + (28 if side == 'Right' else 0)
            for s in range(5):
                j[b + s] = mid[s] + across * k * (1 if s else .8) - along * (.08 * abs(k) if s == 4 and k == -2 else 0)
    return j


def to_kimodo(p):
    """Blender (x left, -y forward, z up) to Kimodo (x left, y up, z forward)."""
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    arm = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
    arm.animation_data_create()
    scene = bpy.context.scene
    for action_name, clip, travel in PAIRS:
        action = bpy.data.actions[action_name]
        arm.animation_data.action = action
        start, end = action.frame_range
        frames = []
        t = start
        # The glTF importer keys at the scene rate; sample at 30 fps of the clip's own time.
        step = scene.render.fps / FPS
        while t <= end + 1e-6:
            scene.frame_set(int(t), subframe=t - int(t))
            frames.append(frame_joints(arm))
            t += step
        pj = to_kimodo(np.array(frames))
        if travel != 1:
            # The hips' ground path, shortened: every joint moves with it.
            path = pj[:, 0, [0, 2]] - pj[0, 0, [0, 2]]
            pj[:, :, [0, 2]] -= (1 - travel) * path[:, None, :]
        root = pj[:, 0].copy()
        root[:, 1] = 0
        # Foot contacts: the ankle near its lowest and barely moving.
        contacts = np.zeros((len(pj), 6), np.float32)
        for col, ankle in ((0, 69), (3, 74)):
            h = pj[:, ankle, 1]
            v = np.r_[0, np.linalg.norm(np.diff(pj[:, ankle], axis=0), axis=-1)] * FPS
            contacts[:, col:col + 3] = ((h < h.min() + .04) & (v < .35))[:, None]
        np.savez(os.path.join(OUT, clip + '.npz'), posed_joints=pj.astype(np.float32), smooth_root_pos=root.astype(np.float32),
                 root_positions=root.astype(np.float32), foot_contacts=contacts)
        print('[meshy_motion]', action_name, '->', clip, len(pj), 'frames', f'{len(pj) / FPS:.2f}s', flush=True)


main()
