# make_transparent.py
from PIL import Image
import os

for f in os.listdir('.'):
    if not f.endswith('.png'):
        continue
    img = Image.open(f).convert('RGBA')
    data = img.getdata()
    new_data = []
    for r, g, b, a in data:
        # 흰색에 가까운 픽셀을 투명하게
        if r > 240 and g > 240 and b > 240:
            new_data.append((255, 255, 255, 0))
        else:
            new_data.append((r, g, b, a))
    img.putdata(new_data)
    img.save(f)
    print(f'✓ {f}')