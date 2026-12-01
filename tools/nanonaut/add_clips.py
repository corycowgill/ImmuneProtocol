"""Adds new motion-capture clips to a rigged suit that is already built, without rebuilding it.

    blender -b -P tools/nanonaut/add_clips.py -- <plain.glb> <out_anims.glb> <Clip,Clip,...>

The full build (build_nanonaut.py) needs the auto-rigger's work files; adding a clip does not.
This imports the shipped suit (decompressed by tools/suits/refine.mjs decode), puts the build's
controls on its existing skeleton (the support hand's IK to the weapon bone's handguard, the legs'
IK to the mocap ankles), and authors the named clips exactly as the build does (build_nanonaut.py
author(): joint-position retargeting, the grip, grounding). It writes the skeleton and its clips to
<out_anims.glb>; tools/nanonaut/merge_clips.mjs copies the new clips into the shipped suit, so its
mesh, maps, skin and existing clips stay byte for byte as they were."""
import bpy, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
SOURCE, OUT, NAMES = argv[0], argv[1], argv[2].split(',')
os.environ['CLIPS'] = ','.join(NAMES)
# build_nanonaut writes its clip report under its CHARACTER's name: keep the shipped reports intact.
os.environ['CHARACTER'] = 'add_clips'
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_nanonaut as bn   # noqa: E402  (its main() only runs as a script)

# How each new clip is authored (build_nanonaut.CLIPS's fields): none loops; the jump, mantle and
# vault keep their root's travel (the game drops what it moves itself); the throw frees the left hand.
NEW = {
    'Jump': dict(loop=False, in_place=True), 'Slide': dict(loop=False, in_place=True),
    'Mantle': dict(loop=False, in_place=True, free_hands=True), 'Vault': dict(loop=False, in_place=True, free_hands=True),
    'Bash': dict(loop=False, in_place=True), 'Throw': dict(loop=False, in_place=True, free_hands=True),
    # The game-pace runs (the legs only are used in the game, the upper body keeps its own layer).
    'Sprint': dict(loop=True, cycle=(.5, .95)), 'RunBack': dict(loop=True, cycle=(.5, 1.1)),
    'RunR': dict(loop=True, cycle=(.5, 1.1)), 'RunL': dict(loop=True, cycle=(.5, 1.1), mirror_of='RunR'),
    # The dash's lunge (legs only in the game, scrubbed through its burst).
    'DashF': dict(loop=False, in_place=True), 'DashB': dict(loop=False, in_place=True),
    'DashL': dict(loop=False, in_place=True), 'DashR': dict(loop=False, in_place=True, mirror_of='DashL'),
    # From Meshy's animation library (tools/suits/meshy_anim.py, meshy_motion.py): motion-captured
    # deaths, hit reactions, reloads and traversal. Its hands are its own (no rifle to grip).
    'MDeathBack': dict(loop=False, in_place=False, free_hands=True), 'MDeathFront': dict(loop=False, in_place=False, free_hands=True),
    'MDeathBlown': dict(loop=False, in_place=False, free_hands=True),
    'MHitGunshot': dict(loop=False, in_place=True, free_hands=True), 'MHit': dict(loop=False, in_place=True, free_hands=True),
    'MReload': dict(loop=False, in_place=True, free_hands=True), 'MReloadKneel': dict(loop=False, in_place=True, free_hands=True),
    'MVault': dict(loop=False, in_place=True, free_hands=True), 'MSlide': dict(loop=False, in_place=True, free_hands=True),
    'MRoll': dict(loop=False, in_place=True, free_hands=True),
}


# A take that came out badly in one direction is replaced by the good opposite take, mirrored
# (only the legs of these clips are played, so the rifle changing hands does not matter).
_source = bn.retarget.source


def source(motion_dir, name, partner=None):
    other = NEW.get(name, {}).get('mirror_of')
    if other:
        path, _, hand = _source(motion_dir, other)
        return path, True, None if hand is None else -hand
    return _source(motion_dir, name, partner)


