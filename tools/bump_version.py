"""Stamp a new ?v= on the stylesheet, the main script and every relative
import, so browsers load the new files right after a deploy instead of
cached old ones. Run before each commit that changes css/ or js/:

    python tools/bump_version.py
"""
import pathlib, re, time

root = pathlib.Path(__file__).resolve().parent.parent
v = format(int(time.time()), 'x')

def stamp(path, pattern):
    p = root / path
    s = p.read_text(encoding='utf-8')
    s2 = re.sub(pattern, lambda m: f'{m.group(1)}?v={v}{m.group(2)}', s)
    if s2 != s:
        p.write_text(s2, encoding='utf-8', newline='\n')

stamp('index.html', r'((?:href|src)="(?:css|js)/[\w.-]+\.(?:css|js))(?:\?v=\w+)?(")')
for js in (root / 'js').glob('*.js'):
    stamp(js.relative_to(root), r"""(from\s+['"]\./[\w.-]+\.js)(?:\?v=\w+)?(['"])""")
print('version', v)
