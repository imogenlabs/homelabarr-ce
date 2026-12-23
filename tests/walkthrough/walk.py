#!/usr/bin/env python3
"""Turn a page's instructions into what a customer would type: every bash block of a section, in order.

walk.py PAGE SECTION OUT_DIR : writes 1.sh, 2.sh, ... one per sign-in. A line that says to log out and
back in starts the next one. YOUR-SERVER-IP becomes $IP, the one change the pages ask for. Each script
prints every command, and stops with an error at the first one that fails.
"""
import pathlib
import re
import shlex
import sys

page, section, out = sys.argv[1:4]
found = re.search(rf'^(##+) {re.escape(section)}[^\n]*$(.*?)(?=^##(?!#)|^\1(?!#)|\Z)', pathlib.Path(page).read_text(), re.M | re.S)
if not found:
    sys.exit(f'no section {section!r} in {page}')

out = pathlib.Path(out)
out.mkdir(parents=True, exist_ok=True)
count = 0
for part in re.split(r'\*\*Log out and back in\*\*', found.group(2)):
    # Blocks inside a collapsed or indented note are asides, not steps.
    commands = '\n'.join(re.findall(r'^```bash\s*\n(.*?)^```', part, re.M | re.S))
    if not commands.strip():
        continue
    count += 1
    script = ["IP=$(hostname -I | awk '{print $1}')"]
    for line in re.sub(r'\\\n\s*', '', commands).splitlines():
        if line.strip() and not line.lstrip().startswith('#'):
            line = line.replace('YOUR-SERVER-IP', '$IP')
            script += [f'echo {shlex.quote("$ " + line)}', line, 'code=$?; [ $code = 0 ] || { echo "FAILED ($code)"; exit 1; }']
    (out / f'{count}.sh').write_text('\n'.join(script) + '\n')
if not count:
    sys.exit(f'no commands in {section!r} of {page}')
print(f'{page} "{section}": {count} sign-in(s)')
