#!/usr/bin/env python3
"""Puts together what is deployed to https://khalwa.ai (Railway; https://khalwa.up.railway.app still answers too): the website (website/) and,
under /listen/, the listening page (bridge/) with its production key. The result is deploy/site/,
which is git-ignored because it holds that key.

Usage: python3 -I tools/build-site.py
Then:  cd deploy/site && railway up --ci --service khalwa
"""
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "deploy" / "site"
KEY = ROOT / "bridge" / "config.production.js"

# Every host Quran Lab's SDK may use: "The Content-Security-Policy lines your site needs" in its README.
FRAMES = "https://web.quranlab.ai https://web2.quranlab.ai https://web-b.tajweedformer.com https://web-g.tajweedformer.com https://web-a.tajweedformer.com"
APIS = "https://api.quranlab.ai https://api-b.tajweedformer.com https://api-g.tajweedformer.com https://api-a.tajweedformer.com https://*.r2.cloudflarestorage.com"
LISTEN = "; ".join([
    "default-src 'self'",
    f"script-src 'self' {FRAMES} blob:",
    f"frame-src {FRAMES}",
    f"connect-src 'self' {FRAMES} {APIS}",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    f"font-src 'self' data: {FRAMES}",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
])
SITE = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
])

CADDYFILE = f"""{{
	admin off
	persist_config off
	auto_https off
	servers {{
		trusted_proxies static private_ranges
	}}
}}

:{{$PORT:80}} {{
	root * public
	encode zstd gzip

	header {{
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		-Server
	}}

	@listen path /listen /listen/*
	@site not path /listen /listen/*
	header @listen Content-Security-Policy "{LISTEN}"
	header @listen Permissions-Policy "microphone=(self)"
	header @listen Cache-Control no-cache
	header @site Content-Security-Policy "{SITE}"

	file_server
}}
"""


def main():
    if not KEY.exists():
        raise SystemExit(f"{KEY} is missing: it holds the listening page's production key")
    if OUT.exists():
        shutil.rmtree(OUT)
    skip = shutil.ignore_patterns(".DS_Store")
    shutil.copytree(ROOT / "website", OUT / "public", ignore=skip)
    listen = OUT / "public" / "listen"
    listen.mkdir()
    for name in ("index.html", "bridge.js"):
        shutil.copy(ROOT / "bridge" / name, listen / name)
    shutil.copy(KEY, listen / "config.js")
    (listen / "config.js").chmod(0o644)
    (OUT / "Caddyfile").write_text(CADDYFILE)
    for p in sorted(OUT.rglob("*")):
        if p.is_file():
            print(p.relative_to(OUT), p.stat().st_size)


main()
