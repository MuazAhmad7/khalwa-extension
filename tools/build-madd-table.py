#!/usr/bin/env python3
"""Builds hifz-focus/listen/madd-table.js: the lengthening (madd) entries Quran Lab's documented
engine needs (https://sdk.quranlab.ai/skills/quranlab-sdk/ref/engine.md, step 11).

    python3 -I tools/build-madd-table.py <dataset folder> [tests/listen/fixtures]

<dataset folder> holds quran_phonetics.jsonl (about 150 MB), rulings.jsonl and
rule_citations.jsonl of https://huggingface.co/datasets/Quran-Lab/quran-tajweed-phonetics.
The dataset is not kept in the project: only the small table is.

The join: every phone is one unit of the model's reference, except a madd letter, which is one
unit with the vowel before it. With the fixtures folder given, that is checked on every ayah
against the recorded model.reference (reference.json), and the entries are checked against
the `lengthening` of every case of Quran Lab's engine vectors.
"""
import glob, json, os, sys

CLASSES = ["fixed2", "free", "muttasil", "lazim"]
LAZIM = ("R187", "R188", "R011_MUQATTAAT")
MUTTASIL = ("R185_MUTTASIL",)
FREE = ("R186_MUNFASIL", "R189_AARED", "R184_SILAH_KUBRA")
FIXED2_RULES = ("R181_BADAL", "R121_MADD_EWAD", "R180_PAUSAL_GLIDE")
SHOWN = ("quoted", "bayt", "on_cited_page", "located")


def rows(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def first(rules, prefixes):
    return next((r for r in rules if r.startswith(prefixes)), None)


def entry(phone):
    """Class and the rule whose citation shows, as the engine page picks them."""
    rules = [r for r in phone.get("rules", []) if r != "EMIT"]
    for cls, prefixes in (("lazim", LAZIM), ("muttasil", MUTTASIL), ("free", FREE)):
        rule = first(rules, prefixes)
        if rule:
            return cls, rule
    return "fixed2", first(rules, FIXED2_RULES) or ("R180_TABEEI" if "R180_TABEEI" in rules else None)


def main():
    data = sys.argv[1]
    fixtures = sys.argv[2] if len(sys.argv) > 2 else None
    reference = None
    if fixtures:
        reference = {(a[0], a[1]): a[2] for a in json.load(open(os.path.join(fixtures, "reference.json")))["ayahs"]}

    scorings, rules_used, surahs, entries, table = [], [], {}, 0, {}
    for row in rows(os.path.join(data, "quran_phonetics.jsonl")):
        units, items = [], []  # units: the word of each unit, without the word bars
        for p in row["phones"]:
            if p["kind"] == "madd":
                assert units, "a madd letter with no vowel before it"
                if "length" in p:
                    cls, rule = entry(p)
                    items.append({"unit": len(units) - 1, "class": cls, "scoring": p["length"]["scoring"], "rule": rule})
            else:
                units.append(p["word_index"])
        key = (row["surah"], row["ayah"])
        if reference is not None:
            want = reference[key]
            bars = sum(1 for i in range(1, len(units)) if units[i] != units[i - 1])
            assert len(units) == sum(1 for u in want if u != 1) and bars == sum(1 for u in want if u == 1), key
            for it in items:
                assert [u for u in want if u != 1][it["unit"]] in (34, 35, 36), (key, it)
        table[key] = items
        flat = []
        for it in items:
            if it["scoring"] not in scorings:
                scorings.append(it["scoring"])
            if it["rule"] not in rules_used:
                rules_used.append(it["rule"])
            flat += [it["unit"], CLASSES.index(it["class"]), scorings.index(it["scoring"]), rules_used.index(it["rule"])]
        surahs.setdefault(row["surah"], []).append(flat)
        entries += len(items)

    checked = 0
    if fixtures:
        for path in glob.glob(os.path.join(fixtures, "engine-vectors", "*.json")):
            for case in json.load(open(path)).get("cases", []):
                given = (case.get("input") or {}).get("lengthening")
                if given is None or not case.get("ayah") or case.get("kind") != "clean":
                    continue
                mine = [{k: it[k] for k in ("unit", "class", "scoring")} for it in table[tuple(case["ayah"])]]
                assert mine == given, (path, case["id"], mine, given)
                checked += 1

    names = {r["rule_id"]: r for r in rows(os.path.join(data, "rulings.jsonl"))}
    cites = {}
    for c in sorted(rows(os.path.join(data, "rule_citations.jsonl")), key=lambda c: (c["rule_id"], c["n"])):
        if c["rule_id"] in rules_used and c["rule_id"] not in cites and c["status"] in SHOWN:
            cites[c["rule_id"]] = {k: c[k] for k in ("status", "work", "work_ar", "author", "volume", "page", "bayt", "url") if c.get(k) is not None}
    out = {
        "about": "Lengthening entries for Quran Lab's documented engine (step 11), made by tools/build-madd-table.py "
                 "from the dataset Quran-Lab/quran-tajweed-phonetics (NPL-1.2). Per surah, per ayah, flat: unit "
                 "(counted without the word bars), class, scoring, rule.",
        "classes": CLASSES,
        "scorings": scorings,
        "rules": [None if r is None else {"id": r, "ar": names[r]["name_ar"], "en": names[r]["name_en"], "cited": cites.get(r)} for r in rules_used],
        "surahs": [surahs[s] for s in sorted(surahs)],
    }
    here = os.path.dirname(os.path.abspath(__file__))
    target = os.path.join(here, "..", "hifz-focus", "listen", "madd-table.js")
    with open(target, "w", encoding="utf-8") as f:
        f.write("// Made by tools/build-madd-table.py. Do not edit by hand.\n")
        f.write("globalThis.HFMaddTable = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print("%d ayat, %d lengthening entries, %d scorings, %d rules; %s" % (len(table), entries, len(scorings), len(rules_used), "reference checked on every ayah, %d vector cases agree" % checked if fixtures else "not checked"))
    print("wrote", os.path.normpath(target), os.path.getsize(target), "bytes")


main()
