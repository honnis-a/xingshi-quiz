#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 https://xa68clfr.html2.link/ 的首页源码中提取内嵌题库。

用法:
    python3 tools/extract_questions.py                 # 在线抓取
    python3 tools/extract_questions.py recon/index.html  # 从已保存的 HTML 提取
输出:
    data/questions.json   完整结构化题库（含答案、分值）
    data/questions.csv    Excel 友好（UTF-8-BOM）
    data/questions.md     人类可读版（带答案）
"""
import csv
import json
import re
import ssl
import subprocess
import sys
import urllib.request
from pathlib import Path

URL = "https://xa68clfr.html2.link/"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

TYPE_NAME = {"single": "单选题", "multi": "多选题", "judge": "判断题"}


UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")


def fetch(url: str) -> str:
    # 优先用系统 curl（走系统证书库）；不可用时退回 urllib（本机 Python 可能缺 CA 根证书）
    try:
        out = subprocess.run(
            ["curl", "-sS", "-L", "--max-time", "30", "-A", UA, url],
            capture_output=True, check=True, timeout=40)
        text = out.stdout.decode("utf-8", "replace")
        if text.strip():
            return text
    except Exception:
        pass
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
            return r.read().decode("utf-8", "replace")
    except urllib.error.URLError as e:
        if "CERTIFICATE_VERIFY_FAILED" not in str(e):
            raise
        ctx = ssl._create_unverified_context()  # 仅证书链缺失时的兜底
        with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
            return r.read().decode("utf-8", "replace")


def extract_questions(html: str):
    # 主脚本里题库是唯一的 `const QUESTIONS = [...];` 字面量
    m = re.search(r"const QUESTIONS\s*=\s*(\[.*?\]);\s*\n\s*const BY_ID", html, re.S)
    if not m:
        raise SystemExit("未找到 QUESTIONS 数组，页面结构可能已变化")
    questions = json.loads(m.group(1))
    # 顺带取出主脚本与存储键，供报告引用
    script = next((s for s in re.findall(r"<script>(.*?)</script>", html, re.S)
                   if "const QUESTIONS" in s), None)
    store = re.search(r"const STORE_KEY\s*=\s*'([^']+)'", html)
    meta = {
        "storeKey": store.group(1) if store else None,
        "scriptBytes": len(script.encode("utf-8")) if script else None,
    }
    return questions, meta


def option_letter_map(q):
    return {o["key"]: o["text"] for o in q["options"]}


def main():
    if len(sys.argv) > 1:
        html = Path(sys.argv[1]).read_text(encoding="utf-8", errors="replace")
        source = str(Path(sys.argv[1]))
    else:
        html = fetch(URL)
        source = URL

    questions, meta = extract_questions(html)
    DATA.mkdir(exist_ok=True)

    # 1) JSON
    payload = {
        "source": URL,
        "extractedFrom": source,
        "storeKey": meta["storeKey"],
        "total": len(questions),
        "fullScore": round(sum(q["score"] for q in questions), 1),
        "questions": questions,
    }
    (DATA / "questions.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    # 2) CSV
    with open(DATA / "questions.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "no", "type", "typeName", "score", "question",
                    "options", "answer", "answerText", "analysis"])
        for q in questions:
            om = option_letter_map(q)
            ans_text = " | ".join(f"{k}.{om.get(k, '?')}" for k in q["answer"])
            opts = " | ".join(f"{o['key']}.{o['text']}" for o in q["options"])
            w.writerow([q["id"], q["no"], q["type"], TYPE_NAME.get(q["type"], q["type"]),
                        q["score"], q["q"], opts, q["answer"], ans_text, q.get("analysis", "")])

    # 3) Markdown
    lines = ["# 形势与政策 · 计分刷题 — 题库提取", "",
             f"- 来源：{URL}",
             f"- 题量：{len(questions)}（单选 {sum(q['type']=='single' for q in questions)} / "
             f"多选 {sum(q['type']=='multi' for q in questions)} / "
             f"判断 {sum(q['type']=='judge' for q in questions)}）",
             f"- 满分：{sum(q['score'] for q in questions):.1f}", ""]
    for q in questions:
        lines.append(f"### 第 {q['no']} 题（{TYPE_NAME.get(q['type'], q['type'])}，{q['score']} 分）")
        lines.append("")
        lines.append(q["q"])
        lines.append("")
        for o in q["options"]:
            lines.append(f"- {o['key']}. {o['text']}")
        lines.append("")
        lines.append(f"**答案：{q['answer']}**")
        if q.get("analysis"):
            lines.append("")
            lines.append(f"解析：{q['analysis']}")
        lines.append("")
    (DATA / "questions.md").write_text("\n".join(lines), encoding="utf-8")

    print(f"[+] 提取完成：{len(questions)} 题，满分 {sum(q['score'] for q in questions):.1f} 分")
    print(f"    - {DATA / 'questions.json'}")
    print(f"    - {DATA / 'questions.csv'}")
    print(f"    - {DATA / 'questions.md'}")
    print(f"[+] STORE_KEY = {meta['storeKey']}，主脚本 {meta['scriptBytes']} 字节")


if __name__ == "__main__":
    main()
