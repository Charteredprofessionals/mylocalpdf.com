#!/usr/bin/env python3
"""Verify exported PDF contains the black redact rect + white whiteout rect."""
import base64, json, re, zlib

raw = json.load(open('/home/z/my-project/scripts/export_b64.json'))
pdf = base64.b64decode(raw['data']['result'])
txt = pdf.decode('latin-1')

streams = []
for m in re.finditer(r'stream\r?\n', txt):
    start = m.end()
    end = txt.find('endstream', start)
    if end == -1:
        continue
    data = txt[start:end]
    try:
        streams.append(zlib.decompress(data.encode('latin-1')).decode('latin-1'))
    except Exception:
        pass  # not flate (font, image, etc.)

content = '\n'.join(streams)
colors = sorted(set(re.findall(r'([\d.]+) ([\d.]+) ([\d.]+) rg', content)))
rects = re.findall(r'([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re', content)
fills = len(re.findall(r'\bf\b', content))

print('header:', txt[:8])
print('flate streams inflated:', len(streams))
print('rg colors used:', colors)
print('rect operators:', rects)
print('fill ops (f):', fills)
ok_black = '0 0 0 rg' in content
ok_white = '1 1 1 rg' in content
print('BLACK redact rect present:', ok_black)
print('WHITE whiteout rect present:', ok_white)
print('VERDICT:', 'PASS' if (ok_black and ok_white) else 'FAIL')
