"""Regenerates a co-op suit's model with Hunyuan3D 3.1 Pro (multi-view, PBR) on fal.ai.

    python3 tools/suits/regen.py <suit> <out_dir> [--helmet] [--seed N]

Research (Dec 2026) found whole-body generation from several orthographic views gives the most
consistent proportions and materials (part-by-part generation drifts in scale and style and
leaves seams), with the helmet, the character's focal point, optionally generated again on its
own at higher detail and put on the head bone. The views are the concept art in
tools/suits/reference: <suit>.jpg (front, T-pose) and <suit>-back.jpg (back, T-pose). The side
views there are not in the same pose, so they are not used (views must agree).

Each view is cropped to the figure and padded to a square at one shared scale, so front and back
line up. --helmet crops the head instead (the top of the figure) and generates the helmet alone.
The fal key comes from the session's network proxy (queue.fal.run), never from here.
"""
import base64, io, json, sys, time
import numpy as np
import httpx
from PIL import Image

sys.path.insert(0, __file__.rsplit('/', 1)[0])
from concept_common import silhouette  # noqa: E402

suit, out = sys.argv[1], sys.argv[2]
helmet = '--helmet' in sys.argv
seed = int(sys.argv[sys.argv.index('--seed') + 1]) if '--seed' in sys.argv else 7
SHARPEN = ('Sharpen and re-render this exact character at high resolution as a crisp, clean 3D character turnaround '
           'render: identical design, colours, armour pieces, proportions and T-pose; studio lighting, plain light '
           'grey background, ultra detailed, no blur, no noise.')
MODEL = 'fal-ai/hunyuan-3d/v3.1/pro/image-to-3d'


