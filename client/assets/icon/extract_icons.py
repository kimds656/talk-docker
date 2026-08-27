# extract_icons.py — assets/icon/ 폴더에서 실행
import base64, re, os

for f in os.listdir('.'):
    if not f.endswith('.svg'): continue
    svg = open(f).read()
    m = re.search(r'href="data:image/png;base64,([^"]+)"', svg)
    if m:
        png = base64.b64decode(m.group(1))
        out = f.replace('.svg', '.png')
        open(out, 'wb').write(png)
        print(f'추출: {out}')