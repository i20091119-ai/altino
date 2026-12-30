"""AI 연구실(ai.html) '귀'에 쓰는 음성 특징 모델을 앱 안에 넣는 파일로 만든다(tools/make_mobilenet.py 와 같은 방식).
티처블머신 소리 프로젝트가 쓰는 speech-commands(browser_fft 18w)에서 영어 낱말 머리(dense_2)를 잘라 내고
2000차원 특징(dense_1)만 남긴다. 용량을 줄이려고 큰 가중치는 8비트로 줄인다.

  사용: python3 tools/make_speech.py <model.json 과 shard 들이 있는 폴더>
  원본: https://storage.googleapis.com/tfjs-models/tfjs/speech-commands/v0.4/browser_fft/18w/model.json (Apache-2.0)
"""
import array, base64, json, os, sys
src = sys.argv[1]
m = json.load(open(os.path.join(src, 'model.json')))
topo = m['modelTopology']
cfg = topo.get('model_config', topo)['config']
layers = cfg if isinstance(cfg, list) else cfg['layers']
cut = [l['config']['name'] for l in layers].index('dense_1') + 1
dropped = {l['config']['name'] for l in layers[cut:]}
del layers[cut:]
specs, blob = [], bytearray()
for g in m['weightsManifest']:
    data = b''.join(open(os.path.join(src, p), 'rb').read() for p in g['paths'])
    off = 0
    for w in g['weights']:
        n = 1
        for d in w['shape']: n *= d
        chunk = data[off:off + n * 4]; off += n * 4
        if w['name'].split('/')[0] in dropped: continue
        w = {'name': w['name'], 'shape': w['shape'], 'dtype': 'float32'}
        if n >= 1000:
            v = array.array('f'); v.frombytes(chunk)
            lo, hi = min(v), max(v); scale = (hi - lo) / 255 or 1.0
            w['quantization'] = {'dtype': 'uint8', 'min': lo, 'scale': scale}
            chunk = bytes(max(0, min(255, round((x - lo) / scale))) for x in v)
        specs.append(w); blob += chunk
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'webapp', 'js', 'ai', 'speech_data.js')
with open(out, 'w') as f:
    f.write('// speech-commands browser_fft 18w (Apache-2.0, tfjs-models) — tools/make_speech.py 가 만든 파일. 손으로 고치지 않는다.\n')
    f.write('window.CAMP_SPEECH=' + json.dumps({'topology': topo, 'specs': specs, 'b64': base64.b64encode(bytes(blob)).decode()}, separators=(',', ':')) + ';\n')
print('layers', cut, 'weights', len(specs), 'bytes', len(blob), '->', os.path.getsize(out))
