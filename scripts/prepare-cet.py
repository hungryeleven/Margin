"""Optional maintainer step. Read a verified local ECDICT checkout, never fetch it."""
import csv
from hashlib import sha256
from pathlib import Path
import re
import sys

COMMIT = '39cfb9672c0906b63569e0453c2e6abfb9ab182a'
SHA = 'd1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc'
if len(sys.argv) != 2:
    raise SystemExit(f'Usage: python scripts/prepare-cet.py <path to ecdict.csv at {COMMIT}>')
source = Path(sys.argv[1])
if sha256(source.read_bytes()).hexdigest() != SHA:
    raise SystemExit('Unrecognized ECDICT version')
lists = {'cet4': set(), 'cet6': set()}
with source.open(encoding='utf-8-sig', newline='') as stream:
    for record in csv.DictReader(stream):
        for tag in record['tag'].split():
            if tag in lists:
                word = record['word'].lower()
                if not re.fullmatch("[a-z.'-]+", word):
                    raise SystemExit('Unexpected spelling in ECDICT')
                lists[tag].add(word)
root = Path(__file__).resolve().parents[1] / 'src' / 'client' / 'data'
root.mkdir(exist_ok=True)
for tag, words in lists.items():
    (root / (tag + '.txt')).write_bytes(('\n'.join(sorted(words)) + '\n').encode('ascii'))
    print(tag, len(words))
print('overlap', len(lists['cet4'] & lists['cet6']))
