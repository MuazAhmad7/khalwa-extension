#!/usr/bin/env python3
"""Writes hifz-focus/text/indopak.json: the IndoPak text of every ayah, for the caption's IndoPak script.

    python3 -I tools/build-indopak.py <the folder holding hafs-nastaliq-0.10.zip>

The text is the King Fahd Glorious Quran Printing Complex's own, written for its own typeface
"KFGQPC Nastaleeq" (Hafs, version 0.10) and published with it in one download:

    https://qurancomplex.gov.sa/fonts/hafs-nastaliq   (hafs-nastaliq-0.10.zip, SHA-256 below)

quran.com's IndoPak texts can't be used with that typeface: they are written for changed copies
of it (letters moved to other code points, whole words drawn by private signs), and the
typeface's licence allows it to be passed on only unchanged.

Nothing of the text is changed here. The document is read as it is (macOS's textutil turns the
.doc into plain text), cut into surahs at its 114 headings and into ayahs at the ayah numbers,
and checked: 114 surahs, each with the number of ayahs chapters.js gives, numbers in order.
An ayah is kept without its number and without the sign written on the number.
"""
import hashlib, json, pathlib, re, subprocess, sys, tempfile, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
ZIP_NAME = "hafs-nastaliq-0.10.zip"
ZIP_SHA256 = "56543ae78f1792b6b8911ba57dd70fb542a311ac0339b1f85563ff446d021442"  # as printed on the Complex's page
DOC_NAME = "HafsNastaleeq Ver10.doc"
OUT = ROOT / "hifz-focus" / "text" / "indopak.json"
DIGITS = "٠١٢٣٤٥٦٧٨٩"
BASMALA_MARK = "؀"  # the document ends the basmala line before a surah with this


def ayah_counts():
    src = (ROOT / "hifz-focus" / "chapters.js").read_text(encoding="utf-8")
    counts = [int(n) for n in re.findall(r'\["[^"]+",\s*(\d+)\]', src)]
    assert len(counts) == 114 and sum(counts) == 6236, "chapters.js"
    return counts


def plain_text(zip_path):
    data = zip_path.read_bytes()
    got = hashlib.sha256(data).hexdigest()
    assert got == ZIP_SHA256, f"{zip_path.name} is not the Complex's file (SHA-256 {got})"
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        with zipfile.ZipFile(zip_path) as z:
            (tmp / "in.doc").write_bytes(z.read(DOC_NAME))
        subprocess.run(["/usr/bin/textutil", "-convert", "txt", "-output", str(tmp / "out.txt"), str(tmp / "in.doc")], check=True)
        return (tmp / "out.txt").read_text(encoding="utf-8")


def surahs_of(text):
    lines = [l.strip() for l in re.split(r"[\n\r\x0b\x0c  ]+", text) if l.strip()]
    surahs = []
    for line in lines:
        if "سُوْرَةُ" in line and len(line) < 60:
            surahs.append([])
        elif surahs:
            surahs[-1].append(line)
    assert len(surahs) == 114, f"{len(surahs)} surah headings"
    return surahs


def ayahs_of(number, lines, count):
    if lines and lines[0].endswith(BASMALA_MARK):
        lines = lines[1:]
    else:
        assert number in (1, 9), f"surah {number}: no basmala line"
    text = " ".join(lines)
    assert BASMALA_MARK not in text, f"surah {number}: a basmala inside"
    parts = re.split("([%s]+)\\S*" % DIGITS, text)  # ..., ayah, its number, ayah, its number, ...
    ayahs = []
    for i in range(0, len(parts) - 1, 2):
        n = int("".join(str(DIGITS.index(c)) for c in parts[i + 1]))
        if n != len(ayahs) + 1:
            # After the last surah the document has its own closing line, with a number in it.
            assert number == 114 and len(ayahs) == count, f"surah {number}: {n} after {len(ayahs)}"
            break
        ayah = " ".join(parts[i].split())
        assert ayah, f"{number}:{n} is empty"
        ayahs.append(ayah)
    assert len(ayahs) == count, f"surah {number}: {len(ayahs)} ayahs, not {count}"
    return ayahs


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    counts = ayah_counts()
    surahs = surahs_of(plain_text(pathlib.Path(sys.argv[1]) / ZIP_NAME))
    out = {
        "source": "King Fahd Glorious Quran Printing Complex, the text published with its typeface KFGQPC Nastaleeq (Hafs) 0.10, https://qurancomplex.gov.sa/fonts/hafs-nastaliq",
        "sha256": ZIP_SHA256,
        "surahs": [ayahs_of(i + 1, lines, counts[i]) for i, lines in enumerate(surahs)],
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: 114 surahs, {sum(len(s) for s in out['surahs'])} ayahs, {OUT.stat().st_size} bytes")


main()
