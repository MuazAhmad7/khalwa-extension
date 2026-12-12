#!/usr/bin/env python3
"""Makes hifz-focus/quran-index.json: what find.js needs to recognise the Quran's text on any page.

The text is quran.com's Uthmani text (api.quran.com, /quran/verses/uthmani), reduced to the
letters that every way of writing the Quran shares (find.js says which): about 200,000 of them,
with how many each word has and how many words each ayah has. Nothing of it can be read as text:
it only says where in the Quran a run of letters on a page belongs.

Usage: python3 -I tools/build-quran-index.py [a saved copy of the API's answer]
"""
import json, pathlib, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "hifz-focus" / "quran-index.json"

# The same table as find.js (kept in step by tests/find-test.mjs): each letter's code, or none.
CODES = {}
for code, letters in {
    "a": "ب", "b": "ت", "c": "ث", "d": "ج", "e": "ح", "f": "خ", "g": "د", "h": "ذ", "i": "ر", "j": "ز",
    "k": "س", "l": "ش", "m": "ص", "n": "ض", "o": "ط", "p": "ظ", "q": "ع", "r": "غ", "s": "ف", "t": "ق",
    "u": "كکڪ", "v": "ل", "w": "م", "x": "نں", "y": "هةہھۃۀۂە",
}.items():
    for ch in letters:
        CODES[ch] = code


def skeleton(word):
    out = []
    for ch in word:
        c = CODES.get(ch)
        if c and (not out or out[-1] != c):
            out.append(c)
    return "".join(out)


def main():
    if len(sys.argv) > 1:
        data = json.loads(pathlib.Path(sys.argv[1]).read_text())
    else:
        with urllib.request.urlopen("https://api.quran.com/api/v4/quran/verses/uthmani", timeout=60) as r:
            data = json.load(r)
    verses = data["verses"]
    assert len(verses) == 6236, len(verses)
    letters = []
    word_letters = []  # per word: how many letters it adds to the run
    ayah_words = []  # per ayah: its words
    surah_ayahs = [0] * 114
    for v in verses:
        surah = int(v["verse_key"].split(":")[0])
        surah_ayahs[surah - 1] += 1
        n = 0
        for token in v["text_uthmani"].split():
            if not any("ء" <= ch <= "ي" or ch == "ٱ" for ch in token):
                continue  # a pause mark or a sign standing alone: not a word
            s = skeleton(token)  # (a letter doubled inside a word is written once; across two words, twice)
            letters.append(s)
            word_letters.append(len(s))
            n += 1
        ayah_words.append(n)
    assert max(word_letters) < 36 and max(ayah_words) < 36 * 36
    b36 = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = {
        "source": "quran.com API, text_uthmani",
        "letters": "".join(letters),
        "wordLetters": "".join(b36[n] for n in word_letters),
        "ayahWords": "".join(b36[n // 36] + b36[n % 36] for n in ayah_words),
        "surahAyahs": surah_ayahs,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=True, separators=(",", ":")))
    print(f"{OUT.relative_to(ROOT)}: {len(out['letters'])} letters, {len(word_letters)} words, {len(ayah_words)} ayahs, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
