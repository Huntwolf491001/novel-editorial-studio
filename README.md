# 墨枢小说编审台（Novel Editorial Studio）

> 集成 [`novel-editorial-base` v1.2](./base/README.md) 去 AI 味与多题材编审通用底座的 **Antigravity ⇄ Gemini 双 AI 协同桌面编辑器** 与 **MCP App 插件**。

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/Node.js-20%2B-green.svg)
![Python](https://img.shields.io/badge/Python-3.10%2B-yellow.svg)

---

## 一、核心特性

- **三栏一体化工作台**：
  - **左侧**：分卷 → 章节 → **4 类资产树（定稿 FINAL / 历史草稿 / 本章细纲 / 执笔 Prompt）**，支持右键菜单、重命名（`F2`）、安全删除（`Delete`，定稿删除前自动备份本地快照）、手动归卷与一键导入已有文稿（支持 UTF-8 / GBK 多文件、文件夹及整本自动拆章）。
  - **中间**：沉浸式正文编辑区，实时感知编辑区改动、支持 **`prescan.py` 零额度预检抽屉**、查找替换（`Ctrl+F/H`）、本地快照、版本 Diff、**一键分块拆分为独立文件**、手动**「落入定稿」**与**「完成审查」**（先审后起名 + AI 章名建议）。
  - **右侧**：**反重力（编辑）⇄ Gemini（执笔）** 双通道对话栏，支持：
    - **原地直接修改文件**：Gemini 初稿写入编辑区后，反重力直接通过工具原地修订并实时推送到编辑器，显著节省输出额度。
    - **实时剩余额度显示**：基于 `agy usage` 实时显示 5 小时 / 周剩余额度与重置时间。
    - **全自动 Gemini 网页版接力**：保活 `<webview>`（切页签不刷新），自动填入 Prompt → 自动发送 → 监听生成完成 → 自动抓回反重力审查（也支持 Gemini API / 独立干净 `agy` 会话）。
- **交响乐团（Orchestrator）统一设置**：4 分栏设置弹窗，可分别配置规划器（Planner）与执行器（Executor）模型及思考强度（`Low` / `Medium` / `High` / `Extra`）。
- **可挂载知识库系统**：全局可复用知识库（`knowledge/`）+ 本书私有资料库（`books/<slug>/kb/`），自动按相关性召回注入，并支持**一键导出 Gemini 笔记本来源包**（`_gemini_notebook_pack.md`）。
- **自动学习闭环**：监制审校后的修改逐段 Diff 自动沉淀至 `expression_log.md` 与 `style_anchors.md`（满 15 条提醒蒸馏规则），并在下一章 Prompt 中自动回灌。
- **内置 `base/` 通用底座**：完整集成纯 Python 标准库 `novel-editorial-base` v1.2（9 大题材/平台规则包、P1–P6 预检、6 项硬护栏、模板 A–F Prompt 与 18 条精修要点），可独立 CLI 运行。

---

## 二、目录结构

```text
novel-editorial-studio/
├── base/                    # 内置 novel-editorial-base v1.2（纯 Python 标准库，零依赖）
│   ├── AGENTS.md            # AI 编辑开机协议
│   ├── config/              # 通用规则 + 9 个题材/平台规则包
│   ├── docs/                # SOP v1.2、高频词族表、题材指南、模型指纹
│   ├── scripts/             # prescan.py / log_fix.py / init_book.py / list_packs.py
│   ├── templates/           # 故事圣经、角色声纹、文风锚点、Prompt 模板 A–F
│   └── tests/               # Python 底座单元测试
├── backend/                 # 共享后端（core / relay / agy / gemini / knowledge / volumes / import / http / state）
├── mcp/server.mjs           # Antigravity 原生 MCP App Stdio 服务器
├── electron/                # Electron 主进程、Preload 与宽屏 Gemini 历史连接窗口
├── src/                     # React 19 + TypeScript 统一前端（桌面端 + MCP 单文件）
├── bridge/                  # 可选 Tampermonkey 浏览器桥接脚本
├── scripts/                 # Windows 打包与图标脚本
└── tests/                   # Node.js 自动化测试（含隐私零泄露检测）
```

---

## 三、快速开始

### 1. 安装依赖与构建
```bash
git clone https://github.com/Huntwolf491001/novel-editorial-studio.git
cd novel-editorial-studio
npm install
npm run build
```

### 2. 运行
```bash
# 启动 Electron 桌面端
npm start

# 或仅启动本地 Web 服务（http://127.0.0.1:17890）
npm run serve
```

> 默认自动加载仓库内置的 `./base/` 目录作为编审底座；你也可以在「设置 → 目录与同步」中切换到任意本地 `novel-editorial-base` 目录。

### 3. 打包 Windows 独立应用
```bash
npm run package:win
```
打包产物位于 `release/墨枢小说编审/墨枢小说编审.exe`（自动保留 `user-data/`）。如需自动同步到其他运行目录，可设置环境变量 `NOVEL_STUDIO_MIRROR_DIR` 或创建本地忽略文件 `.studio-deploy.local.json`：
```json
{ "mirrorDir": "D:\\YourAppFolder" }
```

### 4. 独立运行 Python 编审底座 CLI
```bash
python -m unittest discover -s base/tests -v
python base/scripts/list_packs.py
python base/scripts/init_book.py --book my_book --title "示例书名" --packs urban_realistic,mystery_thriller
```

### 5. 运行全部测试
```bash
npm run typecheck
npm test        # 全部 Node 集成测试 + 隐私零泄露检查
npm run test:base   # Python 底座单元测试
```

---

## 四、隐私与开源说明

- 本仓库**不包含**任何个人小说文稿、私密设定、聊天记录、本地路径或 API 密钥。
- `.gitignore` 已默认屏蔽 `books/`、`knowledge/`、`base/books/`、`base/knowledge/`、`data/`、`release/`、`dist/` 及 `.studio-deploy.local.json`。
- 自动化测试 [tests/privacy.test.mjs](./tests/privacy.test.mjs) 会在每次测试时扫描仓库，防止误提交私人信息或密钥。
- 开源协议：[MIT](./LICENSE)。
