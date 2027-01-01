"""Rebuild api/_lib/fonts/, the fonts share cards are drawn with (api/share.js).

Shippori Mincho and Noto Sans JP are cut down to the characters Moto can show:
whole, they would add 14MB to every deployment. Shippori sets the big headline
and covers the jouyou kanji and common words; Noto covers every word in the
dictionary, and stands in for characters Shippori doesn't have.

Needs: pip install fonttools, and the three npm packages unpacked side by side:
  for p in shippori-mincho noto-sans-jp instrument-sans; do
    mkdir -p /tmp/fonts/$p
    npm pack @expo-google-fonts/$p --pack-destination /tmp/fonts
    tar xzf /tmp/fonts/expo-google-fonts-$p-*.tgz -C /tmp/fonts/$p
  done
  python3 scripts/build-share-fonts.py /tmp/fonts
"""
import gzip
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SRC = Path(sys.argv[1])
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "api/_lib/fonts"


def load(path):
    with gzip.open(ROOT / path) as f:
        return json.load(f)


def chars(*ranges):
    return {chr(c) for a, b in ranges for c in range(a, b)}


def subset(source, wanted, target):
    with tempfile.NamedTemporaryFile("w", suffix=".txt", encoding="utf-8") as f:
        f.write("".join(sorted(wanted)))
        f.flush()
        subprocess.check_call(
            ["pyftsubset", str(SRC / source), f"--text-file={f.name}", "--no-hinting",
             "--layout-features=kern", f"--output-file={OUT / target}"]
        )
    print(target, (OUT / target).stat().st_size)


# ASCII, kana and Japanese punctuation, full-width forms.
basic = chars((0x20, 0x7F), (0x3000, 0x3100), (0xFF01, 0xFFA0))
seo = load("api/_lib/seo-data.gzjson")
common = basic | set(seo["joyo"]) | set("".join(seo["words"]))
every = basic | set(seo["joyo"]) | set("".join(w["word"] for w in load("public/data/words.gzjson")))

OUT.mkdir(parents=True, exist_ok=True)
subset("shippori-mincho/package/500Medium/ShipporiMincho_500Medium.ttf", common, "ShipporiMincho-Medium.ttf")
subset("noto-sans-jp/package/600SemiBold/NotoSansJP_600SemiBold.ttf", every, "NotoSansJP-SemiBold.ttf")
for source, target in [("400Regular/InstrumentSans_400Regular", "Regular"), ("600SemiBold/InstrumentSans_600SemiBold", "SemiBold")]:
    shutil.copy(SRC / f"instrument-sans/package/{source}.ttf", OUT / f"InstrumentSans-{target}.ttf")
notices = []
for name in ["shippori-mincho", "noto-sans-jp", "instrument-sans"]:
    notices.append((SRC / name / "package/LICENSE_FONT").read_text(encoding="utf-8").strip())
(OUT / "OFL.txt").write_text(("\n\n" + "-" * 60 + "\n\n").join(notices) + "\n", encoding="utf-8")
