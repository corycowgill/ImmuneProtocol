"""The co-op suits' texture pass, done the way a AAA character's maps are finished, in Blender,
without touching the mesh, skin or clips.

    blender -b -P tools/suits/refine_textures.py -- <plain.glb> <out_dir> <suit>

<plain.glb> is dist/assets/suits/rigged/<suit>.glb decompressed by tools/suits/refine.mjs (meshopt
and quantisation off, texture transform folded into the UVs); refine.mjs also writes the results
back. The suits are TRELLIS scans baked to a 60k-triangle game mesh with an automatic unwrap of
thousands of small islands, and the scan pipeline left three problems a texture artist would fix:

  normal map   bake errors: where a ray from the low mesh missed the high scan (the scan's hidden
               inner shell was stripped, leaving holes) the bake wrote garbage, saturated texels
               that read as glittering speckles on plate edges. They are found (impossible tilt,
               or far off their neighbourhood) and refilled from valid texels around them.
  albedo       baked light: the scan painted its own shading into the colour (grey smudges on
               white plating, dark crevices). It is lifted using long-range occlusion baked from
               the game mesh as the measure of where that shading falls, so the albedo is flat
               colour and the engine's lights do the shading.
  no material  the scan has no wear: a smart-material pass adds what a painted, used suit has,
               driven by curvature from the repaired normal map and short-range occlusion:
               slightly worn, brighter raised edges, grime in crevices, and the roughness to match
               (worn edges smoother, grime rougher).

Ambient occlusion with short rays (contact only) goes into the ORM map's red channel. Every
image operation is island-aware (blurs never pull in the black padding between islands), and
every map is padded outward from its islands so mipmaps never bleed seams.

Outputs <out_dir>/<suit>-albedo.webp, -orm.webp, -normal.webp, and review images (-ao, -curvature,
-repaired) as PNG."""
import bpy, os, sys
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
SOURCE, OUT, SUIT = argv[0], argv[1], argv[2]
SETTINGS = dict(
    ao_contact=float(os.environ.get('AO_DISTANCE', .06)),   # metres: contact shadow only
    ao_long=.35,                                            # metres: where baked shading falls
    samples=int(os.environ.get('AO_SAMPLES', 48)),
    delight=.55,          # how much of the long-range shading is lifted out of the albedo
    delight_max=1.6,      # never brighten a texel more than this
    grime=.2, wear=.14, rough_grime=.12, rough_wear=.08,
    sharpen=.4, pad=24,
    size=int(os.environ.get('BAKE_SIZE', 4096)),
    q_albedo=int(os.environ.get('Q_ALBEDO', 92)), q_orm=int(os.environ.get('Q_ORM', 88)), q_normal=int(os.environ.get('Q_NORMAL', 95)),
    repack=os.environ.get('REPACK', '1') == '1', scan=os.environ.get('SCAN', '1') == '1', pack_margin=float(os.environ.get('PACK_MARGIN', .0015)), pack_shape=os.environ.get('PACK_SHAPE', 'CONCAVE'),
)


def log(*args):
    print('[refine]', SUIT, *args, flush=True)


# ------------------------------------------------------------------------------ image helpers

def box(a, r):
    """Box blur along both axes (twice: close to a Gaussian); a is HxW or HxWxC."""
    squeeze = a.ndim == 2
    out = a[..., None] if squeeze else a
    for _ in range(2):
        for axis in (0, 1):
            pad = [(r, r) if i == axis else (0, 0) for i in range(3)]
            c = np.cumsum(np.pad(out, pad, mode='edge'), axis=axis, dtype=np.float64)
            c = np.concatenate([np.zeros_like(np.take(c, [0], axis=axis)), c], axis=axis)
            n = out.shape[axis]
            out = ((np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis) - np.take(c, np.arange(n), axis=axis)) / (2 * r + 1)).astype(np.float32)
    return out[..., 0] if squeeze else out


def masked_blur(a, mask, r):
    """Blur that only averages texels inside the islands."""
    m = mask.astype(np.float32)
    w = box(m, r)
    num = box(a * (m[..., None] if a.ndim == 3 else m), r)
    return num / np.maximum(w, 1e-6)[..., None] if a.ndim == 3 else num / np.maximum(w, 1e-6)


def fill(a, valid, steps):
    """Grows valid texels outward into invalid ones (inpainting holes and padding margins)."""
    a = a.copy()
    valid = valid.copy()
    for _ in range(steps):
        if valid.all():
            break
        grown = masked_blur(a, valid, 1)
        reach = box(valid.astype(np.float32), 1) > 0
        new = reach & ~valid
        a[new] = grown[new]
        valid |= new
    return a, valid


