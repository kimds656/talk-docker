# gen_svg_data.py
import os, re

files = {
    'search': 'ic_search', 'menu': 'ic_menu', 'send': 'ic_send',
    'attach': 'ic_attach', 'link': 'ic_link', 'linkOnce': 'ic_link_once',
    'star': 'ic_star', 'exit_': 'ic_exit', 'info': 'ic_info',
    'block': 'ic_block', 'friendAdd': 'ic_friend_add',
    'memberAdd': 'ic_member_add', 'chatNew': 'ic_chat_new',
    'callVoice': 'ic_call_voice', 'lecture': 'ic_lecture',
    'settings': 'ic_settings', 'notice': 'ic_notice',
    'logout': 'ic_logout', 'tabContact': 'ic_tab_contact',
    'tabChat': 'ic_tab_chat', 'tabNote': 'ic_tab_note',
    'tabAlarm': 'ic_tab_alarm', 'tabMore': 'ic_tab_more',
}

lines = ['// 자동 생성 — gen_svg_data.py\n// ignore_for_file: lines_longer_than_80_chars\nclass SvgData {\n']
for key, fname in files.items():
    path = f'{fname}.svg'
    if not os.path.exists(path):
        print(f'❌ 없음: {path}')
        continue
    svg = open(path, encoding='utf-8').read().strip()
    svg = svg.replace("'", r"\'")
    lines.append(f"  static const {key} = '{svg}';\n")

lines.append('}\n')

out = '../../lib/widgets/svg_data.dart'
open(out, 'w', encoding='utf-8').writelines(lines)
print(f'✓ {out} 생성 완료')