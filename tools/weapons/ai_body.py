"""Fits an AI-generated weapon body (tools/weapons/ai_generate.py) into the game's weapon contract and
exports it in place of the hand-modelled one.

    GLTFPACK=<gltfpack> blender -b -P tools/weapons/ai_body.py -- <weapon> <ai.glb> <out_dir> [triangles]

Everything the armory relies on comes from the hand-modelled weapon (build_weapons.py), built here
first as the reference:
  - The AI mesh is turned to whichever of the 24 axis orientations lies closest to the reference
    surface, then stretched to the reference's exact bounds, so the grip, handguard, sight line,
    barrel socket, magazine well and left-side decal surfaces sit where the game expects them.
  - Each face takes the role (shell, steel, dark, edge, rubber, accent, ...) and the node (`body`,
    or `bolt`, the part that slides on recoil and reload) of the nearest reference face, so finishes,
    skins, accent colours and the bolt animation work exactly as before.
  - Normals, the box-projected grain UVs, the weathering atlas UVs and its bake, and the export
    (two nodes, role materials, both UV sets, gltfpack -noq) are build_weapons.py's own.
Writes <out_dir>/<weapon>.glb and <weapon>-weathering.webp, and prints the fit error.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_weapons as bw  # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:]
weapon, source, out = args[:3]
budget = int(args[3]) if len(args) > 3 else None


def log(*a):
    print('[ai_body:%s]' % weapon, *a, flush=True)


# 1. The reference: the hand-modelled weapon, every face tagged with its node and role.
bpy.ops.wm.read_factory_settings(use_empty=True)
bw.WEAPONS[weapon]()
ref_nodes, ref_parts = bw.finish(weapon)
bm = bmesh.new()
tags = []
for part in ref_parts:
    node = part.parent['node']
    role = part.data.materials[0].name
    before = len(bm.faces)
    mesh = part.data.copy()
    mesh.transform(part.matrix_world)
    bm.from_mesh(mesh)
    tags += [(node, role)] * (len(bm.faces) - before)
    bpy.data.meshes.remove(mesh)
bm.faces.ensure_lookup_table()
ref_tree = BVHTree.FromBMesh(bm)
ref_points = np.array([v.co[:] for v in bm.verts])
lo, hi = ref_points.min(0), ref_points.max(0)
ref_tris = sum(len(f.verts) - 2 for f in bm.faces)
rng = np.random.default_rng(1)
ref_sample = ref_points[rng.choice(len(ref_points), min(4000, len(ref_points)), replace=False)]
log('reference', ref_tris, 'triangles, bounds', lo.round(3), hi.round(3))
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj)

# 2. The AI mesh, joined and stripped of its own materials.
bpy.ops.import_scene.gltf(filepath=source)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
bw.select(meshes)
if len(meshes) > 1:
    bpy.ops.object.join()
ai = bpy.context.view_layer.objects.active
for obj in [o for o in bpy.context.scene.objects if o is not ai]:
    bpy.data.objects.remove(obj)
ai.parent = None
bw.select([ai])
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
ai.data.materials.clear()
verts = np.array([v.co[:] for v in ai.data.vertices])

# 3. Orientation: the 24 axis-aligned turns, each stretched to the reference bounds; the one whose
# surface lies closest to the reference's (both ways) wins.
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
sample = verts[rng.choice(len(verts), min(4000, len(verts)), replace=False)]
best = None
for r in rotations:
    p = fit(sample, r)
    there = np.mean([ref_tree.find_nearest(Vector(x))[3] for x in p])
    kd = KDTree(len(p))
    for i, x in enumerate(p):
        kd.insert(Vector(x), i)
    kd.balance()
    back = np.mean([kd.find(Vector(x))[2] for x in ref_sample])
    score = there + back
    if best is None or score < best[0]:
        best = (score, r, there, back)
score, rotation, there, back = best
log('fit error %.2f mm (AI to reference %.2f, reference to AI %.2f)' % (score * 1000, there * 1000, back * 1000))
fitted = fit(verts, rotation)
ai.data.vertices.foreach_set('co', fitted.ravel())
ai.data.update()
# A turn with an odd number of flips would mirror the faces inside out; the 24 are all proper turns.

# 4. Clean-up and the triangle budget (the hand-modelled count, at least).
bm = bmesh.new()
bm.from_mesh(ai.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(ai.data)
bm.free()
target = budget or max(ref_tris, 30000)
tris = sum(len(p.vertices) - 2 for p in ai.data.polygons)
if tris > target:
    mod = ai.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = target / tris
    mod.use_collapse_triangulate = True
    bw.select([ai])
    bpy.ops.object.modifier_apply(modifier='decimate')
log('AI mesh', sum(len(p.vertices) - 2 for p in ai.data.polygons), 'triangles')

# 5. Roles and nodes from the nearest reference face.
keys = sorted(set(tags))
for node, role in keys:
    # Placeholders named node|role: separating by material renumbers each piece's slots.
    ai.data.materials.append(bpy.data.materials.new(node + '|' + role))
index = {k: i for i, k in enumerate(keys)}
for poly in ai.data.polygons:
    hit = ref_tree.find_nearest(Vector(poly.center))
    poly.material_index = index[tags[hit[2]]]
bw.select([ai])
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.separate(type='MATERIAL')
bpy.ops.object.mode_set(mode='OBJECT')
nodes = {}
parts = []
for obj in [o for o in bpy.context.scene.objects if o.type == 'MESH']:
    used = {p.material_index for p in obj.data.polygons}
    if not used:
        bpy.data.objects.remove(obj)
        continue
    node, role = obj.material_slots[used.pop()].material.name.split('|')
    if node not in nodes:
        empty = bpy.data.objects.new(weapon + ':' + node, None)
        bpy.context.scene.collection.objects.link(empty)
        empty['node'] = node
        nodes[node] = empty
    obj.parent = nodes[node]
    obj.data.materials.clear()
    obj.data.materials.append(bw.material(role))
    parts.append(obj)
log('parts', sorted((p.parent['node'], p.data.materials[0].name, len(p.data.polygons)) for p in parts))
if 'bolt' not in nodes:
    sys.exit('no bolt faces: the AI mesh missed the moving part')

# 6. Normals and UVs, as build_weapons.finish gives the hand-modelled parts.
for part in parts:
    bw.select([part])
    bpy.ops.object.shade_smooth()
    mod = part.modifiers.new('weighted', 'WEIGHTED_NORMAL')
    mod.keep_sharp = True
    mod.weight = 100
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35), keep_sharp_edges=True)
    bpy.ops.object.modifier_apply(modifier='weighted')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.cube_project(cube_size=.25, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    while len(part.data.uv_layers) > 1:
        part.data.uv_layers.remove(part.data.uv_layers[-1])
    part.data.uv_layers[0].name = 'UVMap'
    part.data.uv_layers.new(name='Weathering')
bw.select(parts)
for part in parts:
    part.data.uv_layers.active = part.data.uv_layers['Weathering']
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=.002, scale_to_bounds=False)
bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=.003, shape_method='CONCAVE')
bpy.ops.object.mode_set(mode='OBJECT')
for part in parts:
    for item in part.data.uv_layers['Weathering'].data:
        item.uv = item.uv * bw.ATLAS_FILL

# 7. The weathering bake and the export, into out_dir.
os.makedirs(out, exist_ok=True)
bw.OUT = out
bw.WORK = out
bw.bake(weapon, parts)
bw.export(weapon, list(nodes.values()), parts)
log('done')