def read(image):
    w, h = image.size
    a = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def write(array, name, fmt, quality=92, colorspace='sRGB'):
    h, w = array.shape[:2]
    rgba = array if array.shape[2] == 4 else np.dstack([array, np.ones((h, w, 1), np.float32)])
    image = bpy.data.images.new(name, w, h, alpha=True)
    image.colorspace_settings.name = colorspace
    image.pixels.foreach_set(np.ascontiguousarray(np.clip(rgba, 0, 1), np.float32).ravel())
    path = os.path.join(OUT, name + ('.webp' if fmt == 'WEBP' else '.png'))
    image.filepath_raw = path
    image.file_format = fmt
    bpy.context.scene.render.image_settings.quality = quality
    image.save(quality=quality) if fmt == 'WEBP' else image.save()
    log('wrote', os.path.basename(path), os.path.getsize(path))


def noise(shape, seed, scales=(8, 24, 64)):
    """Tileable-enough value noise for breaking up wear (a few octaves of blurred random)."""
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, np.float32)
    for i, s in enumerate(scales):
        n = rng.random(shape).astype(np.float32)
        out += box(n, s // 2) * (.5 ** i)
    out -= out.min()
    return out / max(out.max(), 1e-6)


# ------------------------------------------------------------------------------ bakes

def bake(mesh, material, size, kind, distance=None, emit=None, margin=0, samples=None):
    scene = bpy.context.scene
    nodes, links = material.node_tree.nodes, material.node_tree.links
    image = bpy.data.images.new(f'{SUIT}-{kind}-{distance}', size, size, alpha=False, float_buffer=True)
    image.colorspace_settings.name = 'Non-Color'
    target = nodes.new('ShaderNodeTexImage')
    target.image = image
    for n in nodes:
        n.select = False
    target.select = True
    nodes.active = target
    output = next(n for n in nodes if n.type == 'OUTPUT_MATERIAL')
    saved = output.inputs['Surface'].links[0].from_socket if output.inputs['Surface'].links else None
    if emit is not None:
        em = nodes.new('ShaderNodeEmission')
        em.inputs['Color'].default_value = (emit, emit, emit, 1)
        links.new(em.outputs[0], output.inputs['Surface'])
    if distance:
        scene.world.light_settings.distance = distance
    scene.cycles.samples = samples or SETTINGS['samples']
    scene.render.bake.margin = margin
    scene.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type=kind)
    if emit is not None and saved:
        links.new(saved, output.inputs['Surface'])
    return read(image)[..., 0]


def uv_coverage(mesh, size, vertices=None):
    """Exactly which texels the mesh's UV triangles cover (rasterised, texel centres), so every
    later step knows what is surface and what is padding between islands."""
    data = mesh.data
    data.calc_loop_triangles()
    uv = np.empty(len(data.loops) * 2, np.float32)
    data.uv_layers.active.data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    loops = np.empty(len(data.loop_triangles) * 3, np.int32)
    data.loop_triangles.foreach_get('loops', loops)
    corners = loops.reshape(-1, 3)
    if vertices is not None:
        # Only the triangles of one part (a vertex range of the joined mesh).
        tv = np.empty(len(data.loop_triangles) * 3, np.int32)
        data.loop_triangles.foreach_get('vertices', tv)
        first = tv.reshape(-1, 3)[:, 0]
        corners = corners[(first >= vertices[0]) & (first < vertices[1])]
    tri = uv[corners] * size - .5            # texel-centre coordinates
    mask = np.zeros((size, size), bool)
    lo = np.clip(np.floor(tri.min(1)).astype(int), 0, size - 1)
    hi = np.clip(np.ceil(tri.max(1)).astype(int), 0, size - 1)
    for t in range(len(tri)):
        (x0, y0), (x1, y1) = lo[t], hi[t]
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        a, b, c = tri[t]
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-12:
            continue
        w0 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
        w1 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
        inside = (w0 >= -1e-3) & (w1 >= -1e-3) & (1 - w0 - w1 >= -1e-3)
        mask[ys[inside], xs[inside]] = True
    # Blender images store row 0 at the bottom, as UV v = 0: rows already match.
    # Grow by one texel so triangles thinner than a texel still count.
    return mask | (box(mask.astype(np.float32), 1) > .2)


def srgb(linear):
    return np.where(linear <= .0031308, linear * 12.92, 1.055 * np.power(np.maximum(linear, 0), 1 / 2.4) - .055)