bn.retarget.source = source


def log(*args):
    print('[add_clips]', *args, flush=True)


def controls(rig, support):
    """build_nanonaut.add_controls for a skeleton that already has its root and weapon bones."""
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    eb = rig.data.edit_bones
    wm = eb['weapon'].matrix.copy()
    wrist_local, hand_rot = support
    ik = eb.new('ik_hand_L')
    wrist = wm @ Vector(wrist_local)
    ik.head, ik.tail = wrist, wrist + Vector((0, .08, 0))
    m = (wm.to_3x3() @ hand_rot).to_4x4()
    m.translation = wrist
    ik.matrix = m
    ik.parent = eb['weapon']
    ik.use_deform = False
    pole = eb.new('pole_elbow_L')
    elbow = eb['LeftForeArm'].head
    pole.head, pole.tail = elbow + Vector((.25, .5, -.35)), elbow + Vector((.25, .6, -.35))
    pole.parent = eb['Spine2']
    pole.use_deform = False
    root = eb['root'] if 'root' in eb else None
    for s in ('Left', 'Right'):
        foot = eb[s + 'Foot']
        f = eb.new('ik_foot_' + s)
        f.head, f.tail, f.roll = foot.head.copy(), foot.tail.copy(), foot.roll
        f.parent = root
        f.use_deform = False
        knee = eb[s + 'Leg'].head
        k = eb.new('pole_knee_' + s)
        k.head, k.tail = knee + Vector((0, -.6, 0)), knee + Vector((0, -.7, 0))
        k.parent = f
        k.use_deform = False
    bpy.ops.object.mode_set(mode='POSE')
    bn.reset_pose(rig)
    pbs = rig.pose.bones
    for s in ('Left', 'Right'):
        c = pbs[s + 'Leg'].constraints.new('IK')
        c.target, c.subtarget, c.pole_target, c.pole_subtarget, c.chain_count = rig, 'ik_foot_' + s, rig, 'pole_knee_' + s, 2
        c.name = 'leg_ik'
        c = pbs[s + 'Foot'].constraints.new('COPY_ROTATION')
        c.target, c.subtarget, c.name = rig, 'ik_foot_' + s, 'foot_ik'
    c = pbs['LeftForeArm'].constraints.new('IK')
    c.target, c.subtarget, c.pole_target, c.pole_subtarget, c.chain_count = rig, 'ik_hand_L', rig, 'pole_elbow_L', 2
    c.name = 'arm_ik'
    c = pbs['LeftHand'].constraints.new('COPY_ROTATION')
    c.target, c.subtarget, c.name = rig, 'ik_hand_L', 'hand_ik'
    bpy.ops.object.mode_set(mode='OBJECT')
    bn.calibrate_poles(rig)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = bn.FPS
    bpy.ops.import_scene.gltf(filepath=SOURCE, bone_heuristic='BLENDER')
    rig = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
    for name in NEW:
        bn.CLIPS[name] = NEW[name]
    for name in NAMES:
        if not os.path.exists(os.path.join(bn.MOTION, name + '.npz')):
            log('no motion for', name, '- skipped')
    existing = {a.name for a in bpy.data.actions}
    rig.animation_data_create()
    rig.animation_data.action = None
    bn.reset_pose(rig)
    _, support = bn.grip_from_mocap(rig)
    controls(rig, support)
    bn.author(rig)
    new = [a for a in bpy.data.actions if a.name not in existing]
    log('authored', [a.name for a in new])
    # Only the skeleton and the new clips go out.
    for a in list(bpy.data.actions):
        if a.name in existing:
            bpy.data.actions.remove(a)
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True)
    for child in rig.children:
        child.select_set(False)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
                              export_skins=False, export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True,
                              export_frame_step=1, export_optimize_animation_size=True, export_anim_single_armature=True,
                              export_reset_pose_bones=True, export_def_bones=False, export_materials='NONE')
    log('wrote', OUT, os.path.getsize(OUT))


main()
