#!/usr/bin/env python3
"""Comprehensive tests for novel-editorial-base v1.2."""

from __future__ import annotations

import importlib.util
import io
import json
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
BASE_RULES = ROOT / "config" / "rules.base.json"
PACKS_DIR = ROOT / "config" / "packs"

EXPECTED_PACKS = {
    "western_fantasy",
    "furry_beastfolk",
    "xianxia_xuanhuan",
    "urban_realistic",
    "scifi_cyberpunk",
    "mystery_thriller",
    "historical_court",
    "romance_emotion",
    "bl_dual_lead",
    "tomato_webnovel",
    "qidian_longform",
    "jinjiang_character",
}

EXPECTED_STYLE_PACKS = {
    "crisp_realist",
    "delicate_lyrical",
    "lively_colloquial",
    "restrained_classical",
    "punchy_fastpace",
}


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


prescan = _load_module("prescan", SCRIPTS_DIR / "prescan.py")
log_fix = _load_module("log_fix", SCRIPTS_DIR / "log_fix.py")
init_book = _load_module("init_book", SCRIPTS_DIR / "init_book.py")
list_packs = _load_module("list_packs", SCRIPTS_DIR / "list_packs.py")


class TestEditorialBase(unittest.TestCase):
    def _rules(self, packs: list[str] | None = None) -> tuple[dict, dict]:
        return prescan.load_merged_rules(BASE_RULES, PACKS_DIR, packs or [])

    def test_all_nine_packs_load_and_list(self) -> None:
        items = list_packs.list_packs(PACKS_DIR)
        names = {item["name"] for item in items}
        self.assertEqual(names, EXPECTED_PACKS)

        buf = io.StringIO()
        with redirect_stdout(buf):
            rc = list_packs.main()
        self.assertEqual(rc, 0)
        for pack in EXPECTED_PACKS:
            self.assertIn(pack, buf.getvalue())
            rules, meta = self._rules([pack])
            self.assertEqual(meta["active_packs"], [pack])
            self.assertIn("thresholds", rules)

    def test_universal_p1_to_p6(self) -> None:
        rules, _ = self._rules()
        # P1 ratio control
        filler = "老铁匠把铁锤放回砧子边，炉火照亮墙角的炭筐，门外风吹过石板街。"
        ok_p1 = (filler * 40) + "这把剑不是给外人的，是留给学徒的。" + (filler * 40)
        res_ok = prescan.analyze_pain_points(ok_p1, rules)["P1_contrast"]
        self.assertEqual(res_ok["count"], 1)
        self.assertFalse(res_ok["alert"])

        bad_p1 = "这不是怯懦，而是克制。他没拔剑，也没后退，只是盯着门缝。与其说等风停，不如说等人来。"
        self.assertTrue(prescan.analyze_pain_points(bad_p1, rules)["P1_contrast"]["alert"])
        self.assertEqual(
            prescan.analyze_pain_points("你是不是忘了关门？我是不是该回去？", rules)["P1_contrast"]["count"],
            0,
        )

        # P2 stiff verbs, forced imagery, short runs, buffer drop
        p2_text = (
            "酒馆底噪顺着骨传导往颅骨里钻。\n"
            "他售卖热汤，握持木勺，擦拭碗沿，舔舐残渣。\n"
            "他抬头。看了看。风很冷。没说话。\n"
        )
        p2 = prescan.analyze_pain_points(p2_text, rules)["P2_compression"]
        self.assertTrue(p2["alert"])
        self.assertEqual(p2["stiff_verb_total"], 4)
        self.assertEqual(len(p2["short_runs"]), 1)

        before_t = "他站起身一个转身，喝了一下麦酒，吹了一阵风，有点困，叹了一口气。" * 20
        after_t = "他起身。饮酒。吹风。犯困。叹气。他走到门边停住，听着雨声发愣。" * 15
        comp = prescan.compare_with_before(
            {"metrics": prescan.analyze_metrics(before_t, rules), "pain_points": prescan.analyze_pain_points(before_t, rules)},
            {"metrics": prescan.analyze_metrics(after_t, rules), "pain_points": prescan.analyze_pain_points(after_t, rules)},
            rules,
        )
        self.assertTrue(comp["P2_buffer_drop_alert"])

        # P3 micro-precision
        p3_hits = [
            h["match"]
            for h in prescan.analyze_pain_points("他肩膀塌下两厘米，0.3毫秒内偏了45度角。", rules)["P3_precision"]["hits"]
        ]
        for expected in ("两厘米", "0.3毫秒", "45度角"):
            self.assertTrue(any(expected in h for h in p3_hits))

        # P4 stacking and rear inflation
        front = "清晨街巷刚醒，卖早点的摊主掀起蒸笼，热气慢慢散开。" * 5
        mid = "巷口车辆来往，行人低头赶路，店员擦着玻璃门。" * 5
        rear = "那股冰冷而锋利的杀意无比骇人，彻底淹没了破旧的、潮湿的、发霉的石室，令人窒息，震耳欲聋。" * 2
        p4 = prescan.analyze_pain_points(front + "\n" + mid + "\n" + rear, rules)["P4_inflation"]
        self.assertTrue(p4["alert"])
        self.assertTrue(p4["rear_inflating"])
        self.assertGreaterEqual(len(p4["adj_stacks"]), 2)

        # P5 corporate jargon
        p5 = prescan.analyze_pain_points("等温度降到安全阈值再开厢作业！这底层逻辑必须闭环赋能。", rules)["P5_jargon"]
        self.assertTrue(p5["alert"])
        self.assertIn("安全阈值", p5["modern_hits"])
        self.assertIn("开厢作业", p5["modern_hits"])
        self.assertIn("底层逻辑", p5["modern_hits"])

        # P6 defensive negation + spike
        b_p6 = "他拎起茶杯坐到桌边，笑了一声。" * 3
        a_p6 = (
            "他没有刻意压低声音，也没有像刚才那样紧张，更没有乱发脾气。"
            "并未生气，并不冲动，并非胆怯，不再犹豫，绝不后退，没有发抖，没有躲闪，没有回头。"
        )
        p6_res = prescan.analyze_pain_points(a_p6, rules)["P6_defensive_negation"]
        self.assertTrue(p6_res["alert"])
        comp6 = prescan.compare_with_before(
            {"metrics": prescan.analyze_metrics(b_p6, rules), "pain_points": prescan.analyze_pain_points(b_p6, rules)},
            {"metrics": prescan.analyze_metrics(a_p6, rules), "pain_points": prescan.analyze_pain_points(a_p6, rules)},
            rules,
        )
        self.assertTrue(comp6["P6_neg_spike_alert"])

    def test_cross_genre_pack_differentiation(self) -> None:
        # western_fantasy
        wf, _ = self._rules(["western_fantasy"])
        wf_pp = prescan.analyze_pain_points(
            "视线停留了两秒，过了半个钟头，反作用力震伤了胳膊，朝廷竟收两文税，只有一刻钟和三步距离还算正常。",
            wf,
        )
        p3_wf = [h["match"] for h in wf_pp["P3_precision"]["hits"]]
        self.assertTrue(any("两秒" in h for h in p3_wf))
        self.assertTrue(any("半个钟头" in h for h in p3_wf))
        self.assertFalse(any("一刻钟" in h or "三步" in h for h in p3_wf))
        self.assertIn("反作用力", wf_pp["P5_jargon"]["modern_hits"])
        self.assertIn("朝廷", wf_pp["P5_jargon"]["era_hits"])
        self.assertIn("两文", wf_pp["P5_jargon"]["era_hits"])

        # urban_realistic: allow everyday units/medical, still catch micro-precision & urban slop
        ur, _ = self._rules(["urban_realistic"])
        ur_pp = prescan.analyze_pain_points(
            "他在地铁口等了五分钟，走了两公里去医院看发炎和神经痛，戴着耳机开了降噪模式。",
            ur,
        )
        self.assertEqual(ur_pp["P3_precision"]["count"], 0)
        self.assertEqual(ur_pp["P5_jargon"]["total"], 0)
        self.assertEqual(ur_pp["P2_compression"]["forced_total"], 0)
        ur_bad = prescan.analyze_pain_points(
            "他肩膀塌下去两厘米，0.3毫秒反应过来，谈着安全阈值，宽肩窄腰、宽肩窄腰、宽肩窄腰。",
            ur,
        )
        self.assertGreaterEqual(ur_bad["P3_precision"]["count"], 2)
        self.assertIn("安全阈值", ur_bad["P5_jargon"]["modern_hits"])
        self.assertIn("宽肩窄腰", ur_bad["M7_cliches"]["genre_overused"])

        # scifi_cyberpunk: allow tech telemetry & scifi terms, still catch body micro-precision & 安全阈值
        sf, _ = self._rules(["scifi_cyberpunk"])
        sf_ok = prescan.analyze_pain_points(
            "飞船主控延迟0.3毫秒，骨传导频段通过通信协议稳定接入，神经反馈机制正常。",
            sf,
        )
        self.assertEqual(sf_ok["P3_precision"]["count"], 0)
        self.assertEqual(sf_ok["P2_compression"]["forced_total"], 0)
        self.assertEqual(sf_ok["P5_jargon"]["total"], 0)
        sf_bad = prescan.analyze_pain_points("他肩膀塌下去两厘米，系统马上触发安全阈值。", sf)
        self.assertEqual(sf_bad["P3_precision"]["count"], 1)
        self.assertIn("安全阈值", sf_bad["P5_jargon"]["modern_hits"])

        # xianxia_xuanhuan: allow 道心/真气/丹田, catch 两秒/银便士/大教堂 + Xianxia slop
        xx, _ = self._rules(["xianxia_xuanhuan"])
        xx_pp = prescan.analyze_pain_points(
            "他稳住道心、真气归入丹田凝结金丹，过了两秒便见银便士落在教堂外。恐怖如斯，恐怖如斯，恐怖如斯。",
            xx,
        )
        self.assertEqual(xx_pp["P5_jargon"]["era_hits"].keys(), {"银便士"})
        self.assertTrue(any("两秒" in h["match"] for h in xx_pp["P3_precision"]["hits"]))
        self.assertIn("恐怖如斯", xx_pp["M7_cliches"]["genre_overused"])

        # furry_beastfolk (threshold 3) vs romance_emotion (threshold 2)
        fu, _ = self._rules(["furry_beastfolk"])
        self.assertNotIn(
            "耳尖泛红",
            prescan.analyze_pain_points("耳尖泛红，又耳尖泛红。", fu)["M7_cliches"]["genre_overused"],
        )
        self.assertIn(
            "耳尖泛红",
            prescan.analyze_pain_points("耳尖泛红，耳尖泛红，耳尖泛红。", fu)["M7_cliches"]["genre_overused"],
        )
        ro, _ = self._rules(["romance_emotion"])
        self.assertIn(
            "喉结滚动",
            prescan.analyze_pain_points("喉结滚动了一下，又喉结滚动。", ro)["M7_cliches"]["genre_overused"],
        )

        # historical_court, mystery_thriller, tomato_webnovel
        hc, _ = self._rules(["historical_court"])
        hc_pp = prescan.analyze_pain_points("皇帝说起原生家庭和情绪价值，又赏了十枚银便士。", hc)
        self.assertIn("原生家庭", hc_pp["P5_jargon"]["modern_hits"])
        self.assertIn("情绪价值", hc_pp["P5_jargon"]["modern_hits"])
        self.assertIn("银便士", hc_pp["P5_jargon"]["era_hits"])

        my, _ = self._rules(["mystery_thriller"])
        self.assertEqual(my["thresholds"]["inflation_max_per_1k"], 1.6)
        self.assertIn("剧情杀", prescan.analyze_pain_points("这就是剧情杀。", my)["P5_jargon"]["modern_hits"])

        tw, _ = self._rules(["tomato_webnovel"])
        self.assertEqual(tw["thresholds"]["dialogue_pingpong_max"], 5)
        self.assertIn(
            "命运的齿轮开始转动",
            prescan.analyze_pain_points("命运的齿轮开始转动。", tw)["M7_cliches"]["ai_hits"],
        )

    def test_init_book_prescan_and_log_fix_flow(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            fake_root = Path(tmpdir)
            # Copy config & templates reference structure (avoids Windows symlink privilege errors)
            shutil.copytree(ROOT / "config", fake_root / "config")
            shutil.copytree(ROOT / "templates", fake_root / "templates")

            # Unknown pack fails cleanly
            buf = io.StringIO()
            rc_bad = init_book.main(
                ["--book", "bad_book", "--title", "坏书", "--packs", "no_such_pack", "--root", str(fake_root)]
            )
            self.assertEqual(rc_bad, 1)

            # Create valid book
            with redirect_stdout(buf):
                rc_ok = init_book.main(
                    [
                        "--book", "demo_novel",
                        "--title", "示例之书",
                        "--packs", "western_fantasy,furry_beastfolk,tomato_webnovel",
                        "--root", str(fake_root),
                    ]
                )
            self.assertEqual(rc_ok, 0)
            book_dir = fake_root / "books" / "demo_novel"
            for name in ("book_config.json", "story_bible.md", "character_voices.md", "style_anchors.md", "expression_log.md"):
                self.assertTrue((book_dir / name).is_file(), f"Missing {name}")
            self.assertTrue((book_dir / "drafts" / ".gitkeep").is_file())
            self.assertTrue((book_dir / "finals" / ".gitkeep").is_file())

            # Refuse overwrite without --force
            rc_dup = init_book.main(
                ["--book", "demo_novel", "--title", "示例之书", "--packs", "western_fantasy", "--root", str(fake_root)]
            )
            self.assertEqual(rc_dup, 1)

            # Add guardrails to book_config and run prescan --book-config
            cfg_path = book_dir / "book_config.json"
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
            cfg["required_names"] = ["艾伦", "莉娜"]
            cfg["required_terms"] = ["黑橡木酒馆"]
            cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")

            ch1 = book_dir / "drafts" / "ch01.md"
            ch1.write_text("艾伦推开黑橡木酒馆的门，外头雨下得正紧。", encoding="utf-8")
            out_buf = io.StringIO()
            with redirect_stdout(out_buf):
                rc_scan = prescan.main(
                    [str(ch1), "--book-config", str(cfg_path), "--format", "json"]
                )
            self.assertEqual(rc_scan, 0)
            parsed = json.loads(out_buf.getvalue())
            self.assertEqual(parsed["meta"]["active_packs"], ["western_fantasy", "furry_beastfolk", "tomato_webnovel"])
            self.assertEqual(parsed["guardrails"]["names_missing"], ["莉娜"])

            # Test log_fix --book + escaped pipes + 15-entry milestone
            for i in range(1, 15):
                total, _ = log_fix.append_fix(
                    book_dir / "expression_log.md", f"Ch{i:02d}", "Genre", f"原{i}|竖线", "改\n换行", "测试"
                )
            self.assertEqual(total, 14)

            log_buf = io.StringIO()
            with redirect_stdout(log_buf):
                rc_log = log_fix.main(
                    [
                        "--book", "demo_novel",
                        "--root", str(fake_root),
                        "--chapter", "Ch15",
                        "--category", "P2",
                        "--orig", "擦拭碗沿",
                        "--revised", "抹碗沿",
                        "--why", "去书面词",
                    ]
                )
            self.assertEqual(rc_log, 0)
            self.assertIn("累计 15 条", log_buf.getvalue())

    def test_classic_western_fantasy_calibration(self) -> None:
        rules, meta = self._rules(["western_fantasy", "furry_beastfolk", "tomato_webnovel"])
        lotr = (
            "傍晚时分，灰蒙蒙的光线很快就黯淡下来，一行人停下来过夜。他们身心俱疲。山脉笼罩在渐深的夜幕中，风又强又冷。甘道夫又让大家喝了一口瑞文戴尔的米卢活。在他们都吃过一点东西后，他召开了一次会议。\n"
            "“看来，我们今晚不能继续赶路了，”他说，“在红角隘口遭到的攻击耗掉了我们大部分的体力，我们必须在此多休息一下。”\n"
            "“然后我们要去哪里呢？”佛罗多问。\n"
            "“我们的道路及任务仍旧摆在我们面前，”甘道夫回答道，“我们别无选择，如果不继续前进，就只能回到瑞文戴尔去。”\n"
            "皮聘一听到瑞文戴尔，整张脸都亮了起来。梅里和山姆满怀希望地抬起头来。但亚拉冈和波罗莫没有任何表示，佛罗多则是看来忧心忡忡。\n"
            "“我也希望我已经回到那里去了，”他说，“但是除非真的无路可走，并且我们真的被击败了，否则我怎么有脸回到瑞文戴尔去？”"
        )
        witcher = (
            "当他脱下斗篷，周围人注意到，他带着一把剑——佩剑很正常，几乎所有维吉玛人都携带武器，但没人会把剑像弓箭一样背在背上。\n"
            "陌生人没像其他客人一样找张桌子坐下。他仍站在柜台旁，眼神仿佛利剑，盯着老板。他喝了一口啤酒。\n"
            "“我想找个客房过夜。”\n"
            "“这儿没有。”老板没好气地说，同时打量着客人满是尘土、肮脏不堪的靴子，“去旧纳拉寇特瞧瞧吧。”\n"
            "“我想住这儿。”\n"
            "“这儿客满了。”老板终于听出了陌生人的口音。他是利维亚人。\n"
            "“我会付钱。”陌生人轻声说。语气似乎不太可靠。\n"
            "随后，丑陋的事发生了。一个满脸痘疤、身材瘦长的男人起身走向吧台。从陌生人进门时起，这人阴郁的视线就没离开过他。两个跟班紧随其后，相距不到两步远。\n"
            "“这儿没客房给你，你这利维亚脏鬼。”刺耳的声音从疤脸男嗓中挤出，他已经走到陌生人旁边，“维吉玛不欢迎你这种人。这是个体面的城市！”\n"
            "陌生人手拿陶杯，往旁边挪了挪。他瞥了眼酒馆老板，后者避开他的眼神。酒馆里没人替利维亚人撑腰。谁会喜欢利维亚人？\n"
            "“利维亚人都是贼！”"
        )
        asoiaf = (
            "战事结束之后，丹妮骑着银马穿过遍野横尸，女仆和卡斯部众紧随其后，彼此嬉笑玩闹。\n"
            "大地为多斯拉克铁蹄撕裂，黑麦和扁豆都被踩进泥土，插在地上的亚拉克弯刀和箭支经过鲜血浇灌，成了新的可怕作物。她骑马走过战场，濒死的马儿抬头对她嘶鸣，伤者有的在呻吟、有的在祈祷。大批拿着重斧，专替伤者解脱的“贾卡朗”穿梭其间，从亡者和将死之人身上收割下数不清的人头。跑在他们后面的是一群小女孩，她们从尸体上拔取箭支，装进提篮，以备再次使用。最后则是削瘦饥饿但凶猛的狗群，它们闻闻嗅嗅，永远跟随着卡拉萨。\n"
            "羊群最早死去，似乎有几千只之多，它们身上插满了箭，羽毛竖立在尸体之上。丹妮知道这一定是奥戈卡奥的部队干的；卓戈的卡拉萨绝不会如此愚蠢，在没杀掉牧羊人之前，就把箭浪费在羊身上。\n"
            "城镇起火燃烧，缕缕黑烟腾涌翻滚，直上湛蓝的天空。在倾颓的干泥土墙下，骑马战士往来奔驰，挥舞手中长鞭，驱策生还者离开冒烟的废墟。奥戈卡拉萨的女人和小孩即便战败、即使被人奴役，走起路来依旧有种愠怒的自尊；他们如今沦为奴隶，却似乎勇敢地接受自己的命运。当地镇民就不一样了。"
        )
        for label, text in (("lotr", lotr), ("witcher", witcher), ("asoiaf", asoiaf)):
            with self.subTest(classic=label):
                rep = {
                    "file": f"{label}.md",
                    "meta": meta,
                    "metrics": prescan.analyze_metrics(text, rules),
                    "pain_points": prescan.analyze_pain_points(text, rules),
                    "cross_chapter": [],
                }
                md = prescan.render_markdown(rep, rules)
                self.assertNotIn("[红灯]", md)
                self.assertNotIn("[黄灯]", md)

    def test_v11_doc_and_western_fantasy_terms(self) -> None:
        nw_doc = ROOT / "docs" / "OVERUSED_NORMAL_WORDS.md"
        self.assertTrue(nw_doc.is_file())
        self.assertGreater(len(nw_doc.read_text(encoding="utf-8")), 500)

        wf, _ = self._rules(["western_fantasy"])
        pp = prescan.analyze_pain_points(
            "他低血糖发作，闻到机油味，远处响起汽笛和巡逻艇，北冰洋上动用重炮，已到辰时。",
            wf,
        )
        for term in ("低血糖", "机油", "汽笛", "巡逻艇", "北冰洋", "重炮"):
            self.assertIn(term, pp["P5_jargon"]["modern_hits"])
        self.assertIn("辰时", pp["P5_jargon"]["era_hits"])

    def test_v12_burst_adverbs_western_fantasy_and_docs(self) -> None:
        rules, meta = self._rules()
        calm = "老船夫把缆绳绕上木桩，拍了拍手上的泥水，猛地回头看了一眼河口，又立刻转身进了舱。"
        calm_rep = {
            "file": "calm.md",
            "meta": meta,
            "metrics": prescan.analyze_metrics(calm, rules),
            "pain_points": prescan.analyze_pain_points(calm, rules),
            "cross_chapter": [],
        }
        self.assertFalse(calm_rep["pain_points"]["M7_cliches"]["burst_alert"])
        calm_md = prescan.render_markdown(calm_rep, rules)
        self.assertIn("突发/用力副词词族 [正常]", calm_md)

        spam = (
            "他猛地挥拳，死死攥住门框，狠狠撞开木门，硬生生拧断插销，"
            "骤然停步，彻底松开手，立刻转身跑进雨里。"
        )
        spam_rep = {
            "file": "spam.md",
            "meta": meta,
            "metrics": prescan.analyze_metrics(spam, rules),
            "pain_points": prescan.analyze_pain_points(spam, rules),
            "cross_chapter": [],
        }
        self.assertTrue(spam_rep["pain_points"]["M7_cliches"]["burst_alert"])
        self.assertEqual(spam_rep["pain_points"]["M7_cliches"]["burst_total"], 7)
        spam_md = prescan.render_markdown(spam_rep, rules)
        self.assertIn("突发/用力副词词族 [黄灯]", spam_md)
        comp = prescan.compare_with_before(calm_rep, spam_rep, rules)
        self.assertEqual(comp["burst_adverb_delta"], 5)

        # western_fantasy v1.2 terms + false-positive checks
        wf, _ = self._rules(["western_fantasy"])
        wf_bad = prescan.analyze_pain_points(
            "巳时刚过，他划亮火柴点着无烟银炭，在宣纸上写信，又到静水泊位找各位爷和军爷，抱拳作揖得四肢百骸发凉，刀锋寒光凛凛。",
            wf,
        )
        for term in ("火柴", "静水泊位"):
            self.assertIn(term, wf_bad["P5_jargon"]["modern_hits"])
        for term in ("巳时", "宣纸", "无烟银炭", "各位爷", "军爷", "抱拳", "作揖", "四肢百骸", "寒光凛凛"):
            self.assertIn(term, wf_bad["P5_jargon"]["era_hits"])

        wf_ok = prescan.analyze_pain_points(
            "他拱手相让，史塔克大人看着这只小小的木盒，尚未时常来此。",
            wf,
        )
        self.assertEqual(wf_ok["P5_jargon"]["total"], 0)

        # .gitignore and v1.2 docs checks
        gitignore = (ROOT / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("books/*/finals/*", gitignore)
        self.assertIn("!books/*/finals/.gitkeep", gitignore)
        sop = (ROOT / "docs" / "SOP.md").read_text(encoding="utf-8")
        self.assertIn("SOP v2.0", sop)
        self.assertIn("18.", sop)
        self.assertIn("动态微调槽", (ROOT / "templates" / "style_anchors.md").read_text(encoding="utf-8"))
        pt = (ROOT / "templates" / "prompt_templates.md").read_text(encoding="utf-8")
        self.assertIn("模板 A2", pt)
        self.assertIn("模板 F", pt)
        self.assertIn("长期自检卡", (ROOT / "templates" / "author_system_prompts.md").read_text(encoding="utf-8"))

    def test_v20_prescan_families_structure_and_scaffolding(self) -> None:
        rules, meta = self._rules()
        self.assertEqual(rules.get("version"), "2.0")

        # 6 new word families alert on spam
        spam_fam = (
            "他微微抬头，缓缓转身，轻轻放杯，淡淡开口，慢慢走近，略微停顿。"
            "嘴角上扬，眼底泛光，瞳孔放大，喉结上下，指节紧握，眉头皱起。"
        )
        pp_fam = prescan.analyze_pain_points(spam_fam, rules)
        self.assertTrue(pp_fam["M7_cliches"]["word_families"]["soft_adverbs"]["alert"])
        self.assertTrue(pp_fam["M7_cliches"]["word_families"]["body_part_ticks"]["alert"])
        self.assertGreaterEqual(pp_fam["M7_cliches"]["word_families_alert_count"], 2)

        # Pseudo-literary & X一Y compression formula
        p2_v2 = prescan.analyze_pain_points("他颔首沉声答应，脚步一滞，心头一紧。", rules)["P2_compression"]
        self.assertTrue(p2_v2["alert"])
        self.assertGreaterEqual(p2_v2["pseudo_literary_total"], 2)
        self.assertGreaterEqual(p2_v2["compression_formula_count"], 2)

        # V2 structure: tail preach only in last 4 non-empty paragraphs, multi-smell, short para runs
        struct_text = (
            "他推开木门。\n\n"
            "屋里很安静。\n\n"
            "灯火摇曳着。\n\n"
            "没人再说话。\n\n"
            "空气里混着铁锈混着霉味和汗味。\n\n"
            "他喝了一口温水，慢慢收拾桌上的账本，把笔插回笔筒。\n\n"
            "两人谁也没再提方才的事，彼此多了几分默契。"
        )
        v2s = prescan.analyze_pain_points(struct_text, rules)["V2_structure"]
        self.assertTrue(v2s["alert"])
        self.assertTrue(v2s["short_para_runs"]["alert"])
        self.assertTrue(v2s["multi_smell"]["alert"])
        self.assertTrue(v2s["tail_preach"]["alert"])

        # Tail preach earlier in the chapter should NOT trigger tail_preach
        early_preach = (
            "两人谁也没再提方才的事。\n\n"
            "第一段正常剧情推进。\n\n"
            "第二段正常剧情推进。\n\n"
            "第三段正常剧情推进。\n\n"
            "第四段正常剧情推进。\n\n"
            "第五段正常剧情推进，他关门离开了屋子。"
        )
        self.assertFalse(prescan.analyze_pain_points(early_preach, rules)["V2_structure"]["tail_preach"]["alert"])

        # Cross-chapter slow-burn across >= 4 chapters with 1 hit in current
        hist = [
            ("ch01.md", "他习惯性转着手腕上的旧铜环，没说话。"),
            ("ch02.md", "走到门口他又转着手腕上的旧铜环。"),
            ("ch03.md", "雨停后他照旧转着手腕上的旧铜环。"),
        ]
        cc = prescan.analyze_cross_chapter("临走前他转着手腕上的旧铜环。", hist, rules)
        self.assertTrue(any(item.get("slow_burn") and "旧铜环" in item["phrase"] for item in cc))

        # init_book v2.0 scaffolding + --scene-names guardrail
        with tempfile.TemporaryDirectory() as tmpdir:
            fake_root = Path(tmpdir)
            shutil.copytree(ROOT / "config", fake_root / "config")
            shutil.copytree(ROOT / "templates", fake_root / "templates")
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = init_book.main(["--book", "v2_demo", "--title", "新书二号", "--packs", "urban_realistic", "--root", str(fake_root)])
            self.assertEqual(rc, 0)
            bd = fake_root / "books" / "v2_demo"
            self.assertTrue((bd / "outlines" / ".gitkeep").is_file())
            self.assertTrue((bd / "prompts" / ".gitkeep").is_file())
            self.assertTrue((bd / "kb" / ".gitkeep").is_file())
            self.assertTrue((bd / "volumes.json").is_file())
            self.assertTrue((bd / "memory" / "state.json").is_file())

            ch = bd / "drafts" / "ch01.md"
            ch.write_text("阿林推门进了屋子，桌上放着半杯凉茶。", encoding="utf-8")
            rep = prescan.build_report(ch, rules, names=["阿林", "未出场角色甲"], scene_names=["阿林"])
            self.assertEqual(rep["guardrails"]["names_missing"], [])

    def test_v21_three_tier_packs_styles_and_platform_checks(self) -> None:
        styles_dir = ROOT / "config" / "styles"
        style_items = list_packs.list_style_packs(styles_dir)
        self.assertEqual({s["name"] for s in style_items}, EXPECTED_STYLE_PACKS)

        # Tier-3 style differentiation: delicate_lyrical loosens soft_adverbs & similes vs crisp_realist
        crisp_rules, crisp_meta = prescan.load_merged_rules(
            BASE_RULES, PACKS_DIR, ["urban_realistic"], styles_dir=styles_dir, style_pack="crisp_realist"
        )
        lyrical_rules, lyrical_meta = prescan.load_merged_rules(
            BASE_RULES, PACKS_DIR, ["urban_realistic"], styles_dir=styles_dir, style_pack="delicate_lyrical"
        )
        self.assertEqual(crisp_meta["style_pack"], "crisp_realist")
        self.assertEqual(lyrical_meta["style_pack"], "delicate_lyrical")
        self.assertLess(
            crisp_rules["normal_word_families"]["soft_adverbs"]["max_per_1k"],
            lyrical_rules["normal_word_families"]["soft_adverbs"]["max_per_1k"],
        )
        self.assertLess(
            crisp_rules["thresholds"]["simile_max_per_1k"],
            lyrical_rules["thresholds"]["simile_max_per_1k"],
        )

        # BL dual lead pack
        bl_rules, _ = prescan.load_merged_rules(BASE_RULES, PACKS_DIR, ["bl_dual_lead"])
        bl_pp = prescan.analyze_pain_points("他喉结滚动，对方也喉结滚动。", bl_rules)
        self.assertIn("喉结滚动", bl_pp["M7_cliches"]["genre_overused"])

        # Tomato platform checks: long paragraph wall, opening wall & uniform 4-chapter length
        tw_rules, _ = prescan.load_merged_rules(BASE_RULES, PACKS_DIR, ["tomato_webnovel"])
        long_para = "这是一个很长的纯叙述段落用于测试移动端长段墙检测是否正常工作。" * 14
        tw_text = f"{long_para}\n\n{long_para}\n\n短句收尾。"
        with tempfile.TemporaryDirectory() as tmpdir:
            td = Path(tmpdir)
            cur = td / "ch04.md"
            cur.write_text(tw_text, encoding="utf-8")
            hist_paths = []
            for i in range(1, 4):
                hp = td / f"ch0{i}.md"
                hp.write_text("普通正文长度测试段落用于模拟均匀字数。" * 52, encoding="utf-8")
                hist_paths.append(hp)
            rep = prescan.build_report(cur, tw_rules, history_paths=hist_paths)
            plat = rep["pain_points"]["V2_structure"]["platform"]
            self.assertTrue(plat["alert"])
            self.assertTrue(len(plat["long_paras"]) >= 2)
            self.assertTrue(plat["opening_wall"])

            # init_book.py --style-pack scaffolds story_bible sections, character fields & style anchors
            fake_root = td / "repo"
            shutil.copytree(ROOT / "config", fake_root / "config")
            shutil.copytree(ROOT / "templates", fake_root / "templates")
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = init_book.main([
                    "--book", "bl_furry_demo",
                    "--title", "双男主测试",
                    "--packs", "furry_beastfolk,bl_dual_lead,tomato_webnovel",
                    "--style-pack", "delicate_lyrical",
                    "--root", str(fake_root),
                ])
            self.assertEqual(rc, 0)
            bd = fake_root / "books" / "bl_furry_demo"
            cfg = json.loads((bd / "book_config.json").read_text(encoding="utf-8"))
            self.assertEqual(cfg["style_pack"], "delicate_lyrical")
            self.assertIn("物种生理与日常器物适配表", (bd / "story_bible.md").read_text(encoding="utf-8"))
            self.assertIn("双主关系张力梯度与边界表", (bd / "story_bible.md").read_text(encoding="utf-8"))
            self.assertIn("物种与体表记号", (bd / "character_voices.md").read_text(encoding="utf-8"))
            self.assertIn("细腻阴柔抒情", (bd / "style_anchors.md").read_text(encoding="utf-8"))

    def test_zero_private_or_secret_leaks(self) -> None:
        forbidden = (
            "灰麦镇", "科尔", "霍德", "莫尔", "拉尔", "维克托",
            "巴特", "玛琳", "加雷斯", "霍尔曼", "白礁港", "铁松驿",
            "黑水滩", "小鱼洼", "磨牙石与沉默钟", "霜牙道",
            "骨颌种", "烬羽种", "潮鳞种", "朽枝种", "老灰窑", "三号水闸", "三号粮仓",
            "ghp_", "github_pat_",
        )
        this_file = Path(__file__).resolve()
        for path in ROOT.rglob("*"):
            if not path.is_file() or ".git" in path.parts or "__pycache__" in path.parts:
                continue
            if path.resolve() == this_file:
                continue
            content = path.read_text(encoding="utf-8")
            for bad in forbidden:
                self.assertNotIn(bad, content, f"Forbidden string '{bad}' leaked in {path}")


if __name__ == "__main__":
    unittest.main()
