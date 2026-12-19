#!/usr/bin/env python3
"""Kino: rebake kit/localization/fonts/ridetube-zh-CN.json (the 'cjk' atlas) with every character it had plus every
character of kit/runtime/locales/zh-CN.json and the phone page's Chinese words.

python3 kit/tools/bake_zh.py [path/to/NotoSansSC.ttf]   (default: kit/tools/.font-cache/NotoSansSC.ttf). Needs Pillow.
"""
import hashlib
import json
import sys
from pathlib import Path

import bake_fonts as baker

ROOT = Path(__file__).resolve().parent.parent.parent
OUT = ROOT / 'kit/localization/fonts/ridetube-zh-CN.json'


def main():
    font = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / '.font-cache/NotoSansSC.ttf').resolve()
    from PIL import ImageFont
    baker.load = lambda _name, _var, size: ImageFont.truetype(str(font), size)
    old = json.loads(OUT.read_text(encoding='utf-8'))
    size = old['sizes'][0]['size']
    words = json.loads((ROOT / 'kit/runtime/locales/zh-CN.json').read_text(encoding='utf-8'))
    remote = json.loads((ROOT / 'native/kn-kino-d/remote-strings.json').read_text(encoding='utf-8')).get('zh-CN', {})
    chars = set(chr(int(c)) for c in old['sizes'][0]['glyphs']) | set(''.join(words.values()) + ''.join(remote.values()))
    chars = ''.join(sorted(chars - set('\n\r\t')))
    atlas = baker.bake(font.name, None, size, chars)
    key = hashlib.sha256(json.dumps(atlas, separators=(',', ':')).encode()).hexdigest()[:16]
    data = {'family': old['family'], 'source': old['source'], 'cacheKey': key, 'sizes': [atlas]}
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print('zh-CN: %d glyphs, size %d, %d x %d' % (len(atlas['glyphs']), size, atlas['atlasW'], atlas['atlasH']))


if __name__ == '__main__':
    main()
