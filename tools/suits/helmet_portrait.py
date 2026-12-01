"""Renders a suit's profile avatar (dist/assets/suits/helmets/<suit>.webp): a three-quarter close-up
of the helmet from its full-detail Meshy model, 640 px, on a transparent background.

    blender -b -P tools/suits/helmet_portrait.py -- <suit-meshy.glb> <out.png>
"""
import bpy, math, sys
from mathutils import Vector

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
height = hi.z - lo.z
# The helmet: the top seventh of the figure, its centre a little forward of the body's.
head = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2 - .02 * height, hi.z - .085 * height))
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 96
scene.cycles.device = 'CPU'
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = 640
scene.view_settings.view_transform = 'Standard'
scene.view_settings.look = 'None'
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam)
cam.data.lens = 85
yaw = math.radians(28)
dist = .5 * height
cam.location = head + Vector((math.sin(yaw) * dist, -math.cos(yaw) * dist, .04 * height))
cam.rotation_euler = (head - cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.camera = cam
def light(name, energy, loc, size, color=(1, 1, 1)):
    l = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA'))
    l.data.energy, l.data.size, l.data.color = energy, size, color
    l.location = head + Vector(loc)
    l.rotation_euler = (head - l.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(l)
light('key', 45, (.9, -1.1, .7), .8)
light('fill', 12, (-1.2, -.8, .1), 1.2, (.85, .9, 1))
light('rim', 50, (-.4, 1.2, .6), .6, (1, .95, .9))
world = bpy.data.worlds.new('w'); scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (.06, .065, .07, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = .35
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print('PORTRAIT', out)
