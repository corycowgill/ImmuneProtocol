"""Renders a weapon body as built by build_weapons.py (no export), as the input views for an AI
rebuild (tools/weapons/ai_body.py): left, right, top and three-quarter, on a neutral backdrop,
in the kit's role colours. Engraved lettering is left off (image-to-3D turns small text to noise).

    blender -b -P tools/weapons/concept_views.py -- <weapon> <out_dir>
"""
import math, os, sys
import bpy
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weapons as bw  # noqa: E402

# No lettering: the text cutters are moved far off the weapon, so they cut nothing.
_text = bw.cutter_text
bw.cutter_text = lambda text, position, size, *a, **k: _text(text, (position[0] + 50, position[1], position[2]), size, *a, **k)

weapon, out = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bw.WEAPONS[weapon]()
nodes, parts = bw.finish(weapon)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 64
scene.cycles.device = 'CPU'
scene.render.resolution_x, scene.render.resolution_y = 1400, 700
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('studio'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (.72, .73, .75, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = .5
scene.world = world
# Plain role colours: tan polymer shell, dark receiver, steel.
colors = {'shell': (.55, .48, .38), 'steel': (.35, .36, .38), 'dark': (.06, .065, .07), 'edge': (.25, .26, .27),
          'rubber': (.03, .03, .03), 'accent': (.1, .8, .5), 'cellGlass': (.2, .5, .4), 'glass': (.2, .3, .3),
          'shellCasing': (.5, .1, .1), 'brass': (.7, .5, .2)}
for m in bpy.data.materials:
    if m.use_nodes and 'Principled BSDF' in m.node_tree.nodes:
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*colors.get(m.name, (.3, .3, .3)), 1)
        b.inputs['Metallic'].default_value = .8 if m.name in ('steel', 'edge', 'brass') else 0
        b.inputs['Roughness'].default_value = .45
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
lo = Vector([min((o.matrix_world @ Vector(c))[i] for o in meshes for c in o.bound_box) for i in range(3)])
hi = Vector([max((o.matrix_world @ Vector(c))[i] for o in meshes for c in o.bound_box) for i in range(3)])
center, size = (lo + hi) / 2, (hi - lo).length
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam
for light_dir, energy in ((Vector((-1, -1, 2)), 40), (Vector((1, 1, 1)), 20), (Vector((0, 1, -1)), 10)):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'AREA')); l.data.energy = energy; l.data.size = 2
    l.location = center + light_dir.normalized() * 1.5; l.rotation_euler = (center - l.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(l)
# Game -x (the left side) is Blender -x; the muzzle (game -z) is Blender +y.
for name, direction in (('left', Vector((-1, 0, 0))), ('right', Vector((1, 0, 0))), ('top', Vector((0, .0001, 1))),
                        ('34', Vector((-1, .9, .5)))):
    cam.data.type = 'PERSP' if name == '34' else 'ORTHO'
    cam.data.ortho_scale = size * 1.05
    cam.data.lens = 50
    cam.location = center + direction.normalized() * size * 1.8
    # The top view lies along the frame like the side views (the muzzle to the left).
    cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
    if name == 'top':
        cam.rotation_euler = (0, 0, -math.pi / 2)  # looking straight down, rolled so the gun lies across the frame
    scene.render.filepath = os.path.join(out, f'{weapon}-{name}.png')
    bpy.ops.render.render(write_still=True)
print('VIEWS', weapon, [round(v, 3) for v in lo], [round(v, 3) for v in hi])
