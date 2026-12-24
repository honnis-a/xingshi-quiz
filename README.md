# 形势与政策 · 计分刷题

一个**单文件、纯前端、可离线运行**的刷题页：274 道题（单选 96 / 多选 79 / 判断 99），满分 100.0 分。无需服务器、无需登录，进度和错题本只保存在浏览器 `localStorage`。

- 在线访问（GitHub Pages）：<https://honnis-a.github.io/xingshi-quiz/>
- 离线使用：下载根目录的 [`index.html`](./index.html) 双击用浏览器打开即可；或把 [`dist.zip`](./dist.zip) 发给同学解压即用。

## 功能

- **随机组卷**：单选、多选各自洗牌并重排选项字母（答案同步重映射）；判断题固定 `A.正确 / B.错误` 不随机；题序固定为「单选 → 多选 → 判断」
- **计分**：答对得该题满分（单选 0.3，多选/判断 0.4），答错 0 分，无部分分；总分 100.0
- **错题本**：答错自动收录、按题去重并累计错误次数；支持错题重做（答对自动移除）、导出/导入 JSON 备份
- **成绩页**：本次得分、正确率、按题型得分明细，可筛选「仅看错题」，逐题查看正确答案与你的答案
- **数据本地化**：唯一存储键 `xingshi_docx_score_v1`，不发起任何网络请求

## 目录结构

```
.
├── index.html                  # 可发布版（GitHub Pages 入口，= dist/index.html）
├── dist/index.html             # 可发布版（已清除 html2.link 痕迹，CSP connect-src 'none'）
├── offline/index.html          # 原始离线副本（二次开发源文件）
├── data/
│   ├── questions.json          # 274 题结构化题库（含答案、分值）
│   ├── questions.csv           # Excel 版（UTF-8-BOM）
│   └── questions.md            # 人类可读题库
├── tools/
│   ├── extract_questions.py    # 从原站/本地 HTML 提取题库
│   ├── build_dist.py           # offline/index.html → dist/ 与 dist.zip
│   └── tamper_console.js       # 控制台辅助脚本（演示前端计分可篡改）
├── docs/
│   ├── 逆向报告.md             # 原站架构、题库、计分逻辑、篡改面分析
│   └── 部署说明.md             # GitHub Pages / Cloudflare Pages / nginx 等部署方式
├── recon/                      # 原站抓取证据（首页原件、脚本拆分、响应头）
└── dist.zip                    # 可直接分发的压缩包（build_dist.py 生成）
```

## 本地运行 / 修改

```bash
# 直接打开
open index.html

# 重新提取题库（在线抓取或读取本地 HTML）
python3 tools/extract_questions.py
python3 tools/extract_questions.py recon/index.html

# 修改 offline/index.html 后重新生成发布版与压缩包
python3 tools/build_dist.py
```

- 改题库：编辑 `const QUESTIONS = [...]`（字段 `id / no / type / score / q / options[{key,text}] / answer / analysis`）
- 改计分：`earnedScore()`、`fullScore()` 以及提交事件里的 `rec.score = rec.correct ? q.score : 0`
- 改存储键：`const STORE_KEY = 'xingshi_docx_score_v1'`

## 说明

- 题库来源为公开课程练习题（原站注释：`形势与政策练习题.docx`），页面纯前端，无任何后端接口；「本次得分」仅本地展示，不具权威性。
- `tools/tamper_console.js` 仅用于演示「客户端计分可被本地篡改」，在浏览器控制台粘贴后可 `__forgeResult()` 一键伪造 100 分成绩页。
- `recon/` 下的文件是对原站 `https://xa68clfr.html2.link/` 的抓取存档，仅作逆向分析证据，与线上站点无关。
