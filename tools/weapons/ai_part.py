"""Fits an AI-generated weapon attachment (tools/weapons/ai_part_generate.py) to the part it replaces.

    GLTFPACK=<gltfpack> blender -b -P tools/weapons/ai_part.py -- <slot-id> <ai.glb> <out.glb> [triangles]

The reference is the procedural part as the game builds it for the carbine (tools/weapons/parts/
<slot-id>-ref.json: its triangles in the part group's own space, game coordinates, x across, y up,
-z toward the muzzle; dumped from dist/carbine.mjs). The AI mesh is turned to whichever of the 24
axis orientations lies closest to that reference and stretched to its bounds, so it sits on the same
mount, around the same sight line or bore. Each face takes a material role the weapon kit knows:
glass where the reference has its glass (the window or lens: the kit's glass is see-through, and the
lit reticle stays the game's own), otherwise from the AI model's own colour: near-black anodising is
`dark`, bright bare metal `edge`, strong colour `accent`, the rest `steel`. The kit then recolours
every role with the weapon's finish and accent, as it does the hand-modelled parts.
"""
import math
import json
import os
import shutil
import subprocess
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

HERE = os.path.dirname(os.path.abspath(__file__))
args = sys.argv[sys.argv.index('--') + 1:]
part, source, out = args[:3]
budget = int(args[3]) if len(args) > 3 else (14000 if part.startswith('optic') else 7000)


def log(*a):
    print('[ai_part:%s]' % part, *a, flush=True)


def to_b(p):
    """Game (x, y, z) to Blender (x, -z, y): glTF export with +Y up maps it back."""
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


# The reference part.
ref = json.load(open(os.path.join(HERE, 'parts', part + '-ref.json')))
tri = to_b(np.array(ref['tris'], np.float64).reshape(-1, 3, 3))
glass = np.array(ref['glass'], bool)
ref_tree = BVHTree.FromPolygons([tuple(v) for v in tri.reshape(-1, 3)], [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(tri))])
ref_points = tri.reshape(-1, 3)
lo, hi = ref_points.min(0), ref_points.max(0)
log('reference', len(tri), 'triangles,', int(glass.sum()), 'glass; size (mm)', ((hi - lo) * 1000).round(1))

# The AI mesh, joined.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for m in meshes:
    m.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
ai = bpy.context.view_layer.objects.active
ai.parent = None
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# Its base colour, sampled per face at the face's UV centre, before anything changes the mesh.
image = None
for slot in ai.material_slots:
    nt = slot.material and slot.material.node_tree
    if not nt:
        continue
    for link in nt.links:
        if link.to_socket.name == 'Base Color' and link.from_node.type == 'TEX_IMAGE':
            image = link.from_node.image
w, h = image.size
pixels = np.empty(w * h * 4, np.float32)
image.pixels.foreach_get(pixels)
pixels = pixels.reshape(h, w, 4)[..., :3]
uv = ai.data.uv_layers.active.data
colour_of = {}
for poly in ai.data.polygons:
    u = np.mean([uv[i].uv[0] for i in poly.loop_indices]) % 1
    v = np.mean([uv[i].uv[1] for i in poly.loop_indices]) % 1
    colour_of[poly.index] = pixels[min(h - 1, int(v * h)), min(w - 1, int(u * w))]
ai['colours'] = 1
verts = np.array([v.co[:] for v in ai.data.vertices])


def fit(points, rotation):
    p = points @ rotation.T
    plo, phi = p.min(0), p.max(0)
    return lo + (p - plo) / np.maximum(phi - plo, 1e-9) * (hi - lo)


rotations = []
for perm in [(0, 1, 2), (0, 2, 1), (1, 0, 2), (1, 2, 0), (2, 0, 1), (2, 1, 0)]:
    for signs in [(a, b, c) for a in (1, -1) for b in (1, -1) for c in (1, -1)]:
        r = np.zeros((3, 3))
        for row, (col, sign) in enumerate(zip(perm, signs)):
            r[row, col] = sign
        if np.linalg.det(r) > 0:
            rotations.append(r)
# A muzzle device always lies along its bore: only the turns that put the AI mesh's longest axis along
# the barrel (Blender Y, the game's z) are tried, so the search only settles which end faces forward.
if part.startswith('muzzle'):
    longest = int(np.argmax(verts.max(0) - verts.min(0)))
    rotations = [r for r in rotations if abs(r[1, longest]) == 1]
