#!/usr/bin/env python3
"""Puts together the extension for other people: hifz-focus/ with the listening page's public
address in place of this computer's. The result is deploy/extension/ and deploy/khalwa-<version>.zip
(what the Chrome Web Store is given: manifest.json at the top of the zip).

Usage: python3 -I tools/build-store.py
"""
import json
import pathlib
import re
import shutil
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "hifz-focus"
OUT = ROOT / "deploy" / "extension"
LOCAL = "http://localhost:8765/"
PUBLIC = "https://khalwa.ai/listen/"
# Listening out of sight (hifz-focus/listen/hidden.html, the "offscreen" permission) only works
# against a listening page on this computer so far (shared.js, LISTEN_HIDDEN), so the public
# build leaves the page and the permission out: a permission nothing uses doesn't pass review.
# To publish it: khalwa.ai must let the published extension frame the listening page, the
# Quran Lab key must name chrome-extension://<the store's id>, and Quran Lab's question about
# sharing recordings must have a place where it is seen. Then set this to True.
HIDDEN_LISTENING = False
LEFT_OUT = shutil.ignore_patterns(".DS_Store", "README.md", "check.html", "check.js", "check.css", *([] if HIDDEN_LISTENING else ["hidden.html", "hidden.js"]))


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(SRC, OUT, ignore=LEFT_OUT)
    changed = {}
    for p in OUT.rglob("*"):
        if p.suffix in {".js", ".json", ".html"}:
            s = p.read_text()
            if LOCAL in s:
                changed[p.name] = s.count(LOCAL)
                p.write_text(s.replace(LOCAL, PUBLIC))
    assert changed == {"shared.js": 1, "manifest.json": 4}, changed
    manifest = json.loads((OUT / "manifest.json").read_text())
    if not HIDDEN_LISTENING:
        assert "offscreen" in manifest["permissions"]
        manifest["permissions"].remove("offscreen")
        (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
        assert 'LISTEN_HIDDEN = BRIDGE_URL.startsWith("http://")' in (OUT / "shared.js").read_text()
    for p in OUT.rglob("*"):
        if p.is_file() and p.suffix in {".js", ".json", ".html", ".css"}:
            s = p.read_text()
            assert "localhost" not in s, p
            assert not re.search(r"q(lk|ls|la)_v1_", s), p
    target = ROOT / "deploy" / f"khalwa-{manifest['version']}.zip"
    target.unlink(missing_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(OUT.rglob("*")):
            if p.is_file():
                z.write(p, p.relative_to(OUT))
    print(manifest["name"], manifest["version"], changed, target.relative_to(ROOT), target.stat().st_size, "bytes")


main()