def repack(mesh, material, albedo_img, mr_img, normal_img, size):
    """Re-lays the UV islands for texel density and carries the maps across.

    The scan pipeline's automatic unwrap left most of the atlas empty (Vanguard's islands use under
    5% of it: its whole body had the texels of a ~440 px texture). The islands are scaled to their
    surface area and packed tightly with rotation, the way a character's UVs are laid out by hand,
    then the old maps are baked onto the new layout from a copy of the mesh still wearing the old
    UVs: colour and roughness/metal as emission, the normal map as a true normal bake (the copy
    shades with its normal map; the bake re-encodes it in the new islands' tangent frames, so
    rotated islands stay correct). Only UVs change: vertices, skin and clips are untouched."""
    scene = bpy.context.scene
    before = uv_coverage(mesh, size).mean()
    src = mesh.copy()
    src.data = mesh.data.copy()
    scene.collection.objects.link(src)
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    scene.tool_settings.use_uv_select_sync = True
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=SETTINGS['pack_margin'], shape_method=SETTINGS['pack_shape'])
    bpy.ops.object.mode_set(mode='OBJECT')
    after = uv_coverage(mesh, size).mean()
    log('repacked the UVs: islands cover %.1f%% -> %.1f%% of the atlas (%.1fx the texels)' % (100 * before, 100 * after, after / max(before, 1e-6)))

    def source_material(build):
        m = bpy.data.materials.new('transfer-source')
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        build(nt, out)
        src.data.materials.clear()
        src.data.materials.append(m)

    def emit(image):
        def build(nt, out):
            tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = image
            em = nt.nodes.new('ShaderNodeEmission')
            nt.links.new(tex.outputs['Color'], em.inputs['Color'])
            nt.links.new(em.outputs[0], out.inputs['Surface'])
        return build

    def shaded_by(image):
        def build(nt, out):
            tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = image
            image.colorspace_settings.name = 'Non-Color'
            nm = nt.nodes.new('ShaderNodeNormalMap')
            bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
            nt.links.new(tex.outputs['Color'], nm.inputs['Color'])
            nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
            nt.links.new(bsdf.outputs[0], out.inputs['Surface'])
        return build

    target_mat = bpy.data.materials.new('transfer-target')
    target_mat.use_nodes = True
    saved = list(mesh.data.materials)
    mesh.data.materials.clear()
    mesh.data.materials.append(target_mat)

    def transfer(kind, build, name, samples=4):
        source_material(build)
        image = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
        image.colorspace_settings.name = 'Non-Color'
        nodes = target_mat.node_tree.nodes
        node = nodes.new('ShaderNodeTexImage'); node.image = image
        for n in nodes:
            n.select = False
        node.select = True
        nodes.active = node
        bake = scene.render.bake
        bake.use_selected_to_active = True
        bake.cage_extrusion = .004
        bake.max_ray_distance = .012
        bake.margin = 16
        bake.normal_space = 'TANGENT'
        scene.cycles.samples = samples
        bpy.ops.object.select_all(action='DESELECT')
        src.select_set(True)
        mesh.select_set(True)
        bpy.context.view_layer.objects.active = mesh
        bpy.ops.object.bake(type=kind)
        log('carried', name, 'onto the new layout')
        return image

    albedo = transfer('EMIT', emit(albedo_img), SUIT + '-albedo-new')
    rgba = read(albedo)
    rgba[..., :3] = srgb(rgba[..., :3])   # the emission bake is linear; the pass works on sRGB colour
    albedo.pixels.foreach_set(np.ascontiguousarray(rgba).ravel())
    mr = transfer('EMIT', emit(mr_img), SUIT + '-mr-new')
    normal = transfer('NORMAL', shaded_by(normal_img), SUIT + '-normal-new', samples=8)

    # Back to the suit's own material and only the suit in the scene (the copy would occlude).
    mesh.data.materials.clear()
    for m in saved:
        mesh.data.materials.append(m)
    bpy.data.objects.remove(src)
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh

    # The new UVs per triangle corner, with the GLB vertex each corner uses, in glTF's convention
    # (v down). refine.mjs splits a vertex where its corners landed on different islands (two
    # islands that only touched at a point), copying its skin weights and every other attribute.
    data = mesh.data
    data.calc_loop_triangles()
    tris = np.empty(len(data.loop_triangles) * 3, np.int32)
    data.loop_triangles.foreach_get('vertices', tris)
    loops = np.empty(len(data.loop_triangles) * 3, np.int32)
    data.loop_triangles.foreach_get('loops', loops)
    loop_uv = np.empty(len(data.loops) * 2, np.float32)
    data.uv_layers.active.data.foreach_get('uv', loop_uv)
    corner_uv = loop_uv.reshape(-1, 2)[loops].copy()
    corner_uv[:, 1] = 1 - corner_uv[:, 1]
    tris.astype(np.uint32).tofile(os.path.join(OUT, SUIT + '-tri.bin'))
    if PARTS:
        import json
        json.dump([{'joint': j, 'start': a, 'count': c} for j, a, c in PARTS], open(os.path.join(OUT, SUIT + '-parts.json'), 'w'))
    corner_uv.astype(np.float32).tofile(os.path.join(OUT, SUIT + '-uv.bin'))
    log('wrote the new layout: %d triangles over %d vertices' % (len(tris) // 3, len(data.vertices)))
    return albedo, mr, normal


SCANS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'nanonaut', 'originals')


def strip_inner_shell(obj):
    """tools/nanonaut/prepare_mesh.py's strip_inner: the scan is a double-sided shell, and its
    inward copy must go before anything is baked from it."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'nanonaut', 'prepare_mesh.py')
    source = open(path).read()
    start = source.index('def strip_inner')
    end = source.index('\ndef ', start + 10)
    scope = {'bpy': bpy, 'bmesh': __import__('bmesh'), 'math': __import__('math'), 'np': np, 'log': log}
    exec(source[start:end], scope)
    scope['strip_inner'](obj)


def world_points(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    data = evaluated.to_mesh()
    co = np.empty(len(data.vertices) * 3, np.float32)
    data.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    m = np.array(obj.matrix_world)
    co = co @ m[:3, :3].T + m[:3, 3]
    evaluated.to_mesh_clear()
    return co


def bake_from_scan(mesh, size, fallback):
    """Bakes colour, roughness/metal and the normal map from the 286k-triangle TRELLIS scan (its
    own 4K maps and full geometry) onto the game mesh's new layout: real detail for the texels
    the repack freed, not an upscale. The scan is fitted to the game mesh by its bounds and the
    fit measured; where a ray misses the scan, the transferred old maps stand in."""
    scene = bpy.context.scene
    path = os.path.join(SCANS, SUIT.replace('-parts', '') + '-trellis2-11.glb')
    if not os.path.exists(path):
        log('no scan at', path, '- keeping the transferred maps')
        return fallback
    existing = set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    high = next(o for o in scene.objects if o not in existing and o.type == 'MESH')
    for o in [o for o in scene.objects if o not in existing and o is not high]:
        bpy.data.objects.remove(o)
    high.parent = None
    bpy.ops.object.select_all(action='DESELECT')
    high.select_set(True)
    bpy.context.view_layer.objects.active = high
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    low = world_points(mesh)
    hco = np.empty(len(high.data.vertices) * 3, np.float32)
    high.data.vertices.foreach_get('co', hco)
    hco = hco.reshape(-1, 3)
    llo, lhi, hlo, hhi = low.min(0), low.max(0), hco.min(0), hco.max(0)
    scale = (lhi[2] - llo[2]) / (hhi[2] - hlo[2])
    centre_low = np.array([(llo[0] + lhi[0]) / 2, (llo[1] + lhi[1]) / 2, llo[2]])
    centre_high = np.array([(hlo[0] + hhi[0]) / 2, (hlo[1] + hhi[1]) / 2, hlo[2]])
    hco = (hco - centre_high) * scale + centre_low
    high.data.vertices.foreach_set('co', hco.ravel())
    high.data.update()
    # How well the scan sits on the game mesh: distance from game vertices to the scan's surface.
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    import bmesh as _bmesh
    bm = _bmesh.new(); bm.from_mesh(high.data)
    tree = BVHTree.FromBMesh(bm)
    sample = low[np.random.default_rng(1).choice(len(low), min(4000, len(low)), replace=False)]
    error = np.array([tree.find_nearest(Vector(p))[3] or 1 for p in sample])
    bm.free()
    log('scan fit: scale %.4f, distance to scan mean %.1f mm, 95th %.1f mm' % (scale, 1000 * error.mean(), 1000 * np.percentile(error, 95)))
    # A jointed suit's parts are checked one by one: a part posed or cut unlike the scan keeps the
    # transferred maps rather than baking whatever its rays happen to hit.
    bad_parts = []
    if PARTS:
        bm = _bmesh.new(); bm.from_mesh(high.data)
        tree = BVHTree.FromBMesh(bm)
        for joint, start, count in PARTS:
            pts = low[start:start + count][::max(1, count // 600)]
            e = np.array([tree.find_nearest(Vector(p))[3] or 1 for p in pts])
            ok = e.mean() < .005
            log('  part %-10s fit mean %.1f mm %s' % (joint, 1000 * e.mean(), 'ok' if ok else '-> keeps its transferred maps'))
            if not ok:
                bad_parts.append((start, start + count))
        bm.free()
        error = np.array([0.0]) if len(bad_parts) < len(PARTS) else error
    if error.mean() > .006:
        log('the scan does not sit on the game mesh closely enough; keeping the transferred maps')
        bpy.data.objects.remove(high)
        return fallback
    strip_inner_shell(high)

    material = high.active_material
    bsdf = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    def image_of(socket):
        stack = [socket]
        while stack:
            for link in stack.pop().links:
                if link.from_node.type == 'TEX_IMAGE':
                    return link.from_node.image
                stack.extend(i for i in link.from_node.inputs if i.is_linked)
    base_img, mr_img = image_of(bsdf.inputs['Base Color']), image_of(bsdf.inputs['Roughness'])
    log('scan maps', base_img and base_img.size[:], mr_img and mr_img.size[:])

    def bake(kind, build, name, samples):
        m = bpy.data.materials.new('scan-source'); m.use_nodes = True
        nt = m.node_tree; nt.nodes.clear()
        build(nt, nt.nodes.new('ShaderNodeOutputMaterial'))
        high.data.materials.clear(); high.data.materials.append(m)
        target = bpy.data.materials.new('scan-target'); target.use_nodes = True
        saved = list(mesh.data.materials)
        mesh.data.materials.clear(); mesh.data.materials.append(target)
        image = bpy.data.images.new(name, size, size, alpha=True, float_buffer=True)
        image.colorspace_settings.name = 'Non-Color'
        image.generated_color = (0, 0, 0, 0)
        node = target.node_tree.nodes.new('ShaderNodeTexImage'); node.image = image
        target.node_tree.nodes.active = node
        b = scene.render.bake
        b.use_selected_to_active = True
        b.cage_extrusion = .02
        b.max_ray_distance = .06
        b.margin = 0
        b.normal_space = 'TANGENT'
        scene.cycles.samples = samples
        bpy.ops.object.select_all(action='DESELECT')
        high.select_set(True); mesh.select_set(True)
        bpy.context.view_layer.objects.active = mesh
        bpy.ops.object.bake(type=kind)
        mesh.data.materials.clear()
        for s in saved:
            mesh.data.materials.append(s)
        log('baked', name, 'from the scan')
        return read(image)

    def emit(img):
        def build(nt, out):
            t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
            e = nt.nodes.new('ShaderNodeEmission')
            nt.links.new(t.outputs['Color'], e.inputs['Color'])
            nt.links.new(e.outputs[0], out.inputs['Surface'])
        return build

    def plain(nt, out):
        nt.links.new(nt.nodes.new('ShaderNodeBsdfPrincipled').outputs[0], out.inputs['Surface'])

    albedo = bake('EMIT', emit(base_img), SUIT + '-scan-albedo', 4)
    mr = bake('EMIT', emit(mr_img), SUIT + '-scan-mr', 4)
    normal = bake('NORMAL', plain, SUIT + '-scan-normal', 8)
    bpy.data.objects.remove(high)

    # Where a ray found the scan, the bake wrote alpha; elsewhere the transferred maps stand in.
    hit = albedo[..., 3] > .5
    # A ray that landed on an empty corner of the scan's own texture bakes pure black. Where the
    # old map says that texel is not black, it was a miss, not detail: the old map stands in.
    old_luma = read(fallback[0])[..., :3].mean(2)
    scan_luma = srgb(albedo[..., :3]).mean(2)
    # The scan texture's padding is pure black; a black suit's real plating is dark but never zero.
    holes = hit & (scan_luma < .006) & (old_luma > .08)
    hit &= ~holes
    log('scan bake: %d texels landed on empty scan texture; the old maps stand in there' % holes.sum())
    for part in bad_parts:
        hit &= ~uv_coverage(mesh, size, part)
    mask = uv_coverage(mesh, size)
    log('scan bake reached %.1f%% of the island texels' % (100 * (hit & mask).sum() / max(mask.sum(), 1)))
    old_albedo, old_mr, old_normal = (read(i) for i in fallback)
    albedo[..., :3] = srgb(albedo[..., :3])
    out = []
    for new, old, name in ((albedo, old_albedo, 'albedo'), (mr, old_mr, 'mr'), (normal, old_normal, 'normal')):
        merged = np.where(hit[..., None], new, old)
        merged[..., 3] = 1
        image = bpy.data.images.new(SUIT + '-' + name + '-final', size, size, alpha=True, float_buffer=True)
        image.colorspace_settings.name = 'Non-Color'
        image.pixels.foreach_set(np.ascontiguousarray(merged, np.float32).ravel())
        out.append(image)
    return tuple(out)


# ------------------------------------------------------------------------------ the pass

def repair_normals(rgb, mask):
    """Finds bake-error texels and refills them from their valid neighbours."""
    n = rgb * 2 - 1
    length = np.linalg.norm(n, axis=2)
    n = n / np.maximum(length, 1e-6)[..., None]
    # A tangent-space normal tilted past ~72 degrees from the low surface is a missed ray, as is
    # one far from its neighbourhood (a lone saturated speck).
    steep = n[..., 2] < .3
    local = masked_blur(n, mask & ~steep, 2)
    local /= np.maximum(np.linalg.norm(local, axis=2), 1e-6)[..., None]
    outlier = (n * local).sum(2) < .55
    broken = mask & (steep | outlier | (np.abs(length - 1) > .35))
    log('normal map: %d of %d island texels repaired (%.2f%%)' % (broken.sum(), mask.sum(), 100 * broken.sum() / max(mask.sum(), 1)))
    good = mask & ~broken
    fixed, _ = fill(n, good, 40)
    fixed[~mask] = n[~mask]
    still = mask & ~(good | (np.linalg.norm(fixed, axis=2) > .5))
    fixed[still] = (0, 0, 1)
    fixed /= np.maximum(np.linalg.norm(fixed, axis=2), 1e-6)[..., None]
    fixed[..., 2] = np.maximum(fixed[..., 2], .2)
    fixed /= np.linalg.norm(fixed, axis=2)[..., None]
    return fixed, broken


def despeckle(image, mask, name, channel=None):
    """Pixel-level clean-up: a texel far darker than its neighbourhood (a scan-bake hole where a
    ray landed on empty scan texture, or a lone unbaked occlusion sample) is refilled from its
    valid neighbours, as a texture artist would paint it out."""
    # Only near-zero texels in an open, well-lit neighbourhood: real dark detail (straps, panel
    # lines, a visor's edge) is never near zero beside bright plating in the occlusion map.
    value = image[..., channel] if channel is not None else image[..., :3].mean(2)
    local = masked_blur(value, mask, 4)
    hole = mask & (value < .03) & (local > .5)
    if hole.any():
        fixed, _ = fill(image, mask & ~hole, 12)
        image[hole] = fixed[hole]
    log('despeckle %s: %d texels (%.3f%% of the islands)' % (name, hole.sum(), 100 * hole.sum() / max(mask.sum(), 1)))
    return image


def curvature(n, mask):
    """Convexity from the normal map: the divergence of its tangent-plane tilt, which does not
    depend on how an island is rotated in the atlas. Positive on raised edges, negative in creases."""
    # Differentiate a copy whose padding is grown from the islands' own normals: across an island's
    # border the raw padding would read as a crease, and grime would outline every UV seam.
    grown, _ = fill(n, mask, 6)
    nx, ny = grown[..., 0], grown[..., 1]
    # Blender's pixel rows run up the image, as V does: div = d(nx)/du + d(ny)/dv.
    div = np.gradient(nx, axis=1) + np.gradient(ny, axis=0)
    # Texels on an island's very edge see half a neighbourhood; they take their inner neighbours'.
    inner = mask & (box(mask.astype(np.float32), 2) > .999)
    div = masked_blur(div, inner, 1)
    div[~inner] = masked_blur(div, inner, 3)[~inner]
    scale = np.percentile(np.abs(div[inner]), 97) + 1e-6
    return np.clip(div / scale, -1, 1) * mask


PARTS = []   # for a jointed suit: [(joint, first vertex, vertex count)] of the joined bake mesh
JOINTS = ['hips', 'upper', 'head'] + [part + side for part in ('thigh', 'shin', 'boot', 'bicep', 'forearm', 'glove') for side in ('_L', '_R')]


def assemble_parts(scene):
    """A jointed suit (dist/assets/suits/<suit>.glb, the first-person arms and the fallback body)
    stores each part about its own pivot, the upper arm and forearm at unit length for the rig to
    stretch. Puts every part back where it sits on the body (its pivot, the arm segments at their
    bone lengths) and joins them, in joint order, into one mesh to bake; PARTS records each part's
    vertices so the new UVs can be written back part by part."""
    from mathutils import Matrix
    joint_of = {}
    for o in scene.objects:
        if o.type != 'MESH':
            continue
        p = o
        while p and p.name.split('.')[0] not in JOINTS:
            p = p.parent
        if p:
            joint_of[o] = p
    pivot = {}
    for o in set(joint_of.values()):
        v = o.get('pivot')
        pivot[o.name.split('.')[0]] = (float(v[0]), float(v[1]), float(v[2]))
    def length(name):
        side = name[-2:]
        if name.startswith('bicep'):
            return pivot['bicep' + side][1] - pivot['forearm' + side][1]
        if name.startswith('forearm'):
            return pivot['forearm' + side][1] - pivot['glove' + side][1]
        return None
    meshes = sorted(joint_of, key=lambda o: JOINTS.index(joint_of[o].name.split('.')[0]))
    for o in meshes:
        name = joint_of[o].name.split('.')[0]
        x, y, z = pivot[name]
        world = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
        stretch = Matrix.Identity(4)
        if length(name):
            stretch[2][2] = length(name)            # glTF Y (Blender Z) at unit length
        o.data.transform(Matrix.Translation((x, -z, y)) @ stretch @ world)   # glTF -> Blender axes
    start = 0
    for o in meshes:
        PARTS.append((joint_of[o].name.split('.')[0], start, len(o.data.vertices)))
        start += len(o.data.vertices)
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    # Joining appends the other meshes after the active one's, in selection order.
    for o in meshes[1:]:
        bpy.ops.object.select_all(action='DESELECT')
        meshes[0].select_set(True); o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
    for o in [o for o in scene.objects if o.type == 'EMPTY']:
        bpy.data.objects.remove(o)
    log('assembled %d parts into one %d-vertex mesh' % (len(meshes), start))
    return meshes[0]


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.world = bpy.data.worlds.new('World')
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    meshes = [o for o in scene.objects if o.type == 'MESH']
    # KIND=parts: a jointed suit; otherwise the rigged suit's body (its largest mesh).
    mesh = assemble_parts(scene) if os.environ.get('KIND') == 'parts' else max(meshes, key=lambda o: len(o.data.vertices))
    for o in scene.objects:
        if o.type == 'ARMATURE':
            o.data.pose_position = 'REST'  # the bind pose: arms out, nothing pressed together
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    material = mesh.active_material
    bsdf = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')

    def source(socket):
        stack = [socket]
        while stack:
            for link in stack.pop().links:
                node = link.from_node
                if node.type == 'TEX_IMAGE':
                    return node.image
                stack.extend(i for i in node.inputs if i.is_linked)
        return None
    albedo_img, mr_img, normal_img = source(bsdf.inputs['Base Color']), source(bsdf.inputs['Roughness']), source(bsdf.inputs['Normal'])
    size = SETTINGS['size']
    log('maps', albedo_img.name, mr_img.name, normal_img.name, albedo_img.size[0], '-> baking at', size)
    if SETTINGS['repack']:
        albedo_img, mr_img, normal_img = repack(mesh, material, albedo_img, mr_img, normal_img, size)
        if SETTINGS['scan']:
            albedo_img, mr_img, normal_img = bake_from_scan(mesh, size, (albedo_img, mr_img, normal_img))

    # Occlusion at two ranges (contact shadow, and where the scan baked its shading).
    # Baked with a margin: without one, texels on an island's very edge stay black, and every
    # later step (contact shadow, grime, de-lighting) drew them as a dark dashed line on each seam.
    ao_contact = bake(mesh, material, size, 'AO', distance=SETTINGS['ao_contact'], margin=4)
    ao_long = bake(mesh, material, size, 'AO', distance=SETTINGS['ao_long'], margin=4)
    mask = uv_coverage(mesh, size)
    for ao in (ao_contact, ao_long):
        unbaked = mask & (ao <= 1e-4)
        if unbaked.any():
            ao[:], _ = fill(ao, mask & ~unbaked, 4)
        log('occlusion: %d unbaked island texels filled from their neighbours' % unbaked.sum())
    log('islands cover %.1f%% of the atlas' % (100 * mask.mean()))
    ao_contact = masked_blur(ao_contact, mask, 1)   # the bake's sampling noise
    ao_long = masked_blur(ao_long, mask, 3)         # shading is broad; keep it smooth

    # 1. Normal map repair.
    normal, broken = repair_normals(read(normal_img)[..., :3], mask)
    # 2. Curvature, edges and cavities.
    curve = curvature(normal, mask)
    edges = np.clip(curve, 0, 1) ** .8
    cavity = np.clip(np.clip(-curve, 0, 1) * .6 + (1 - ao_contact) * .7, 0, 1)
    breakup = noise(mask.shape, hash(SUIT) % 1000)
    edges *= np.clip(breakup * 1.6 - .2, 0, 1)      # wear is patchy, not a uniform outline
    write(np.dstack([curve * .5 + .5] * 3), SUIT + '-curvature', 'PNG', colorspace='Non-Color')

    # 3. Albedo: lift the scan's baked shading, then grime and wear, then a limited sharpen.
    base = read(albedo_img)
    rgb = base[..., :3]
    shade = 1 - SETTINGS['delight'] * (1 - ao_long)
    lifted = np.minimum(rgb / np.maximum(shade, 1 / SETTINGS['delight_max'])[..., None], np.maximum(rgb, .92))
    grime_tint = np.array([.78, .74, .68], np.float32)
    rgb2 = lifted * (1 - SETTINGS['grime'] * cavity[..., None] * (1 - grime_tint))
    rgb2 = rgb2 * (1 - SETTINGS['grime'] * .5 * cavity[..., None])
    worn = np.clip(rgb2 * 1.15 + .04, 0, 1)
    rgb2 = rgb2 + (worn - rgb2) * np.clip(SETTINGS['wear'] * 3 * edges, 0, 1)[..., None]
    detail = rgb2 - masked_blur(rgb2, mask, 2)
    rgb2 = np.clip(rgb2 + np.clip(detail * SETTINGS['sharpen'], -.07, .07), 0, 1)
    rgb2[~mask] = rgb[~mask]

    # 4. ORM: contact occlusion, roughness with grime and wear, metal unchanged.
    mr = read(mr_img)
    rough = np.clip(mr[..., 1] + SETTINGS['rough_grime'] * cavity - SETTINGS['rough_wear'] * edges, .04, 1)
    orm = np.dstack([ao_contact, rough, mr[..., 2]])

    # 5. Pad every map outward from its islands so mipmaps never pull in the padding.
    pad = SETTINGS['pad']
    rgb2, _ = fill(rgb2, mask, pad)
    orm, _ = fill(orm, mask, pad)
    normal, _ = fill(normal, mask, pad)
    normal /= np.maximum(np.linalg.norm(normal, axis=2), 1e-6)[..., None]

    # 6. Seam QA: an island's border texels must continue its interior. Each map's border texels
    # are compared with their inner neighbours, and any that break away (a line along the seam)
    # take the interior's value.
    inner = mask & (box(mask.astype(np.float32), 1) > .999)
    border = mask & ~inner
    def seam_check(name, image, limit, angular=False):
        reference = masked_blur(image, inner, 2)
        if angular:
            r = reference / np.maximum(np.linalg.norm(reference, axis=2), 1e-6)[..., None]
            off = (image * r).sum(2) < np.cos(np.radians(limit))
        else:
            off = np.abs(image - reference).max(2) > limit
        bad = border & off
        image[bad] = reference[bad]
        log('seam QA %s: %d of %d border texels broke from their island (%.2f%%), mended' % (name, bad.sum(), border.sum(), 100 * bad.sum() / max(border.sum(), 1)))
        return image
    orm = despeckle(orm, mask, 'occlusion', channel=0)
    rgb2 = seam_check('albedo', rgb2, .08)
    orm = seam_check('orm', orm, .12)
    normal = seam_check('normal', normal, 25, angular=True)
    normal /= np.maximum(np.linalg.norm(normal, axis=2), 1e-6)[..., None]

    def half(a):
        h, w = a.shape[:2]
        return a.reshape(h // 2, 2, w // 2, 2, -1).mean((1, 3))
    outputs = [('', 1)]
    if size >= 4096:
        outputs = [('-hd', 1), ('', 2)]   # the High tier's 4K maps, and 2K from the same bake
    for suffix, factor in outputs:
        a_rgb, a_orm, a_nrm = (rgb2, orm, normal) if factor == 1 else (half(rgb2), half(orm), half(normal))
        if factor != 1:
            a_nrm = a_nrm / np.maximum(np.linalg.norm(a_nrm, axis=2), 1e-6)[..., None]
        alpha = np.ones(a_rgb.shape[:2] + (1,), np.float32)
        write(np.dstack([a_rgb, alpha]), SUIT + '-albedo' + suffix, 'WEBP', quality=SETTINGS['q_albedo'])
        write(a_orm, SUIT + '-orm' + suffix, 'WEBP', quality=SETTINGS['q_orm'], colorspace='Non-Color')
        write(a_nrm * .5 + .5, SUIT + '-normal' + suffix, 'WEBP', quality=SETTINGS['q_normal'], colorspace='Non-Color')
    write(np.dstack([ao_contact] * 3), SUIT + '-ao', 'PNG', colorspace='Non-Color')
    review = read(normal_img)[..., :3].copy()
    review[broken] = (1, 0, 1)
    write(review, SUIT + '-repaired', 'PNG', colorspace='Non-Color')


main()
