"""Fetches motions from Meshy's animation library for the suits.

    python3 tools/suits/meshy_anim.py <out_dir> <multi-image task id> <action_id>[:Name] ...

Rigs the Meshy model once (Mixamo skeleton with fingers, 1.84 m), then animates it with the
chosen library actions (up to 10 per request, one merged file each). Writes
<out_dir>/meshy-rig.json and <out_dir>/meshy-anim-<n>.glb. meshy_motion.py turns the clips into
the joint-position takes retarget.py reads, so they land on every suit's own skeleton.
The token rides on the proxy (api.meshy.ai), never here."""
import json, os, sys, time
import httpx

out, model_task, actions = sys.argv[1], sys.argv[2], sys.argv[3:]
API = 'https://api.meshy.ai/openapi/v1'
client = httpx.Client(timeout=120, headers={'Authorization': 'Bearer proxy-injected'})


def run(kind, body):
    r = client.post(f'{API}/{kind}', json=body)
    if r.status_code >= 400:
        sys.exit(f'{kind} {r.status_code}: {r.text[:400]}')
    task = r.json()['result']
    while True:
        time.sleep(8)
        t = client.get(f'{API}/{kind}/{task}').json()
        if t.get('status') == 'SUCCEEDED':
            print(kind, task, 'credits', t.get('consumed_credits'), flush=True)
            return t
        if t.get('status') in ('FAILED', 'CANCELED'):
            sys.exit(f'{kind} {t.get("status")}: {json.dumps(t.get("task_error"))}')


rig_path = f'{out}/meshy-rig.json'
if os.path.exists(rig_path):
    rig = json.load(open(rig_path))
else:
    rig = run('rigging', {'input_task_id': model_task, 'height_meters': 1.84, 'skeleton_template': 'mixamo', 'include_fingers': True})
    json.dump(rig, open(rig_path, 'w'), indent=1)
ids = [int(a.split(':')[0]) for a in actions]
names = {int(a.split(':')[0]): a.split(':')[1] for a in actions if ':' in a}
for n in range(0, len(ids), 10):
    batch = ids[n:n + 10]
    t = run('animations', {'rig_task_id': rig['id'], 'action_ids': batch, 'post_process': {'operation_type': 'change_fps', 'fps': 30}})
    path = f'{out}/meshy-anim-{n // 10}.glb'
    open(path, 'wb').write(httpx.get(t['result']['animation_glb_url'], timeout=600, follow_redirects=True).content)
    json.dump({'actions': batch, 'names': [names.get(i, str(i)) for i in batch], 'task': t}, open(path[:-4] + '.json', 'w'), indent=1)
    print('wrote', path, os.path.getsize(path), flush=True)
