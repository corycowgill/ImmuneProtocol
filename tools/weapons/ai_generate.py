"""Generates an AI rebuild of a weapon body with Meshy, from tools/weapons/concept_views.py's views.

    python3 tools/weapons/ai_generate.py <weapon> <dir> <roll>

Rolls differ in what Meshy is given, so rerolls explore rather than repeat:
  1  the four exact renders (left, right, top, three-quarter), image enhancement off: most faithful
  2  the same views, image enhancement on: Meshy sharpens and details them itself
  3  the left and right renders re-rendered by FLUX.1 Kontext as detailed, realistic hardware
Geometry only (the game's kit materials replace any texture): <dir>/<weapon>-r<roll>.glb.
The token rides on the proxy (api.meshy.ai)."""
import base64, json, os, sys, time
import httpx

weapon, out, roll = sys.argv[1], sys.argv[2], int(sys.argv[3])
API = 'https://api.meshy.ai/openapi/v1/multi-image-to-3d'
DETAIL = ('Re-render this exact weapon part as a highly detailed, photorealistic AAA game weapon model: keep exactly '
          'the same silhouette, proportions, parts and layout, add machined detail, crisp chamfered edges, screws and '
          'panel lines. No text or lettering. Plain light grey background, studio light, sharp focus.')


def data_uri(path):
    return 'data:image/png;base64,' + base64.b64encode(open(path, 'rb').read()).decode()


views = ['left', 'right', 'top', '34']
paths = [f'{out}/{weapon}-{v}.png' for v in views]
if roll == 3:
    from huggingface_hub import InferenceClient
    kontext = InferenceClient(provider='fal-ai', api_key='hf_placeholder')
    paths = []
    for v in ('left', 'right'):
        dst = f'{out}/{weapon}-{v}-detail.png'
        if not os.path.exists(dst):
            kontext.image_to_image(f'{out}/{weapon}-{v}.png', prompt=DETAIL, model='black-forest-labs/FLUX.1-Kontext-dev',
                                   guidance_scale=2.6, num_inference_steps=40, seed=7).save(dst)
        paths.append(dst)
body = {'image_urls': [data_uri(p) for p in paths], 'ai_model': 'latest', 'geometry_resolution': '2k',
        'should_remesh': True, 'topology': 'triangle', 'target_polycount': 200000, 'should_texture': False,
        'image_enhancement': roll == 2, 'target_formats': ['glb']}
client = httpx.Client(timeout=120, headers={'Authorization': 'Bearer proxy-injected'})
r = client.post(API, json=body)
if r.status_code >= 400:
    sys.exit(f'meshy {r.status_code}: {r.text[:300]}')
task = r.json()['result']
while True:
    time.sleep(12)
    t = client.get(f'{API}/{task}').json()
    if t.get('status') == 'SUCCEEDED':
        break
    if t.get('status') in ('FAILED', 'CANCELED'):
        sys.exit(f'meshy {t.get("status")}: {json.dumps(t.get("task_error"))}')
path = f'{out}/{weapon}-r{roll}.glb'
open(path, 'wb').write(httpx.get(t['model_urls']['glb'], timeout=600, follow_redirects=True).content)
print('wrote', path, os.path.getsize(path), 'credits', t.get('consumed_credits'), flush=True)
