# novel-editorial-base｜中文小说去 AI 味与多题材编审通用底座

一套面向**长篇多书连载**、零外部依赖（纯 Python 3.12 标准库）的**中文小说去 AI 味审查、多题材防串台与 Prompt 工程通用底座**。

克隆到任意新对话或本地环境后，配合 AI（扮演**中文文学编辑 + AI Prompt 工程师**）与外部执笔大模型（Gemini App / DeepSeek / Claude / GPT），即可用统一标准同时维护多本不同题材的小说，**每本书设定独立隔离、绝不串味**。

---

## 一、核心设计思路

1. **只靠禁用词表治不好 AI 味**：综合中文大规模对照语料研究（520 万字实测）、叙事结构研究（StoryScope）与中文口语压缩研究（`syydaniel/renwei`），AI 味来自四个层面——高频套词与“不敢重复”、欧化句式与模型标点指纹、**塑料双字书面动词与压缩腔**、以及急于点题/无代价闭环的叙事骨架。
2. **脚本先举证，编辑做精读，监制拍板审美**：用零额度的 `prescan.py` 秒级扫出可量化雷区、跨章复读词、护栏缺词与改稿异常飙升，把 Token 留给真正的文学判断与活人感打磨。
3. **规则模块化，按书叠加题材包**：通用底座（`rules.base.json`）处理所有小说共有的 P1–P6 毛病；**9 个可插拔题材与平台包**按需叠加，写现代都市不会误伤“五分钟/两公里”，写科幻放行合法技术参数，写西幻则严拦截“两秒/尺骨/朝廷/真气”。
4. **根治纠正后的“反向自证清白”（P6）**：不在原窗口训斥旧错，L3/L4 重写一律另开新对话使用 Clean-Slate Prompt，并用 `prescan.py --before` 监控否定词飙升。
5. **v1.1 → v1.2 实战升级**：在 **7 步迭代学习闭环**、**正常高频词 7 大词族密度表**（不机械清零）、纯 `text` 代码块交付与默认“只记章节数字”基础上，v1.2 新增 **`drafts/` 与 `finals/` 物理分离**、**18 条跨题材活人感精修要点**、**6 项硬护栏实测核对表**、`prescan.py` 自动监控**突发/用力副词词族**（软上限 ≤2.5/千字）、**同窗口精简续写 vs 干净新对话五胶囊**双轨 Prompt、**零二次修改不复述全文**省额度交付规则，以及备选的**《精简修改单》省额度协作模式**。

---

## 二、目录结构

```text
novel-editorial-base/
├── AGENTS.md                        # 新对话 AI 开机自启协议（克隆后先读它）
├── README.md                        # 人类使用指南与速查手册
├── LICENSE                          # MIT License
├── .gitignore                       # 默认忽略 books/*/drafts/、books/*/finals/ 与敏感凭证
├── config/
│   ├── rules.base.json              # 通用 P1–P6 规则、书面动词表、突发/用力副词词族与阈值
│   └── packs/                       # 9 个可插拔题材与平台规则包
│       ├── western_fantasy.json     # 西幻（禁公制/现代医学/修仙中式串台）
│       ├── furry_beastfolk.json     # 福瑞 / 兽人（高频萌点词控频防腻）
│       ├── xianxia_xuanhuan.json    # 东方玄幻 / 仙侠（禁现代词/西幻词/爽文陈词）
│       ├── urban_realistic.json     # 现代都市 / 现实职场（放行日常单位，禁微尺度装逼）
│       ├── scifi_cyberpunk.json     # 科幻 / 赛博朋克（放行技术读数，禁人体微尺度与刻板词）
│       ├── mystery_thriller.json    # 悬疑 / 刑侦 / 无限流（严控形容词提前膨胀与元叙事词）
│       ├── historical_court.json    # 古风 / 历史权谋（禁现代心理词与西幻词）
│       ├── romance_emotion.json     # 言情 / 女频情感（流水线外貌与生理八股控频）
│       └── tomato_webnovel.json     # 番茄小说平台节奏包（纯对话连排、空洞钩子与密度收紧）
├── docs/
│   ├── SOP.md                       # 完整 v1.2 编审、6 项硬护栏、双档额度模式与 18 条实战要点
│   ├── OVERUSED_NORMAL_WORDS.md     # 7 大正常高频“致 AI 味”词族警戒表（控密度不清零）
│   ├── GENRE_GUIDES.md              # 8 大主流题材 + 3 大平台详细写作与去味手册
│   └── MODEL_FINGERPRINTS.md        # Gemini / DeepSeek / Claude / GPT 指纹纠偏与双轨投喂策略
├── scripts/
│   ├── prescan.py                   # 纯标准库预检脚本（题材包叠加、突发副词、--before、--history、护栏）
│   ├── log_fix.py                   # 错题与活人感表达库记录脚本（满 15 条提醒蒸馏）
│   ├── init_book.py                 # 一键初始化单书独立工作区（books/<slug>/，含 drafts/ 与 finals/）
│   └── list_packs.py                # 查看全部可用题材/平台规则包
├── templates/
│   ├── story_bible.md               # 故事圣经与伏笔/时间线/度量衡模板
│   ├── character_voices.md          # 角色声纹、生理习性与人设红线模板
│   ├── style_anchors.md             # 标杆样文与 18 条通用精修校准要点（附古典西幻参考例）
│   ├── expression_log.md            # 动态错题与表达库模板
│   ├── book_config.example.json     # 单书规则覆写示例
│   ├── prompt_templates.md          # 模板 A–F（五胶囊/同窗口续写/L2重构/干净重写/诊断单/分半/精简修改单）
│   └── author_system_prompts.md     # 源头定调 Prompt + 8 大题材扩展块 + 《执笔 AI 长期自检卡》
└── tests/
    └── test_editorial_base.py       # 跨题材区分、P1–P6、突发副词、脚本与零隐私泄露测试
```

