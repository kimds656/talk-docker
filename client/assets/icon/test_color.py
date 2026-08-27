# test_color.py - currentColor를 실제 색상으로 고정
import os

for f in os.listdir('.'):
    if not f.endswith('.svg'): continue
    c = open(f, encoding='utf-8').read()
    c = c.replace('currentColor', '#5A7A9A')
    open(f, 'w', encoding='utf-8').write(c)
    print(f'✓ {f}')