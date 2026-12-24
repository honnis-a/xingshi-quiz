#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 offline/index.html 清理成可对外发布的 dist/index.html，并打包 dist.zip。

清理内容：
  - 去掉 html2.link 的 og:image / og:url / og:site_name / twitter 卡片 / favicon 外链
  - 改写 og:description
  - 收紧 CSP：禁止一切外部连接（connect-src 'none'），只允许内联脚本/样式
用法：python3 tools/build_dist.py
"""
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "offline" / "index.html"
DIST = ROOT / "dist"
OUT = DIST / "index.html"
ZIP = ROOT / "dist.zip"

TIGHT_CSP = (
    "default-src 'self' data: blob:; "
    "script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "connect-src 'none'; "
    "base-uri 'none'; form-action 'none'; object-src 'none'"
)


def build():
    h = SRC.read_text(encoding="utf-8")

    # 1) 删除平台外链 meta / link（逐行精确匹配，避免误伤业务代码）
    drop_patterns = [
        r'^\s*<meta property="og:image"[^>]*>\s*$',
        r'^\s*<meta property="og:image:width"[^>]*>\s*$',
        r'^\s*<meta property="og:image:height"[^>]*>\s*$',
        r'^\s*<meta property="og:url"[^>]*>\s*$',
        r'^\s*<meta property="og:site_name"[^>]*>\s*$',
        r'^\s*<meta name="twitter:[^"]*"[^>]*>\s*$',
        r'^\s*<link rel="icon"[^>]*>\s*$',
    ]
    for p in drop_patterns:
        h = re.sub(p, "", h, flags=re.M)

    # 2) 改写 og:description
    h = h.replace('content="由 html2.link 托管的网页"', 'content="形势与政策 · 计分刷题（单文件离线版）"')

    # 3) 收紧 CSP
    h, n = re.subn(
        r'<meta http-equiv="Content-Security-Policy" content="[^"]*">',
        f'<meta http-equiv="Content-Security-Policy" content="{TIGHT_CSP}">',
        h, count=1)
    if n != 1:
        raise SystemExit("未找到原始 CSP meta")

    DIST.mkdir(exist_ok=True)
    OUT.write_text(h, encoding="utf-8")

    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.write(OUT, "index.html")

    # 报告
    ext = sorted(set(re.findall(r'https?://[^"\'\s)<>]+', h)))
    print(f"[+] dist/index.html  {len(h)} 字符 / {OUT.stat().st_size} 字节")
    print(f"[+] dist.zip         {ZIP.stat().st_size} 字节，内含: index.html")
    print(f"[+] 剩余外链引用: {ext if ext else '无'}")
    print(f"[+] html2link 字样: {len(re.findall('html2link', h, re.I))} 处")


if __name__ == "__main__":
    build()