---

## 三、3 分钟上手

### 1. 克隆仓库并自检
```bash
git clone https://github.com/Huntwolf491001/novel-editorial-base.git
cd novel-editorial-base
python3 -m unittest discover -s tests -v
python3 scripts/list_packs.py
```

### 2. 一键开一本新书（多书完全隔离）
```bash
# 例 1：西幻兽人（福瑞向）+ 番茄平台
python3 scripts/init_book.py \
  --book my_fantasy \
  --title "示例书名" \
  --packs western_fantasy,furry_beastfolk,tomato_webnovel \
  --writer-model "Gemini Neon high (Gemini App)" \
  --platform "番茄小说"

# 例 2：现代悬疑推理
python3 scripts/init_book.py \
  --book city_case \
  --title "示例悬疑书名" \
  --packs urban_realistic,mystery_thriller \
  --writer-model "DeepSeek" \
  --platform "起点中文网"
```
会在 `books/<slug>/` 下自动生成独立的 `book_config.json`、`story_bible.md`、`character_voices.md`、`style_anchors.md`、`expression_log.md` 以及分目录的 `drafts/`（原稿与过程修订稿）和 `finals/`（定稿终稿 `chXX.md`）。`.gitignore` 默认同时忽略 `books/*/drafts/` 与 `books/*/finals/`，保护未公开稿件。

### 3. 每章审校三步曲
```bash
# ① 新章预检（自动读取单书配置、题材包与必查角色/设定词，历史对照仅读 finals/）
python3 scripts/prescan.py books/my_fantasy/drafts/ch02_raw.md \
  --book-config books/my_fantasy/book_config.json \
  --history books/my_fantasy/finals/ch01.md

# ② 改稿复测（重点监控 P6 否定词飙升、自然缓冲词跌落与用力副词增减）
python3 scripts/prescan.py books/my_fantasy/drafts/ch02_v1.md \
  --book-config books/my_fantasy/book_config.json \
  --before books/my_fantasy/drafts/ch02_raw.md

# ③ 监制指出别扭句子后记入该书错题库（满 15 条提醒汇总个人规则）
python3 scripts/log_fix.py --book my_fantasy --chapter Ch02 --category P2 \
  --orig "他擦拭了一下碗沿" --revised "他抹了一把碗沿" --why "去除书面双字动词膜"
```

---

## 四、新对话一键开机口令

在任意支持读仓库的新对话里，克隆好本仓库后，把下面这句发给 AI 即可立即无缝开工：

> 请先阅读仓库根目录的 `AGENTS.md` 和 `docs/SOP.md`，运行 `python3 scripts/list_packs.py` 查看可用题材包，然后扮演中文文学编辑与 AI Prompt 工程师，带我初始化一本新书（或继续审校 `books/<书名>`）。

---

## 五、开源与隐私说明

- 本仓库为**纯净通用底座**，不包含任何未公开小说正文、私密大纲或角色原稿。
- 若你打算用 Fork 长期存放个人连载稿件，请务必先将仓库设为 **Private（私有）**；`.gitignore` 已默认屏蔽 `books/*/drafts/`、`books/*/finals/` 与敏感环境变量文件。
- 欢迎按需向 `config/packs/` 添加自定义题材包，或修改 `books/<slug>/book_config.json` 做单书微调。
- 许可协议：[MIT](LICENSE)。
