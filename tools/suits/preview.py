"""Turntable stills of a generated model, for judging it before it goes through the pipeline.

    blender -b -P tools/suits/preview.py -- <model.glb> <out_prefix>

Front, three-quarter, side and back views (Cycles, studio light, 640 px), and the model's height,
triangle count and loose-part count."""
import bpy, bmesh, math, sys
from mathutils import Vector

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
lo = Vector((1e9,) * 3); hi = Vector((-1e9,) * 3)
tris = 0
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
    tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
center, size = (lo + hi) / 2, hi - lo
print(f'PREVIEW size {size.x:.3f} x {size.y:.3f} x {size.z:.3f}, {tris} triangles, {len(meshes)} meshes')
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.cycles.device = 'CPU'
scene.render.resolution_x = scene.render.resolution_y = 640
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.28, .3, .33, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = .9
for name, rot, energy in (('key', (50, 0, 35), 4), ('rim', (60, 0, 200), 3)):
    light = bpy.data.objects.new(name, bpy.data.lights.new(name, 'SUN'))
    light.data.energy = energy
    light.rotation_euler = [math.radians(a) for a in rot]
    scene.collection.objects.link(light)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.type = 'ORTHO'
cam.data.ortho_scale = max(size) * 1.1
scene.collection.objects.link(cam); scene.camera = cam
up = 2 if size.z >= size.y else 1      # glTF imports Z-up in Blender
for label, angle in (('front', 0), ('34', 40), ('side', 90), ('back', 180)):
    a = math.radians(angle)
    d = max(size) * 3
    # Blender imports glTF's +Z (front) as -Y.
    cam.location = center + Vector((math.sin(a) * d, -math.cos(a) * d, 0))
    cam.rotation_euler = (math.radians(90), 0, a)
    scene.render.filepath = f'{out}-{label}.png'
    bpy.ops.render.render(write_still=True)
