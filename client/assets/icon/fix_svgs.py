# fix_svgs.py
import re, os

for f in os.listdir('.'):
    if not f.endswith('.svg'):
        continue
    content = open(f, encoding='utf-8').read()

    # path에 stroke 속성이 없으면 currentColor 추가
    def add_stroke(m):
        tag = m.group(0)
        if 'stroke=' not in tag:
            tag = tag.replace('<path', '<path stroke="currentColor"', 1)
        return tag

    content = re.sub(r'<path[^/]*/>', add_stroke, content)
    open(f, 'w', encoding='utf-8').write(content)
    print(f'✓ {f}')

print('완료!')