def prepared(path):
    img = Image.open(path).convert('RGB')
    a = np.asarray(img)
    mask = silhouette(img)
    rows, cols = np.where(mask.any(1))[0], np.where(mask.any(0))[0]
    top, bottom, left, right = rows.min(), rows.max(), cols.min(), cols.max()
    if helmet:
        # The head: the top ~14% of the figure, centred on its middle column there.
        h = int((bottom - top) * .15)
        band = mask[top:top + h]
        hc = np.where(band.any(0))[0]
        cx = (hc.min() + hc.max()) // 2
        half = int(h * .62)
        box = (cx - half, top - int(h * .08), cx + half, top - int(h * .08) + 2 * half)
    else:
        pad = int((bottom - top) * .04)
        side = max(bottom - top, right - left) + 2 * pad
        cx, cy = (left + right) // 2, (top + bottom) // 2
        box = (cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2)
    # Letterbox bars (near-black columns or rows) become the backdrop.
    a = a.copy()
    bars = (a.max(2) < 32)
    bg = tuple(int(v) for v in np.median(a[~mask & ~bars], 0))
    a[:, bars.all(0)] = bg
    a[bars.all(1)] = bg
    img = Image.fromarray(a)
    canvas = Image.new('RGB', (box[2] - box[0], box[3] - box[1]), bg)
    canvas.paste(img.crop((max(box[0], 0), max(box[1], 0), min(box[2], img.width), min(box[3], img.height))),
                 (max(0, -box[0]), max(0, -box[1])))
    canvas = canvas.resize((1024, 1024), Image.LANCZOS)
    tag = 'helmet-' if helmet else ''
    view = 'back' if path.endswith('-back.jpg') else 'front'
    canvas.save(f'{out}/{suit}-{tag}{view}-input.png')
    buf = io.BytesIO(); canvas.save(buf, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()


if '--hunyuan21' in sys.argv:
    # The open Hunyuan3D-2.1 on its ZeroGPU Space (the account's token rides on the proxy):
    # front and back views together, with its PBR texture stage.
    import os, shutil
    from gradio_client import Client, handle_file
    for view in ('front', 'back'):
        prepared(f'tools/suits/reference/{suit}' + ('.jpg' if view == 'front' else '-back.jpg'))
    tag = 'helmet-' if helmet else ''
    front, back = f'{out}/{suit}-{tag}front-input.png', f'{out}/{suit}-{tag}back-input.png'
    if '--sharp' in sys.argv:
        # The concept art is small (the figure ~580 px) and JPEG-soft, and the generator can only
        # rebuild what it sees: FLUX.1 Kontext re-renders each view crisp at 1024, design unchanged.
        from huggingface_hub import InferenceClient
        kontext = InferenceClient(provider='fal-ai', api_key='hf_placeholder')
        for view in ('front', 'back'):
            src, dst = f'{out}/{suit}-{tag}{view}-input.png', f'{out}/{suit}-{tag}{view}-sharp.png'
            if not os.path.exists(dst):
                kontext.image_to_image(src, prompt=SHARPEN, model='black-forest-labs/FLUX.1-Kontext-dev',
                                       guidance_scale=2.5, num_inference_steps=40).save(dst)
        front, back = f'{out}/{suit}-{tag}front-sharp.png', f'{out}/{suit}-{tag}back-sharp.png'
    c = Client('tencent/Hunyuan3D-2.1', httpx_kwargs={'timeout': 1200})
    result = c.predict(handle_file(front), handle_file(front), handle_file(back), None, None,
                       50, 5.0, seed, 512, True, 8000, False, api_name='/generation_all')
    # result[1]: the textured model (the Space reduces the shape to 40k faces before texturing;
    # result[0], its untextured shape, is reduced too, so only the textured model is kept).
    name = f'{out}/{suit}{"-helmet" if helmet else ""}{"-s" + str(seed) if "--seed" in sys.argv else ""}'
    for item, path in ((result[1], name + '-hunyuan21.glb'),):
        if not item:
            continue
        remote = item if isinstance(item, str) else item.get('path') or item.get('value')
        if os.path.exists(remote):
            shutil.copy(remote, path)
        else:
            # A path on the Space's own server: fetch it through the Space's file route.
            data = httpx.get(c.src.rstrip('/') + '/gradio_api/file=' + remote, timeout=600, follow_redirects=True)
            data.raise_for_status()
            open(path, 'wb').write(data.content)
        print('wrote', path, flush=True)
    sys.exit(0)

if '--meshy' in sys.argv:
    # Meshy multi-image to 3D (Meshy 7.1): the sharpened front and back views, 2k geometry in T-pose,
    # remeshed to 300k triangles (the high-poly source prepare_mesh.py bakes the game mesh from),
    # 4K PBR textures guided by the same views. The token rides on the proxy (api.meshy.ai).
    import os
    tag = 'helmet-' if helmet else ''
    views = []
    for view in ('front', 'back'):
        prepared(f'tools/suits/reference/{suit}' + ('.jpg' if view == 'front' else '-back.jpg'))
        sharp = f'{out}/{suit}-{tag}{view}-sharp.png'
        if not os.path.exists(sharp):
            from huggingface_hub import InferenceClient
            InferenceClient(provider='fal-ai', api_key='hf_placeholder').image_to_image(
                f'{out}/{suit}-{tag}{view}-input.png', prompt=SHARPEN, model='black-forest-labs/FLUX.1-Kontext-dev',
                guidance_scale=2.5, num_inference_steps=40).save(sharp)
        views.append('data:image/png;base64,' + base64.b64encode(open(sharp, 'rb').read()).decode())
    body = {'image_urls': views, 'texture_image_urls': views, 'ai_model': 'latest', 'geometry_resolution': '2k',
            'should_remesh': True, 'topology': 'triangle', 'target_polycount': 300000,
            # --pose a-pose: the enemy soldier (the Nanonaut) is rigged and animated from an A-pose.
            'pose_mode': sys.argv[sys.argv.index('--pose') + 1] if '--pose' in sys.argv else 't-pose',
            'should_texture': True, 'enable_pbr': True, 'texture_resolution': '4k', 'target_formats': ['glb']}
    api = 'https://api.meshy.ai/openapi/v1/multi-image-to-3d'
    client = httpx.Client(timeout=120, headers={'Authorization': 'Bearer proxy-injected'})
    r = client.post(api, json=body)
    if r.status_code >= 400:
        sys.exit(f'meshy {r.status_code}: {r.text[:400]}')
    task = r.json()['result']
    print('meshy task', task, flush=True)
    while True:
        time.sleep(15)
        t = client.get(f'{api}/{task}').json()
        if t.get('status') == 'SUCCEEDED':
            break
        if t.get('status') in ('FAILED', 'CANCELED'):
            sys.exit(f'meshy {t.get("status")}: {json.dumps(t.get("task_error"))}')
        print('progress', t.get('progress'), flush=True)
    json.dump(t, open(f'{out}/{suit}-{tag}meshy.json', 'w'), indent=1)
    path = f'{out}/{suit}{"-helmet" if helmet else ""}-meshy.glb'
    open(path, 'wb').write(httpx.get(t['model_urls']['glb'], timeout=600, follow_redirects=True).content)
    print('wrote', path, os.path.getsize(path), 'credits', t.get('consumed_credits'), flush=True)
    sys.exit(0)

body = {
    'input_image_url': prepared(f'tools/suits/reference/{suit}.jpg'),
    'back_image_url': prepared(f'tools/suits/reference/{suit}-back.jpg'),
    'generate_type': 'Normal', 'enable_pbr': True,
    'face_count': 300000 if helmet else 800000,
}
client = httpx.Client(timeout=120)
r = client.post(f'https://queue.fal.run/{MODEL}', json=body)
r.raise_for_status()
job = r.json()
print('queued', job.get('request_id'), flush=True)
while True:
    time.sleep(8)
    s = client.get(job['status_url']).json()
    if s.get('status') == 'COMPLETED':
        break
    if s.get('status') not in ('IN_QUEUE', 'IN_PROGRESS'):
        sys.exit(f'failed: {json.dumps(s)[:400]}')
result = client.get(job['response_url']).json()
json.dump(result, open(f'{out}/{suit}{"-helmet" if helmet else ""}-result.json', 'w'), indent=1)
url = (result.get('model_glb') or result.get('model_mesh') or {}).get('url')
if not url:
    files = [v for v in result.values() if isinstance(v, dict) and str(v.get('url', '')).endswith('.glb')]
    url = files[0]['url'] if files else None
if not url:
    sys.exit('no GLB in the result: ' + json.dumps(result)[:400])
data = httpx.get(url, timeout=300, follow_redirects=True).content
path = f'{out}/{suit}{"-helmet" if helmet else ""}-hunyuan31.glb'
open(path, 'wb').write(data)
print('wrote', path, len(data), flush=True)