rng = np.random.default_rng(1)
sample = verts[rng.choice(len(verts), min(3000, len(verts)), replace=False)]
ref_sample = ref_points[rng.choice(len(ref_points), min(3000, len(ref_points)), replace=False)]
best = None
for r in rotations:
    p = fit(sample, r)
    there = np.mean([ref_tree.find_nearest(Vector(x))[3] for x in p])
    kd = KDTree(len(p))
    for i, x in enumerate(p):
        kd.insert(Vector(x), i)
    kd.balance()
    back = np.mean([kd.find(Vector(x))[2] for x in ref_sample])
    if best is None or there + back < best[0]:
        best = (there + back, r)
log('fit error %.2f mm' % (best[0] * 1000))
ai.data.vertices.foreach_set('co', fit(verts, best[1]).ravel())
ai.data.update()

# Roles, per face (colours were sampled before the turn; face indices are unchanged by it).
def role(index, centre):
    hit = ref_tree.find_nearest(Vector(centre))
    if hit[2] is not None and glass[hit[2]] and hit[3] < .004:
        return 'glass'
    c = colour_of[index]
    mx, mn = c.max(), c.min()
    s = (mx - mn) / mx if mx > 1e-4 else 0
    if s > .45 and mx > .4:
        return 'accent'
    if mx < .2:
        return 'dark'
    if mx > .55 and s < .2:
        return 'edge'
    return 'steel'


roles = ['dark', 'steel', 'edge', 'accent', 'glass']
for m in list(ai.data.materials):
    pass
ai.data.materials.clear()
for name in roles:
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    ai.data.materials.append(mat)
for poly in ai.data.polygons:
    poly.material_index = roles.index(role(poly.index, poly.center))
counts = {r: sum(1 for p in ai.data.polygons if p.material_index == i) for i, r in enumerate(roles)}
log('roles', counts)

# Optics: a clear tunnel along the sight line. The aim-down-sights camera looks through the optic at the
# reference glass's centre; any AI face inside the window's opening (the AI lens, internals, or a
# housing that came out closed) is removed along the whole optic, so the view through is always open.
# The game keeps its own see-through glass pane and lit reticle there.
if glass.any():
    g = tri[glass].reshape(-1, 3)
    glo, ghi = g.min(0), g.max(0)
    axis_x, axis_z = (glo[0] + ghi[0]) / 2, (glo[2] + ghi[2]) / 2
    radius = .8 * min(ghi[0] - glo[0], ghi[2] - glo[2]) / 2
    bm = bmesh.new()
    bm.from_mesh(ai.data)
    gone = [f for f in bm.faces if (f.calc_center_median().x - axis_x) ** 2 + (f.calc_center_median().z - axis_z) ** 2 < radius ** 2]
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bm.to_mesh(ai.data)
    bm.free()
    log('sight tunnel: radius %.1f mm, removed %d faces' % (radius * 1000, len(gone)))

# Budget, normals, the box-projected grain UVs the kit's materials tile over.
bm = bmesh.new()
bm.from_mesh(ai.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(ai.data)
bm.free()
tris = sum(len(p.vertices) - 2 for p in ai.data.polygons)
bpy.ops.object.select_all(action='DESELECT')
ai.select_set(True)
bpy.context.view_layer.objects.active = ai
if tris > budget:
    mod = ai.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = budget / tris
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='decimate')
bpy.ops.object.shade_smooth()
mod = ai.modifiers.new('weighted', 'WEIGHTED_NORMAL')
mod.keep_sharp = True
mod.weight = 100
bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35), keep_sharp_edges=True)
bpy.ops.object.modifier_apply(modifier='weighted')
while ai.data.uv_layers:
    ai.data.uv_layers.remove(ai.data.uv_layers[0])
ai.data.uv_layers.new(name='UVMap')
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.cube_project(cube_size=.25, scale_to_bounds=False)
bpy.ops.object.mode_set(mode='OBJECT')
ai.name = ai.data.name = part
log('triangles', sum(len(p.vertices) - 2 for p in ai.data.polygons))

raw = out.replace('.glb', '-raw.glb')
bpy.ops.export_scene.gltf(filepath=raw, export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
                          export_texcoords=True, export_normals=True, export_materials='EXPORT',
                          export_vertex_color='NONE', export_animations=False, export_image_format='NONE')
gltfpack = os.environ.get('GLTFPACK') or shutil.which('gltfpack')
if gltfpack:
    command = ['node', gltfpack] if gltfpack.endswith('.js') else [gltfpack]
    subprocess.run([*command, '-i', raw, '-o', out, '-cc', '-noq', '-kn', '-km', '-kv'], check=True)
    os.remove(raw)
else:
    shutil.move(raw, out)
log('wrote', out, os.path.getsize(out))
