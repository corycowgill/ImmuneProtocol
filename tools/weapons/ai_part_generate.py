"""Generates an AI model of one weapon attachment: a FLUX product render, then Meshy image-to-3D.

    python3 tools/weapons/ai_part_generate.py <slot-id> <dir> <roll> [--concept-only]

<slot-id> is a part option as the armory names it (optic-standard, optic-reflex-sight, ...). Rolls
re-draw the concept with another seed. The concept is a strict side profile, front to the left, so
Meshy's model lies along its X axis with the front at -X (ai_part.py turns that onto the weapon's
bore without guessing); --concept-only stops after the picture, to check its direction first. Writes <dir>/<slot-id>-r<roll>.png and .glb (textured: its
colours decide each face's material role in tools/weapons/ai_part.py). Credentials ride on the
proxy (router.huggingface.co, api.meshy.ai)."""
import base64, json, os, sys, time
import httpx

part, out, roll = sys.argv[1], sys.argv[2], int(sys.argv[3])
STYLE = ('Futuristic military sci-fi weapon attachment, AAA game asset, dark anodized gunmetal aluminium with '
         'machined steel details, crisp chamfered edges, screws, no text, no logos. Strict side profile view, '
         'orthographic, the front of the device pointing to the left, plain white background, soft studio '
         'lighting, sharp focus, high detail.')
PROMPTS = {
    'optic-standard': 'A holographic weapon sight: an open squared hood, a large rectangular window you can see straight '
                      'through from back to front, one thin glass pane inside, ribbed side walls, windage and elevation '
                      'knobs, a battery cap, on a short rail clamp mount.',
    'optic-reflex-sight': 'A compact open reflex red-dot sight: a single angled glass pane in a thin hooded frame on a '
                          'low profile rail mount, small adjustment screws.',
    'optic-marksman-optic': 'A compact 3x tactical rifle scope with an integrated one-piece rail mount: short tube, '
                            'flared objective bell, eyepiece, top and side turrets.',
    'muzzle-standard': 'A short threaded muzzle brake for a rifle barrel: a cylinder with a row of side vent ports '
                       'and a knurled rear collar, seen from the side.',
    'muzzle-compensator': 'A rifle muzzle compensator: a cylinder with large top and side gas ports and slots, a '
                          'knurled rear collar, seen from the side.',
    'muzzle-flash-hider': 'A four-prong rifle flash hider: four long open tines around the bore, a knurled rear '
                          'collar, seen from the side.',
}
concept = f'{out}/{part}-r{roll}.png'
if roll >= 3 and not os.path.exists(concept):
    # From the game's own part (tools/weapons/part_views.py renders <dir>/<slot-id>-ref.png): FLUX.1
    # Kontext re-draws it as detailed hardware in the same shape and view, so the model Meshy makes
    # resembles the part it replaces closely enough for ai_part.py to find its orientation.
    from huggingface_hub import InferenceClient
    kontext = InferenceClient(provider='fal-ai', api_key='hf_placeholder')
    kontext.image_to_image(f'{out}/{part}-ref.png', prompt=(
        'Re-render this exact object as a highly detailed photorealistic AAA game weapon attachment: same shape, '
        'proportions, parts and camera view. ' + PROMPTS[part] + ' Dark anodized gunmetal, machined steel '
        'screws and knobs, crisp chamfered edges, clear glass, no text. Plain white background, studio light.'),
        model='black-forest-labs/FLUX.1-Kontext-dev', guidance_scale=3.0, num_inference_steps=40, seed=roll).save(concept)
if not os.path.exists(concept):
    from huggingface_hub import InferenceClient
    flux = InferenceClient(provider='fal-ai', api_key='hf_placeholder')
    flux.text_to_image(PROMPTS[part] + ' ' + STYLE, model='black-forest-labs/FLUX.1-dev', width=1024, height=1024,
                       seed=roll * 101, num_inference_steps=32, guidance_scale=3.5).save(concept)
if '--concept-only' in sys.argv:
    print('concept', concept)
    sys.exit(0)
API = 'https://api.meshy.ai/openapi/v1/image-to-3d'
client = httpx.Client(timeout=120, headers={'Authorization': 'Bearer proxy-injected'})
image = 'data:image/png;base64,' + base64.b64encode(open(concept, 'rb').read()).decode()
r = client.post(API, json={'image_url': image, 'ai_model': 'latest', 'geometry_resolution': '2k', 'should_remesh': True,
                           'topology': 'triangle', 'target_polycount': 60000, 'should_texture': True, 'enable_pbr': True,
                           'texture_resolution': '2k', 'target_formats': ['glb']})
if r.status_code >= 400:
    sys.exit(f'meshy {r.status_code}: {r.text[:300]}')
task = r.json()['result']
while True:
    time.sleep(10)
    t = client.get(f'{API}/{task}').json()
    if t.get('status') == 'SUCCEEDED':
        break
    if t.get('status') in ('FAILED', 'CANCELED'):
        sys.exit(f'meshy {t.get("status")}: {json.dumps(t.get("task_error"))}')
path = f'{out}/{part}-r{roll}.glb'
open(path, 'wb').write(httpx.get(t['model_urls']['glb'], timeout=600, follow_redirects=True).content)
print('wrote', path, os.path.getsize(path), 'credits', t.get('consumed_credits'), flush=True)
