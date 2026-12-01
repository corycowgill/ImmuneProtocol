"""Renders a procedural weapon part (tools/weapons/parts/<slot-id>-ref.json) in a three-quarter view from
the rear left, as the starting picture for its AI re-render (FLUX.1 Kontext keeps the shape and view).

    blender -b -P tools/weapons/part_views.py -- <slot-id> <out.png>
"""
import json, os, sys
import bpy, numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
part, out = sys.argv[sys.argv.index('--') + 1:][:2]
ref = json.load(open(os.path.join(HERE, 'parts', part + '-ref.json')))
tri = np.array(ref['tris'], np.float64).reshape(-1, 3)
tri = np.stack([tri[:, 0], -tri[:, 2], tri[:, 1]], -1)
glass = ref['glass']
bpy.ops.wm.read_factory_settings(use_empty=True)
mesh = bpy.data.meshes.new(part)
mesh.from_pydata([tuple(v) for v in tri], [], [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(tri) // 3)])
obj = bpy.data.objects.new(part, mesh)
bpy.context.scene.collection.objects.link(obj)
for name, colour, rough, metal in (('body', (.05, .055, .06), .4, .7), ('glass', (.25, .45, .45), .05, 0)):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*colour, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    mesh.materials.append(m)
for poly, g in zip(mesh.polygons, glass):
    poly.material_index = 1 if g else 0
scene = bpy.context.scene
scene.render.engine = 'CYCLES'; scene.cycles.samples = 48; scene.cycles.device = 'CPU'
scene.render.resolution_x = scene.render.resolution_y = 1024
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('w'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (.9, .9, .9, 1); scene.world = world
lo, hi = tri.min(0), tri.max(0)
center, size = Vector(((lo + hi) / 2).tolist()), float(np.linalg.norm(hi - lo))
cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); scene.collection.objects.link(cam); scene.camera = cam
cam.data.lens = 60
# Rear left, a little above: the game's -x side, from the stock end (Blender -y is the stock).
cam.location = center + Vector((-1, -1.1, .7)).normalized() * size * 2.4
cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
for d, e in ((Vector((-1, -1, 2)), 25), (Vector((1, 1, 1)), 12)):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'AREA')); l.data.energy = e * size * 4; l.data.size = size * 2
    l.location = center + d.normalized() * size * 2; l.rotation_euler = (center - l.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(l)
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
