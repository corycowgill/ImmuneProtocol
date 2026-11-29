"""Refines a rigged co-op suit's textures in Blender, without touching its mesh, skin or clips.

    blender -b -P tools/suits/refine_textures.py -- <plain.glb> <out_dir> <suit>

<plain.glb> is the game's dist/assets/suits/rigged/<suit>.glb decompressed (meshopt and
quantisation removed, its texture transform folded into the UVs) by tools/suits/refine.mjs, which
also writes the results back into the compressed game file.

What it adds, the way a AAA character pass would:
  occlusion   ambient occlusion baked from the game mesh itself (its single clean surface, in the
              bind pose): contact shadow where the pack meets the back, between plates, under
              straps and pouches, under the arms and between the legs. The scan's own shell is
              double-sided and bakes far too dark (tools/nanonaut/prepare_mesh.py), so it is not
              used; fine cavities already come from the normal map. Rays are short (a few
              centimetres) so only real contact darkens, and it is packed into the red channel of
              the roughness/metal map (glTF's ORM layout), so it costs no extra texture.
  albedo      a gentle unsharp mask that restores crispness the 2K bake softened (panel lines,
              stencils, stitching), limited so it never rings on hard edges.
Outputs: <out_dir>/<suit>-orm.webp, <suit>-albedo.webp and <suit>-ao.png (for review)."""
import bpy, os, sys
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
SOURCE, OUT, SUIT = argv[0], argv[1], argv[2]
AO_DISTANCE = float(os.environ.get('AO_DISTANCE', .06))   # metres
AO_SAMPLES = int(os.environ.get('AO_SAMPLES', 48))
SHARPEN = float(os.environ.get('SHARPEN', .45))


def log(*args):
    print('[refine]', SUIT, *args, flush=True)


def blur(px, radius):
    """Separable box blur, applied twice (close to a Gaussian), on an HxWxC array."""
    out = px
    for _ in range(2):
        for axis in (0, 1):
            padded = np.pad(out, [(radius, radius) if a == axis else (0, 0) for a in range(3)], mode='edge')
            c = np.cumsum(padded, axis=axis, dtype=np.float64)
            zero = np.zeros_like(np.take(c, [0], axis=axis))
            c = np.concatenate([zero, c], axis=axis)
            n = out.shape[axis]
            out = (np.take(c, np.arange(2 * radius + 1, 2 * radius + 1 + n), axis=axis) - np.take(c, np.arange(0, n), axis=axis)) / (2 * radius + 1)
    return out.astype(np.float32)


def pixels(image):
    w, h = image.size
    a = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def save(array, name, fmt, quality=92, colorspace='sRGB'):
    h, w = array.shape[:2]
    image = bpy.data.images.new(name, w, h, alpha=True)
    image.colorspace_settings.name = colorspace
    image.pixels.foreach_set(np.ascontiguousarray(array, np.float32).ravel())
    path = os.path.join(OUT, name + ('.webp' if fmt == 'WEBP' else '.png'))
    image.filepath_raw = path
    image.file_format = fmt
    scene = bpy.context.scene
    scene.render.image_settings.quality = quality
    image.save(quality=quality) if fmt == 'WEBP' else image.save()
    log('wrote', path, os.path.getsize(path))
    return path


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = AO_SAMPLES
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    mesh = next(o for o in scene.objects if o.type == 'MESH')
    for o in scene.objects:
        if o.type == 'ARMATURE':
            o.data.pose_position = 'REST'  # the bind pose: arms out, nothing pressed together
    material = mesh.active_material
    nodes = material.node_tree.nodes
    images = {n.image.name: n.image for n in nodes if n.type == 'TEX_IMAGE' and n.image}
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    def linked(socket):
        stack = [socket]
        while stack:
            s = stack.pop()
            for link in s.links:
                node = link.from_node
                if node.type == 'TEX_IMAGE':
                    return node.image
                stack.extend(i for i in node.inputs if i.is_linked)
        return None
    albedo_img, mr_img = linked(bsdf.inputs['Base Color']), linked(bsdf.inputs['Roughness'])
    log('images', list(images), 'albedo', albedo_img and albedo_img.name, 'mr', mr_img and mr_img.name)
    size = albedo_img.size[0]

    # Occlusion from the game mesh, short rays.
    scene.world = scene.world or bpy.data.worlds.new('World')
    scene.world.light_settings.distance = AO_DISTANCE
    ao_img = bpy.data.images.new(SUIT + '-ao-bake', size, size, alpha=False, float_buffer=True)
    ao_img.colorspace_settings.name = 'Non-Color'
    target = nodes.new('ShaderNodeTexImage')
    target.image = ao_img
    for n in nodes:
        n.select = False
    target.select = True
    nodes.active = target
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    scene.render.bake.margin = 12
    scene.render.bake.margin_type = 'EXTEND'
    log('baking occlusion', size, 'px,', AO_SAMPLES, 'samples,', AO_DISTANCE, 'm')
    bpy.ops.object.bake(type='AO')
    ao = pixels(ao_img)[..., 0]
    # Soften the bake's noise a touch; keep contact shadows soft-edged.
    ao = blur(ao[..., None], 1)[..., 0]
    log('occlusion mean %.3f, 5th percentile %.3f' % (float(ao.mean()), float(np.percentile(ao, 5))))
    save(np.dstack([ao, ao, ao, np.ones_like(ao)]), SUIT + '-ao', 'PNG', colorspace='Non-Color')

    # ORM: occlusion in red, the scan's roughness (green) and metal (blue) unchanged.
    mr = pixels(mr_img)
    orm = mr.copy()
    orm[..., 0] = ao
    orm[..., 3] = 1
    save(orm, SUIT + '-orm', 'WEBP', quality=94, colorspace='Non-Color')

    # Albedo: a limited unsharp mask on luminance detail.
    base = pixels(albedo_img)
    rgb = base[..., :3]
    detail = rgb - blur(rgb, 2)
    limit = .08
    sharp = np.clip(rgb + np.clip(detail * SHARPEN, -limit, limit), 0, 1)
    save(np.dstack([sharp, base[..., 3:]]), SUIT + '-albedo', 'WEBP', quality=92)


main()
