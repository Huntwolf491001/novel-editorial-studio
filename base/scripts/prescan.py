#!/usr/bin/env python3
"""Multi-genre stdlib pre-scanner for Chinese fiction (novel-editorial-base v1.2).

Supports composable rule packs (config/packs/*.json) and single-book overrides
(books/<slug>/book_config.json) so multiple novels never pollute each other.
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")
QUOTE_RE = re.compile(r"“[^”]*”|「[^」]*」|『[^』]*』")
SENTENCE_SPLIT_RE = re.compile(r"[。！？!?…\n]+")
CLAUSE_SPLIT_RE = re.compile(r"[，,；;。！？!?\n]+")
ADJ_STACK_ENUM_RE = re.compile(r"[\u4e00-\u9fff]{1,6}、[\u4e00-\u9fff]{1,6}、[\u4e00-\u9fff]{1,8}的")
ADJ_STACK_ER_RE = re.compile(r"[\u4e00-\u9fff]{2,4}而[\u4e00-\u9fff]{2,4}的")
DIALOGUE_LINE_START = ("“", "「", "『", "\"")


def _merge_list_unique(base: list[str], add: list[str], remove: list[str]) -> list[str]:
    rem = set(remove)
    out: list[str] = []
    seen: set[str] = set()
    for item in list(base) + list(add):
        if item in rem or item in seen:
            continue
        out.append(item)
        seen.add(item)
    return out


def _apply_override(rules: dict[str, Any], override: dict[str, Any]) -> None:
    if override.get("thresholds"):
        rules["thresholds"].update(override["thresholds"])
    if override.get("precision_unit_regex"):
        rules["precision_unit_regex"] = override["precision_unit_regex"]
    if override.get("precision_unit_add_patterns"):
        extra = [p for p in override["precision_unit_add_patterns"] if p]
        if extra:
            rules["precision_unit_regex"] = f"(?:{rules['precision_unit_regex']})|" + "|".join(f"(?:{p})" for p in extra)
    if override.get("precision_allowlist"):
        rules["precision_allowlist"] = _merge_list_unique(
            rules.get("precision_allowlist", []),
            override["precision_allowlist"],
            [],
        )
    if override.get("normal_word_families"):
        fam_map = rules.setdefault("normal_word_families", {})
        for fkey, fval in override["normal_word_families"].items():
            if not isinstance(fval, dict):
                continue
            if fkey not in fam_map:
                fam_map[fkey] = copy.deepcopy(fval)
                continue
            tgt = fam_map[fkey]
            for k in ("label", "max_per_1k", "min_hits"):
                if k in fval:
                    tgt[k] = fval[k]
            if fval.get("terms") or fval.get("add_terms") or fval.get("remove_terms"):
                base_terms = fval.get("terms") if "terms" in fval else tgt.get("terms", [])
                tgt["terms"] = _merge_list_unique(
                    base_terms,
                    fval.get("add_terms", []),
                    fval.get("remove_terms", []),
                )
    if override.get("platform_checks"):
        pc = rules.setdefault("platform_checks", {})
        pc.update(override["platform_checks"])
    add_terms = override.get("add_terms") or {}
    remove_terms = override.get("remove_terms") or {}
    all_keys = set(add_terms.keys()) | set(remove_terms.keys())
    for key in all_keys:
        if isinstance(rules.get(key), list) or key in add_terms:
            rules[key] = _merge_list_unique(
                rules.get(key, []),
                add_terms.get(key, []),
                remove_terms.get(key, []),
            )


def load_merged_rules(
    base_path: Path,
    packs_dir: Path,
    pack_names: list[str] | None = None,
    book_config_path: Path | None = None,
    styles_dir: Path | None = None,
    style_pack: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Merge rules in strict 3-tier order:
    base -> Tier-3 style_pack -> Tier-2 packs (genre/relationship/platform) -> Tier-1 book_config.
    """
    rules = copy.deepcopy(json.loads(base_path.read_text(encoding="utf-8")))
    book_cfg: dict[str, Any] = {}
    if book_config_path:
        book_cfg = json.loads(book_config_path.read_text(encoding="utf-8"))

    resolved_styles_dir = styles_dir if styles_dir is not None else (packs_dir.parent / "styles")
    active_style_pack = (style_pack or book_cfg.get("style_pack") or "").strip()
    if active_style_pack and resolved_styles_dir.is_dir():
        style_file = resolved_styles_dir / f"{active_style_pack}.json"
        if not style_file.is_file():
            raise FileNotFoundError(f"Style pack not found: {style_file}")
        style_data = json.loads(style_file.read_text(encoding="utf-8"))
        _apply_override(rules, style_data)

    # Combine packs from book_config (first) and CLI flags (deduped in order).
    active_packs: list[str] = []
    for pname in list(book_cfg.get("packs", [])) + list(pack_names or []):
        pn = pname.strip()
        if pn and pn not in active_packs:
            active_packs.append(pn)

    for pname in active_packs:
        pack_file = packs_dir / f"{pname}.json"
        if not pack_file.is_file():
            raise FileNotFoundError(f"Rule pack not found: {pack_file}")
        pack_data = json.loads(pack_file.read_text(encoding="utf-8"))
        _apply_override(rules, pack_data)

    if book_cfg:
        _apply_override(rules, book_cfg)

    meta = {
        "book_title": book_cfg.get("title"),
        "active_packs": active_packs,
        "style_pack": active_style_pack,
        "required_names": list(book_cfg.get("required_names", [])),
        "required_terms": list(book_cfg.get("required_terms", [])),
    }
    return rules, meta


def load_rules(config_path: Path) -> dict[str, Any]:
    return json.loads(config_path.read_text(encoding="utf-8"))


def cjk_count(text: str) -> int:
    return len(CJK_RE.findall(text))


def split_sentences(text: str) -> list[str]:
    parts = []
    for raw in SENTENCE_SPLIT_RE.split(text):
        cleaned = raw.strip(" \t\r\"'“”‘’「」『』()（）")
        if cleaned and cjk_count(cleaned) > 0:
            parts.append(cleaned)
    return parts


def _make_snippet(line: str, start: int, end: int, pad: int = 12) -> str:
    lo = max(0, start - pad)
    hi = min(len(line), end + pad)
    prefix = "…" if lo > 0 else ""
    suffix = "…" if hi < len(line) else ""
    return f"{prefix}{line[lo:hi].strip()}{suffix}"


def find_regex_hits(
    lines: list[str],
    patterns: list[str],
    allowlist: list[str] | None = None,
) -> list[dict[str, Any]]:
    compiled = [re.compile(p) for p in patterns]
    allow = set(allowlist or [])
    hits: list[dict[str, Any]] = []
    for idx, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        seen_spans: list[tuple[int, int]] = []
        for regex in compiled:
            for m in regex.finditer(line):
                span = (m.start(), m.end())
                matched = m.group(0)
                if matched in allow or any(
                    a <= span[0] and span[1] <= b or (span[0] < b and span[1] > a)
                    for a, b in seen_spans
                ):
                    continue
                seen_spans.append(span)
                hits.append(
                    {
                        "line": idx,
                        "match": matched,
                        "snippet": _make_snippet(line, span[0], span[1]),
                    }
                )
    hits.sort(key=lambda h: (h["line"], h["match"]))
    return hits


def find_term_hits(lines: list[str], terms: list[str]) -> dict[str, list[dict[str, Any]]]:
    result: dict[str, list[dict[str, Any]]] = {}
    for term in terms:
        if not term:
            continue
        pattern = re.compile(re.escape(term))
        entries: list[dict[str, Any]] = []
        for idx, line in enumerate(lines, start=1):
            for m in pattern.finditer(line):
                entries.append(
                    {
                        "line": idx,
                        "match": term,
                        "snippet": _make_snippet(line, m.start(), m.end()),
                    }
                )
        if entries:
            result[term] = entries
    return result


def _offset_to_line(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _find_fulltext_contrast_hits(text: str, patterns: list[str]) -> list[dict[str, Any]]:
    """Find contrast hits across sentence boundaries and deduplicate overlaps."""
    raw_matches: list[tuple[int, int, str]] = []
    for pat in patterns:
        for m in re.finditer(pat, text):
            raw_matches.append((m.start(), m.end(), m.group(0).replace("\n", " ")))
    raw_matches.sort(key=lambda item: (item[0], -(item[1] - item[0])))
    deduped: list[dict[str, Any]] = []
    kept_spans: list[tuple[int, int]] = []
    for start, end, matched in raw_matches:
        if any(start < kb and end > ka for ka, kb in kept_spans):
            continue
        kept_spans.append((start, end))
        line_no = _offset_to_line(text, start)
        cjk_pos = cjk_count(text[:start])
        lo = max(0, start - 10)
        hi = min(len(text), end + 10)
        snippet = text[lo:hi].replace("\n", " ").strip()
        if lo > 0:
            snippet = "…" + snippet
        if hi < len(text):
            snippet = snippet + "…"
        deduped.append(
            {
                "line": line_no,
                "cjk_pos": cjk_pos,
                "match": matched,
                "snippet": snippet,
            }
        )
    return deduped


def _find_short_sentence_runs(
    lines: list[str], max_len: int, min_run: int
) -> list[dict[str, Any]]:
    """Detect consecutive telegraphic short narration sentences (never crossing dialogue or paragraphs)."""
    runs: list[dict[str, Any]] = []
    current_run: list[tuple[int, str, int]] = []

    def flush() -> None:
        if len(current_run) >= min_run:
            runs.append(
                {
                    "start_line": current_run[0][0],
                    "end_line": current_run[-1][0],
                    "count": len(current_run),
                    "sample": "。".join(s for _, s, _ in current_run[:5]) + "。",
                }
            )
        current_run.clear()

    for idx, line in enumerate(lines, start=1):
        stripped = line.strip()
        if not stripped:
            flush()
            continue
        segments = QUOTE_RE.split(stripped)
        for seg_i, seg in enumerate(segments):
            if seg_i > 0:
                flush()
            for part in SENTENCE_SPLIT_RE.split(seg):
                cleaned = part.strip(" \t\r\"'“”‘’「」『』()（）—…")
                clen = cjk_count(cleaned)
                if clen == 0:
                    continue
                if clen <= max_len:
                    current_run.append((idx, cleaned, clen))
                else:
                    flush()
        flush()
    flush()
    return runs


def _find_adj_stacking(lines: list[str]) -> list[dict[str, Any]]:
    hits: list[dict[str, Any]] = []
    for idx, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        for clause in CLAUSE_SPLIT_RE.split(line):
            c = clause.strip()
            if not c:
                continue
            de_count = c.count("的")
            reasons = []
            if de_count >= 3 and cjk_count(c) >= 10:
                reasons.append(f"连续{de_count}个“的”")
            if ADJ_STACK_ENUM_RE.search(c):
                reasons.append("顿号并列定语")
            if ADJ_STACK_ER_RE.search(c):
                reasons.append("“X而Y的”修饰")
            if reasons:
                hits.append(
                    {
                        "line": idx,
                        "reason": "/".join(reasons),
                        "snippet": c[:40] + ("…" if len(c) > 40 else ""),
                    }
                )
    return hits


def _calc_segment_inflation(text: str, terms: list[str]) -> dict[str, Any]:
    total_len = len(text)
    if total_len == 0:
        return {
            "front": {"hits": 0, "per_1k": 0.0},
            "mid": {"hits": 0, "per_1k": 0.0},
            "rear": {"hits": 0, "per_1k": 0.0},
        }
    t1 = total_len // 3
    t2 = (total_len * 2) // 3
    segs = {"front": text[:t1], "mid": text[t1:t2], "rear": text[t2:]}
    stats: dict[str, Any] = {}
    for key, seg in segs.items():
        seg_cjk = cjk_count(seg)
        cnt = sum(seg.count(term) for term in terms)
        per_1k = round(cnt * 1000 / seg_cjk, 2) if seg_cjk > 0 else 0.0
        stats[key] = {"hits": cnt, "cjk": seg_cjk, "per_1k": per_1k}
    return stats


def _max_dialogue_pingpong(lines: list[str]) -> tuple[int, int]:
    best = 0
    best_line = 0
    cur = 0
    cur_start = 0
    for idx, line in enumerate(lines, start=1):
        s = line.strip()
        if not s:
            continue
        if s.startswith(DIALOGUE_LINE_START):
            remainder = QUOTE_RE.sub("", s).strip(" \t\r，,。！？!?：:")
            if len(remainder) <= 4:
                if cur == 0:
                    cur_start = idx
                cur += 1
                if cur > best:
                    best = cur
                    best_line = cur_start
                continue
        cur = 0
    return best, best_line


def analyze_metrics(text: str, rules: dict[str, Any]) -> dict[str, Any]:
    lines = text.splitlines()
    paragraphs = [ln.strip() for ln in lines if ln.strip()]
    chars = cjk_count(text)
    sentences = split_sentences(text)
    sent_lens = [cjk_count(s) for s in sentences]
    if sent_lens:
        mean_len = sum(sent_lens) / len(sent_lens)
        var = sum((x - mean_len) ** 2 for x in sent_lens) / len(sent_lens)
        std_len = math.sqrt(var)
        cv = std_len / mean_len if mean_len > 0 else 0.0
    else:
        mean_len = std_len = cv = 0.0

    para_lens = [cjk_count(p) for p in paragraphs if cjk_count(p) > 0]
    para_min = min(para_lens) if para_lens else 0
    para_max = max(para_lens) if para_lens else 0

    quotes = QUOTE_RE.findall(text)
    quote_cjk = sum(cjk_count(q) for q in quotes)
    dialogue_ratio = round(quote_cjk / chars, 3) if chars > 0 else 0.0
    pingpong_max, pingpong_line = _max_dialogue_pingpong(lines)

    scale = (1000 / chars) if chars > 0 else 0.0
    punct = {
        "破折号(——)": {"count": text.count("——"), "per_1k": round(text.count("——") * scale, 2)},
        "分号(；)": {"count": text.count("；"), "per_1k": round(text.count("；") * scale, 2)},
        "感叹号(！)": {"count": text.count("！") + text.count("!"), "per_1k": round((text.count("！") + text.count("!")) * scale, 2)},
        "省略号(……)": {"count": text.count("……"), "per_1k": round(text.count("……") * scale, 2)},
        "冒号(：)": {"count": text.count("："), "per_1k": round(text.count("：") * scale, 2)},
    }

    return {
        "cjk_chars": chars,
        "sentences": len(sent_lens),
        "paragraphs": len(paragraphs),
        "sentence_mean": round(mean_len, 1),
        "sentence_std": round(std_len, 1),
        "sentence_cv": round(cv, 3),
        "paragraph_min": para_min,
        "paragraph_max": para_max,
        "paragraph_range": para_max - para_min,
        "dialogue_segments": len(quotes),
        "dialogue_ratio": dialogue_ratio,
        "dialogue_pingpong_max": pingpong_max,
        "dialogue_pingpong_line": pingpong_line,
        "punctuation": punct,
    }


def analyze_pain_points(text: str, rules: dict[str, Any]) -> dict[str, Any]:
    lines = text.splitlines()
    th = rules["thresholds"]
    chars = max(cjk_count(text), 1)

    # P1: Contrast patterns + 500-char clustering
    p1_hits = _find_fulltext_contrast_hits(text, rules["contrast_patterns"])
    p1_per_1k = round(len(p1_hits) * 1000 / chars, 2)
    window = th["contrast_cluster_window"]
    p1_clusters: list[dict[str, Any]] = []
    for i in range(len(p1_hits)):
        for j in range(i + 1, len(p1_hits)):
            dist = p1_hits[j]["cjk_pos"] - p1_hits[i]["cjk_pos"]
            if dist <= window:
                p1_clusters.append(
                    {
                        "lines": [p1_hits[i]["line"], p1_hits[j]["line"]],
                        "cjk_distance": dist,
                    }
                )
            else:
                break
    p1_alert = p1_per_1k > th["contrast_max_per_1k"] or bool(p1_clusters)

    # P2: Compression, short-sentence runs, natural buffers, forced imagery & stiff written verbs
    short_runs = _find_short_sentence_runs(
        lines, th["short_sentence_max_len"], th["short_sentence_min_run"]
    )
    buffer_counts = {w: text.count(w) for w in rules["natural_buffers"]}
    buffer_total = sum(buffer_counts.values())
    buffer_per_1k = round(buffer_total * 1000 / chars, 2)
    forced_hits = find_term_hits(lines, rules["forced_imagery_terms"])
    forced_total = sum(len(v) for v in forced_hits.values())
    stiff_verb_hits = find_term_hits(lines, rules.get("stiff_written_verbs", []))
    stiff_verb_total = sum(len(v) for v in stiff_verb_hits.values())
    stiff_verb_per_1k = round(stiff_verb_total * 1000 / chars, 2)
    pseudo_hits = find_term_hits(lines, rules.get("pseudo_literary_terms", []))
    pseudo_total = sum(len(v) for v in pseudo_hits.values())
    pseudo_per_1k = round(pseudo_total * 1000 / chars, 2)
    pseudo_alert = pseudo_total >= 2 and pseudo_per_1k > th.get("pseudo_literary_max_per_1k", 1.2)
    comp_hits = find_regex_hits(lines, rules.get("compression_formula_patterns", []))
    comp_alert = len(comp_hits) >= th.get("compression_formula_warn_count", 2)
    p2_alert = (
        bool(forced_hits)
        or bool(short_runs)
        or (chars >= 500 and buffer_per_1k < th["buffer_min_per_1k"])
        or (chars >= 500 and stiff_verb_per_1k > th.get("stiff_verb_max_per_1k", 1.5))
        or pseudo_alert
        or comp_alert
    )

    # P3: Precision numbers / metric units
    p3_hits = find_regex_hits(
        lines,
        [rules["precision_unit_regex"]],
        allowlist=rules.get("precision_allowlist", []),
    )

    # P4: Adjective stacking & progressive inflation
    adj_stacks = _find_adj_stacking(lines)
    inf_hits = find_term_hits(lines, rules["inflation_words"])
    inf_total = sum(len(v) for v in inf_hits.values())
    inf_per_1k = round(inf_total * 1000 / chars, 2)
    seg_stats = _calc_segment_inflation(text, rules["inflation_words"])
    rear_inflating = (
        seg_stats["rear"]["hits"] >= 2
        and seg_stats["rear"]["per_1k"] >= th["inflation_rear_ratio"] * max(seg_stats["front"]["per_1k"], 0.3)
    ) or (seg_stats["front"]["hits"] == 0 and seg_stats["rear"]["hits"] >= 3)
    p4_alert = inf_per_1k > th["inflation_max_per_1k"] or rear_inflating or len(adj_stacks) >= 3

    # P5: Modern jargon & era/genre anachronisms
    jargon_hits = find_term_hits(lines, rules.get("modern_jargon", []))
    era_hits = find_term_hits(lines, rules.get("era_anachronisms", []))
    p5_total = sum(len(v) for v in jargon_hits.values()) + sum(len(v) for v in era_hits.values())

    # P6: Defensive negation
    def_neg_hits = find_regex_hits(lines, rules["defensive_negation_patterns"])
    neg_token_counts = {w: text.count(w) for w in rules["negation_tokens"]}
    neg_token_total = sum(neg_token_counts.values())

    # M7: General AI clichés, genre clichés & burst/force adverb family
    ai_cliche_hits = find_term_hits(lines, rules.get("general_ai_cliches", []))
    ai_cliche_total = sum(len(v) for v in ai_cliche_hits.values())
    genre_warn_count = th.get("genre_cliche_warn_count", 3)
    genre_hits = find_term_hits(lines, rules.get("genre_cliches", []))
    genre_overused = {k: v for k, v in genre_hits.items() if len(v) >= genre_warn_count}
    burst_hits = find_term_hits(lines, rules.get("burst_adverbs", []))
    burst_total = sum(len(v) for v in burst_hits.values())
    burst_per_1k = round(burst_total * 1000 / chars, 2)
    burst_max = th.get("burst_adverb_max_per_1k", 2.5)
    burst_alert = burst_total >= 4 and burst_per_1k > burst_max

    # Remaining 6 normal word families (OVERUSED_NORMAL_WORDS.md)
    word_families_out: dict[str, Any] = {}
    word_families_alert_count = 0
    for fkey, fcfg in (rules.get("normal_word_families") or {}).items():
        if not isinstance(fcfg, dict):
            continue
        fterms = fcfg.get("terms") or []
        fhits = find_term_hits(lines, fterms)
        ftotal = sum(len(v) for v in fhits.values())
        fper_1k = round(ftotal * 1000 / chars, 2)
        fmax = float(fcfg.get("max_per_1k", 3.0))
        fmin_hits = int(fcfg.get("min_hits", 4))
        falert = ftotal >= fmin_hits and fper_1k > fmax
        if falert:
            word_families_alert_count += 1
        word_families_out[fkey] = {
            "label": fcfg.get("label", fkey),
            "total": ftotal,
            "per_1k": fper_1k,
            "max_per_1k": fmax,
            "min_hits": fmin_hits,
            "alert": falert,
            "hits": fhits,
        }

    # V2 structure checks: tail preach, simile stacking, multi-smell, standalone short para runs
    tail_win = int(th.get("tail_paragraphs_window", 4))
    non_empty_idx = [i for i, ln in enumerate(lines) if ln.strip()]
    tail_indices = set(non_empty_idx[-tail_win:]) if tail_win > 0 else set()
    tail_lines = [ln if i in tail_indices else "" for i, ln in enumerate(lines)]
    tail_preach_hits = find_regex_hits(tail_lines, rules.get("tail_preach_patterns", []))

    simile_hits = find_regex_hits(lines, rules.get("simile_patterns", []))
    simile_per_1k = round(len(simile_hits) * 1000 / chars, 2)
    simile_alert = len(simile_hits) >= 4 and simile_per_1k > th.get("simile_max_per_1k", 2.0)

    multi_smell_hits = find_regex_hits(lines, rules.get("multi_smell_patterns", []))

    sp_max_len = int(th.get("short_para_max_len", 18))
    sp_min_run = int(th.get("short_para_min_run", 4))
    short_para_runs: list[dict[str, Any]] = []
    cur_sp: list[tuple[int, str]] = []
    for idx, ln in enumerate(lines, start=1):
        s = ln.strip()
        if not s:
            continue
        if (
            not s.startswith(DIALOGUE_LINE_START)
            and cjk_count(s) <= sp_max_len
            and len(split_sentences(s)) <= 1
        ):
            cur_sp.append((idx, s))
        else:
            if len(cur_sp) >= sp_min_run:
                short_para_runs.append(
                    {
                        "start_line": cur_sp[0][0],
                        "end_line": cur_sp[-1][0],
                        "count": len(cur_sp),
                        "sample": " / ".join(t for _, t in cur_sp[:4]),
                    }
                )
            cur_sp = []
    if len(cur_sp) >= sp_min_run:
        short_para_runs.append(
            {
                "start_line": cur_sp[0][0],
                "end_line": cur_sp[-1][0],
                "count": len(cur_sp),
                "sample": " / ".join(t for _, t in cur_sp[:4]),
            }
        )

    v2_struct_alert = bool(tail_preach_hits) or simile_alert or bool(multi_smell_hits) or bool(short_para_runs)

    return {
        "P1_contrast": {
            "count": len(p1_hits),
            "per_1k": p1_per_1k,
            "clusters": p1_clusters,
            "alert": p1_alert,
            "hits": p1_hits,
        },
        "P2_compression": {
            "short_runs": short_runs,
            "buffer_total": buffer_total,
            "buffer_per_1k": buffer_per_1k,
            "forced_total": forced_total,
            "forced_hits": forced_hits,
            "stiff_verb_total": stiff_verb_total,
            "stiff_verb_per_1k": stiff_verb_per_1k,
            "stiff_verb_hits": stiff_verb_hits,
            "pseudo_literary_total": pseudo_total,
            "pseudo_literary_per_1k": pseudo_per_1k,
            "pseudo_literary_hits": pseudo_hits,
            "compression_formula_count": len(comp_hits),
            "compression_formula_hits": comp_hits,
            "alert": p2_alert,
        },
        "P3_precision": {
            "count": len(p3_hits),
            "alert": bool(p3_hits),
            "hits": p3_hits,
        },
        "P4_inflation": {
            "total": inf_total,
            "per_1k": inf_per_1k,
            "segments": seg_stats,
            "rear_inflating": rear_inflating,
            "hits": inf_hits,
            "adj_stacks": adj_stacks,
            "alert": p4_alert,
        },
        "P5_jargon": {
            "total": p5_total,
            "modern_hits": jargon_hits,
            "era_hits": era_hits,
            "alert": p5_total > 0,
        },
        "P6_defensive_negation": {
            "pattern_count": len(def_neg_hits),
            "pattern_hits": def_neg_hits,
            "neg_token_total": neg_token_total,
            "neg_token_per_1k": round(neg_token_total * 1000 / chars, 2),
            "alert": bool(def_neg_hits),
        },
        "M7_cliches": {
            "ai_total": ai_cliche_total,
            "ai_hits": ai_cliche_hits,
            "genre_counts": {k: len(v) for k, v in genre_hits.items()},
            "genre_overused": genre_overused,
            "genre_warn_count": genre_warn_count,
            "burst_total": burst_total,
            "burst_per_1k": burst_per_1k,
            "burst_max_per_1k": burst_max,
            "burst_hits": burst_hits,
            "burst_alert": burst_alert,
            "word_families": word_families_out,
            "word_families_alert_count": word_families_alert_count,
        },
        "V2_structure": {
            "tail_preach": {
                "count": len(tail_preach_hits),
                "alert": bool(tail_preach_hits),
                "hits": tail_preach_hits,
            },
            "similes": {
                "count": len(simile_hits),
                "per_1k": simile_per_1k,
                "alert": simile_alert,
                "hits": simile_hits,
            },
            "multi_smell": {
                "count": len(multi_smell_hits),
                "alert": bool(multi_smell_hits),
                "hits": multi_smell_hits,
            },
            "short_para_runs": {
                "count": len(short_para_runs),
                "alert": bool(short_para_runs),
                "runs": short_para_runs,
            },
            "alert": v2_struct_alert,
        },
    }


def _extract_ngrams(text: str, min_n: int = 3, max_n: int = 6) -> Counter[str]:
    counts: Counter[str] = Counter()
    for chunk in CJK_RUN_RE.findall(text):
        length = len(chunk)
        for n in range(min_n, max_n + 1):
            if length < n:
                break
            for i in range(length - n + 1):
                counts[chunk[i : i + n]] += 1
    return counts


def _is_stop_phrase(phrase: str, stopwords: set[str]) -> bool:
    if phrase in stopwords:
        return True
    if phrase[0] in "的了着过在向从把被就也都还" or phrase[-1] in "的了着过吗呢吧啊呀":
        return True
    return False


def analyze_cross_chapter(
    current_text: str,
    history_texts: list[tuple[str, str]],
    rules: dict[str, Any],
    ignore_terms: list[str] | None = None,
) -> list[dict[str, Any]]:
    if not history_texts:
        return []
    th = rules["thresholds"]
    min_cur = th["crossep_min_hits_in_current"]
    min_chapters = th["crossep_min_chapters"]
    slow_burn_min = int(th.get("crossep_slow_burn_min_chapters", 4))
    stopwords = set(rules.get("crossep_stopwords", [])) | {t for t in (ignore_terms or []) if t}

    cur_counts = _extract_ngrams(current_text)
    hist_counters = [(name, _extract_ngrams(body)) for name, body in history_texts]

    raw_candidates: list[dict[str, Any]] = []
    for phrase, cur_cnt in cur_counts.items():
        if cur_cnt < 1 or _is_stop_phrase(phrase, stopwords):
            continue
        is_normal = cur_cnt >= min_cur
        is_slow_burn_cand = cur_cnt == 1 and len(phrase) >= 4
        if not is_normal and not is_slow_burn_cand:
            continue
        matched_hist = []
        hist_total = 0
        for name, hc in hist_counters:
            if hc.get(phrase, 0) > 0:
                matched_hist.append(f"{name}({hc[phrase]})")
                hist_total += hc[phrase]
        chapters_seen = 1 + len(matched_hist)
        if (is_normal and chapters_seen >= min_chapters and matched_hist) or (
            is_slow_burn_cand and chapters_seen >= slow_burn_min and matched_hist
        ):
            raw_candidates.append(
                {
                    "phrase": phrase,
                    "current_count": cur_cnt,
                    "history_total": hist_total,
                    "chapters": chapters_seen,
                    "sources": matched_hist,
                    "slow_burn": not is_normal,
                }
            )

    raw_candidates.sort(key=lambda x: (-len(x["phrase"]), -x["current_count"]))
    kept: list[dict[str, Any]] = []
    for cand in raw_candidates:
        p = cand["phrase"]
        if any(p in k["phrase"] and cand["current_count"] <= k["current_count"] for k in kept):
            continue
        kept.append(cand)

    kept.sort(key=lambda x: (-x["chapters"], -x["current_count"], -len(x["phrase"])))
    return kept[:15]


def check_guardrails(text: str, names: list[str], terms: list[str]) -> dict[str, Any]:
    name_stats = {n: text.count(n) for n in names if n}
    term_stats = {t: text.count(t) for t in terms if t}
    return {
        "names_present": {k: v for k, v in name_stats.items() if v > 0},
        "names_missing": [k for k, v in name_stats.items() if v == 0],
        "terms_present": {k: v for k, v in term_stats.items() if v > 0},
        "terms_missing": [k for k, v in term_stats.items() if v == 0],
    }


def compare_with_before(
    before_report: dict[str, Any],
    after_report: dict[str, Any],
    rules: dict[str, Any],
) -> dict[str, Any]:
    th = rules["thresholds"]
    bm, am = before_report["metrics"], after_report["metrics"]
    bp, ap = before_report["pain_points"], after_report["pain_points"]

    b_neg = bp["P6_defensive_negation"]["neg_token_total"]
    a_neg = ap["P6_defensive_negation"]["neg_token_total"]
    neg_delta = a_neg - b_neg
    neg_ratio = round(a_neg / max(b_neg, 1), 2)
    neg_spike = neg_delta >= th["negation_spike_min_delta"] and neg_ratio >= th["negation_spike_ratio"]

    b_buf = bp["P2_compression"]["buffer_per_1k"]
    a_buf = ap["P2_compression"]["buffer_per_1k"]
    buf_drop = round(a_buf - b_buf, 2)

    return {
        "cjk_delta": am["cjk_chars"] - bm["cjk_chars"],
        "cv_delta": round(am["sentence_cv"] - bm["sentence_cv"], 3),
        "P1_delta": ap["P1_contrast"]["count"] - bp["P1_contrast"]["count"],
        "P2_forced_delta": ap["P2_compression"]["forced_total"] - bp["P2_compression"]["forced_total"],
        "P2_stiff_verb_delta": ap["P2_compression"]["stiff_verb_total"] - bp["P2_compression"]["stiff_verb_total"],
        "P2_buffer_per_1k_delta": buf_drop,
        "P2_buffer_drop_alert": buf_drop <= -0.8,
        "P3_delta": ap["P3_precision"]["count"] - bp["P3_precision"]["count"],
        "P4_inflation_delta": ap["P4_inflation"]["total"] - bp["P4_inflation"]["total"],
        "P5_jargon_delta": ap["P5_jargon"]["total"] - bp["P5_jargon"]["total"],
        "P6_pattern_delta": ap["P6_defensive_negation"]["pattern_count"] - bp["P6_defensive_negation"]["pattern_count"],
        "P6_neg_token_before": b_neg,
        "P6_neg_token_after": a_neg,
        "P6_neg_delta": neg_delta,
        "P6_neg_ratio": neg_ratio,
        "P6_neg_spike_alert": neg_spike,
        "ai_cliche_delta": ap["M7_cliches"]["ai_total"] - bp["M7_cliches"]["ai_total"],
        "burst_adverb_delta": ap["M7_cliches"].get("burst_total", 0) - bp["M7_cliches"].get("burst_total", 0),
    }


def _analyze_platform_checks(
    text: str,
    lines: list[str],
    rules: dict[str, Any],
    history_texts: list[tuple[str, str]] | None = None,
) -> dict[str, Any] | None:
    pc = rules.get("platform_checks") or {}
    if not pc:
        return None
    chars = cjk_count(text)
    min_cjk = int(pc.get("min_chapter_cjk", 800))
    long_paras: list[dict[str, Any]] = []
    opening_wall = False
    uniform_alert = False
    uniform_detail = ""

    if chars >= min_cjk:
        max_para_cjk = int(pc.get("max_para_cjk", 260))
        max_long_paras = int(pc.get("max_long_paras", 2))
        for idx, ln in enumerate(lines, start=1):
            s = ln.strip()
            if not s or s.startswith(DIALOGUE_LINE_START):
                continue
            plen = cjk_count(s)
            if plen > max_para_cjk:
                long_paras.append({"line": idx, "cjk": plen, "snippet": s[:32] + "…"})
        if len(long_paras) < max_long_paras:
            long_paras = []

        op_max = int(pc.get("opening_max_first_para_cjk", 0) or 0)
        if op_max > 0:
            non_empty = [ln.strip() for ln in lines if ln.strip()]
            if non_empty:
                first_p = non_empty[0]
                if cjk_count(first_p) > op_max and not QUOTE_RE.search(first_p):
                    opening_wall = True

    u_min = int(pc.get("uniform_min_chapters", 0) or 0)
    u_ratio = float(pc.get("uniform_length_ratio", 0.05) or 0.05)
    if u_min >= 3 and history_texts and chars >= min_cjk:
        recent_lens = [cjk_count(body) for _, body in history_texts[-(u_min - 1) :]] + [chars]
        if len(recent_lens) >= u_min and all(x >= min_cjk for x in recent_lens):
            avg = sum(recent_lens) / len(recent_lens)
            if avg > 0 and all(abs(x - avg) / avg <= u_ratio for x in recent_lens):
                uniform_alert = True
                uniform_detail = f"近 {len(recent_lens)} 章字数高度均齐（均值约 {int(round(avg))} 字，波动均 ≤{int(u_ratio*100)}%）"

    alert = bool(long_paras) or opening_wall or uniform_alert
    return {
        "alert": alert,
        "long_paras": long_paras,
        "opening_wall": opening_wall,
        "uniform_alert": uniform_alert,
        "uniform_detail": uniform_detail,
    }


def build_report(
    file_path: Path,
    rules: dict[str, Any],
    history_paths: list[Path] | None = None,
    names: list[str] | None = None,
    terms: list[str] | None = None,
    meta: dict[str, Any] | None = None,
    scene_names: list[str] | None = None,
) -> dict[str, Any]:
    text = file_path.read_text(encoding="utf-8")
    history_texts = [(p.name, p.read_text(encoding="utf-8")) for p in (history_paths or [])]
    active_meta = dict(meta or {"active_packs": []})
    check_names = list(scene_names) if scene_names else list(names or [])
    if scene_names:
        active_meta["scene_names"] = list(scene_names)
    ignore_terms = list(names or []) + list(scene_names or [])
    pain_points = analyze_pain_points(text, rules)
    plat = _analyze_platform_checks(text, text.splitlines(), rules, history_texts)
    if plat and "V2_structure" in pain_points:
        pain_points["V2_structure"]["platform"] = plat
        if plat["alert"]:
            pain_points["V2_structure"]["alert"] = True
    report: dict[str, Any] = {
        "file": str(file_path),
        "meta": active_meta,
        "metrics": analyze_metrics(text, rules),
        "pain_points": pain_points,
        "cross_chapter": analyze_cross_chapter(text, history_texts, rules, ignore_terms=ignore_terms),
    }
    if check_names or terms:
        report["guardrails"] = check_guardrails(text, check_names, terms or [])
    return report


def _badge(alert: bool, severity: str = "yellow") -> str:
    if not alert:
        return "[正常]"
    return "[红灯]" if severity == "red" else "[黄灯]"


def _format_term_hits(term_map: dict[str, list[dict[str, Any]]], limit: int = 8) -> list[str]:
    out = []
    shown = 0
    for term, entries in sorted(term_map.items(), key=lambda kv: -len(kv[1])):
        loc = ",".join(f"L{e['line']}" for e in entries[:4])
        sample = entries[0]["snippet"]
        out.append(f"  - `{term}` ×{len(entries)} ({loc})：{sample}")
        shown += 1
        if shown >= limit:
            remaining = len(term_map) - shown
            if remaining > 0:
                out.append(f"  - …其余 {remaining} 项省略")
            break
    return out


def render_markdown(report: dict[str, Any], rules: dict[str, Any]) -> str:
    m = report["metrics"]
    p = report["pain_points"]
    th = rules["thresholds"]
    meta = report.get("meta") or {}
    packs_str = "、".join(meta.get("active_packs") or []) or "仅通用底座"
    lines: list[str] = [f"# 预检快照：`{Path(report['file']).name}`"]
    if meta.get("book_title"):
        lines.append(f"- 书目：{meta['book_title']}｜生效规则包：{packs_str}")
    else:
        lines.append(f"- 生效规则包：{packs_str}")

    cv_flag = (
        "[黄灯]"
        if m["cjk_chars"] >= 500 and m["sentences"] >= 15 and m["sentence_cv"] < th["sentence_cv_low"]
        else "[正常]"
    )
    pp_flag = "[黄灯]" if m["dialogue_pingpong_max"] > th["dialogue_pingpong_max"] else "[正常]"
    lines.append(
        f"- 基础：汉字 {m['cjk_chars']}｜句数 {m['sentences']}（均长 {m['sentence_mean']}，CV {m['sentence_cv']} {cv_flag}）"
        f"｜段数 {m['paragraphs']}（极差 {m['paragraph_range']}）"
    )
    lines.append(
        f"- 对话：{m['dialogue_segments']} 段（占比 {m['dialogue_ratio']*100:.1f}%）｜最长纯对话连排 {m['dialogue_pingpong_max']} 行"
        + (f" (L{m['dialogue_pingpong_line']})" if m["dialogue_pingpong_line"] else "")
        + f" {pp_flag}"
    )
    punct_summary = "｜".join(f"{k}:{v['count']}({v['per_1k']}/k)" for k, v in m["punctuation"].items())
    lines.append(f"- 标点：{punct_summary}")

    lines.append("\n## 六大雷区检查")

    p1 = p["P1_contrast"]
    lines.append(
        f"- **P1 不是/而是及变体** {_badge(p1['alert'], 'yellow')}：{p1['count']} 处（{p1['per_1k']}/千字，上限 {th['contrast_max_per_1k']}）"
        + (f"，500字扎堆 {len(p1['clusters'])} 组" if p1["clusters"] else "")
    )
    for h in p1["hits"][:6]:
        lines.append(f"  - L{h['line']}：{h['snippet']}")

    p2 = p["P2_compression"]
    lines.append(
        f"- **P2 压缩/单字/怪词与书面动词** {_badge(p2['alert'], 'yellow')}：硬凑词 {p2['forced_total']} 处｜"
        f"书面注水动词 {p2['stiff_verb_total']} 处（{p2['stiff_verb_per_1k']}/千字）｜"
        f"伪书面词 {p2.get('pseudo_literary_total', 0)} 处｜"
        f"X一Y压缩 {p2.get('compression_formula_count', 0)} 处｜"
        f"短碎句连排 {len(p2['short_runs'])} 处｜自然缓冲词 {p2['buffer_total']}（{p2['buffer_per_1k']}/千字，建议≥{th['buffer_min_per_1k']}）"
    )
    lines.extend(_format_term_hits(p2["forced_hits"], limit=6))
    lines.extend(_format_term_hits(p2["stiff_verb_hits"], limit=8))
    lines.extend(_format_term_hits(p2.get("pseudo_literary_hits", {}), limit=6))
    for h in p2.get("compression_formula_hits", [])[:5]:
        lines.append(f"  - X一Y压缩 L{h['line']} `{h['match']}`：{h['snippet']}")
    for r in p2["short_runs"][:4]:
        lines.append(f"  - 短句连排 L{r['start_line']}-L{r['end_line']}（{r['count']}句）：{r['sample']}")

    p3 = p["P3_precision"]
    lines.append(f"- **P3 精准数字与现代单位** {_badge(p3['alert'], 'red')}：{p3['count']} 处")
    for h in p3["hits"][:8]:
        lines.append(f"  - L{h['line']} `{h['match']}`：{h['snippet']}")

    p4 = p["P4_inflation"]
    seg = p4["segments"]
    trend = f"前{seg['front']['per_1k']}/中{seg['mid']['per_1k']}/后{seg['rear']['per_1k']}(每千字)"
    lines.append(
        f"- **P4 形容词堆叠与膨胀** {_badge(p4['alert'], 'yellow')}：极值词 {p4['total']} 处（{p4['per_1k']}/千字，{trend}"
        + ("，⚠后段膨胀" if p4["rear_inflating"] else "")
        + f"）｜堆叠句 {len(p4['adj_stacks'])} 处"
    )
    lines.extend(_format_term_hits(p4["hits"], limit=6))
    for s in p4["adj_stacks"][:5]:
        lines.append(f"  - L{s['line']}（{s['reason']}）：{s['snippet']}")

    p5 = p["P5_jargon"]
    lines.append(f"- **P5 现代黑话/时代与题材串台** {_badge(p5['alert'], 'red')}：{p5['total']} 处")
    lines.extend(_format_term_hits(p5["modern_hits"], limit=6))
    lines.extend(_format_term_hits(p5["era_hits"], limit=4))

    p6 = p["P6_defensive_negation"]
    lines.append(
        f"- **P6 反向自证清白句** {_badge(p6['alert'], 'red')}：句式 {p6['pattern_count']} 处｜否定词总数 {p6['neg_token_total']}（{p6['neg_token_per_1k']}/千字）"
    )
    for h in p6["pattern_hits"][:6]:
        lines.append(f"  - L{h['line']}：{h['snippet']}")

    m7 = p["M7_cliches"]
    lines.append("\n## 通用套话与题材高频特征词")
    ai_flag = "[黄灯]" if m7["ai_total"] >= 4 else ("[提示]" if m7["ai_total"] > 0 else "[正常]")
    lines.append(f"- 通用 AI 套词 {ai_flag}：{m7['ai_total']} 处")
    lines.extend(_format_term_hits(m7["ai_hits"], limit=6))
    if m7["genre_overused"]:
        over = "、".join(f"`{k}`×{len(v)}" for k, v in m7["genre_overused"].items())
        lines.append(f"- 题材高频特征词重复 [黄灯]：{over}（阈值 ≥{m7['genre_warn_count']} 次，避免单章复用）")
    elif m7["genre_counts"]:
        fc = "、".join(f"{k}×{v}" for k, v in sorted(m7["genre_counts"].items(), key=lambda kv: -kv[1])[:8])
        lines.append(f"- 题材特征词 [提示]：{fc}")
    else:
        lines.append("- 题材特征词 [正常]：未命中高频模板词")
    burst_flag = "[黄灯]" if m7.get("burst_alert") else "[正常]"
    lines.append(
        f"- 突发/用力副词词族 {burst_flag}：{m7.get('burst_total', 0)} 处"
        f"（{m7.get('burst_per_1k', 0.0)}/千字，软上限 {m7.get('burst_max_per_1k', 2.5)}，按词族控密度不清零）"
    )
    if m7.get("burst_alert"):
        lines.extend(_format_term_hits(m7.get("burst_hits", {}), limit=6))
    for fdata in (m7.get("word_families") or {}).values():
        if fdata.get("alert"):
            lines.append(
                f"- {fdata['label']} [黄灯]：{fdata['total']} 处（{fdata['per_1k']}/千字，软上限 {fdata['max_per_1k']}）"
            )
            lines.extend(_format_term_hits(fdata.get("hits", {}), limit=5))

    v2s = p.get("V2_structure")
    if v2s and v2s.get("alert"):
        lines.append("\n## 结构与章尾专项（v2.0）")
        if v2s["tail_preach"]["alert"]:
            lines.append(f"- **章尾升华/小结句** [黄灯]：{v2s['tail_preach']['count']} 处")
            for h in v2s["tail_preach"]["hits"][:4]:
                lines.append(f"  - L{h['line']} `{h['match']}`：{h['snippet']}")
        if v2s["similes"]["alert"]:
            lines.append(
                f"- **明喻密度偏高** [黄灯]：{v2s['similes']['count']} 处（{v2s['similes']['per_1k']}/千字）"
            )
        if v2s["multi_smell"]["alert"]:
            lines.append(f"- **三联气味堆叠** [黄灯]：{v2s['multi_smell']['count']} 处")
            for h in v2s["multi_smell"]["hits"][:4]:
                lines.append(f"  - L{h['line']}：{h['snippet']}")
        if v2s["short_para_runs"]["alert"]:
            lines.append(f"- **独行短段连排** [黄灯]：{v2s['short_para_runs']['count']} 组")
            for r in v2s["short_para_runs"]["runs"][:3]:
                lines.append(f"  - L{r['start_line']}-L{r['end_line']}（{r['count']}段）：{r['sample']}")
        plat = v2s.get("platform")
        if plat and plat.get("alert"):
            if plat.get("long_paras"):
                lines.append(f"- **平台长段墙** [黄灯]：{len(plat['long_paras'])} 段过长（移动端阅读易压眼）")
                for lp in plat["long_paras"][:4]:
                    lines.append(f"  - L{lp['line']}（{lp['cjk']}字）：{lp['snippet']}")
            if plat.get("opening_wall"):
                lines.append("- **前300字开局灌水墙** [黄灯]：首段偏长且无对话切入，建议拆短直入冲突")
            if plat.get("uniform_alert"):
                lines.append(f"- **章长均质度预警** [黄灯]：{plat['uniform_detail']}，建议随戏份自然起伏")

    if "guardrails" in report:
        g = report["guardrails"]
        lines.append("\n## 护栏核对")
        if g["names_missing"]:
            lines.append(f"- 缺失角色名 [黄灯]：{'、'.join(g['names_missing'])}")
        elif g["names_present"]:
            lines.append("- 角色名 [正常]：" + "、".join(f"{k}({v})" for k, v in g["names_present"].items()))
        if g["terms_missing"]:
            lines.append(f"- 缺失设定词 [黄灯]：{'、'.join(g['terms_missing'])}")
        elif g["terms_present"]:
            lines.append("- 设定词 [正常]：" + "、".join(f"{k}({v})" for k, v in g["terms_present"].items()))

    if report["cross_chapter"]:
        lines.append("\n## 跨章重复短语（防串章复读）")
        for item in report["cross_chapter"][:10]:
            srcs = "、".join(item["sources"][:3])
            sb_tag = f" [跨{item['chapters']}章慢毒]" if item.get("slow_burn") else ""
            lines.append(f"- `{item['phrase']}`{sb_tag}：本章×{item['current_count']}｜见于 {srcs}")

    if "comparison" in report:
        c = report["comparison"]
        lines.append("\n## 改前改后对照（--before）")
        lines.append(
            f"- 字数变化 {c['cjk_delta']:+d}｜句长CV变化 {c['cv_delta']:+.3f}｜"
            f"P1:{c['P1_delta']:+d} P2怪词:{c['P2_forced_delta']:+d} P2书面词:{c['P2_stiff_verb_delta']:+d} P3:{c['P3_delta']:+d} "
            f"P4:{c['P4_inflation_delta']:+d} P5:{c['P5_jargon_delta']:+d} 套词:{c['ai_cliche_delta']:+d} 用力副词:{c.get('burst_adverb_delta', 0):+d}"
        )
        if c["P6_neg_spike_alert"]:
            lines.append(
                f"- **[红灯] 痛点6预警：否定词飙升** {c['P6_neg_token_before']} → {c['P6_neg_token_after']}"
                f"（{c['P6_neg_delta']:+d}，{c['P6_neg_ratio']}倍）！疑似重写时出现“没有…没有…”自证清白"
            )
        else:
            lines.append(
                f"- 否定词变化 [正常]：{c['P6_neg_token_before']} → {c['P6_neg_token_after']}（{c['P6_neg_delta']:+d}）"
            )
        if c["P2_buffer_drop_alert"]:
            lines.append(f"- **[黄灯] 自然缓冲词下降** {c['P2_buffer_per_1k_delta']:+.2f}/千字，留意是否被改得过干过紧")

    lines.append("\n> 说明：本报告仅作快速举证，不替代文学编辑精读与监制语感终审。")
    return "\n".join(lines) + "\n"


def _parse_csv(raw: str | None) -> list[str]:
    if not raw:
        return []
    return [x.strip() for x in raw.split(",") if x.strip()]


def main(argv: list[str] | None = None) -> int:
    repo_root = Path(__file__).resolve().parent.parent
    default_config = repo_root / "config" / "rules.base.json"
    default_packs_dir = repo_root / "config" / "packs"
    parser = argparse.ArgumentParser(description="Multi-genre Chinese fiction AI-flavor pre-scanner")
    parser.add_argument("file", type=Path, help="Target chapter text/markdown file")
    parser.add_argument("--config", type=Path, default=default_config, help="Path to rules.base.json")
    parser.add_argument("--packs-dir", type=Path, default=default_packs_dir, help="Directory containing pack JSON files")
    parser.add_argument("--styles-dir", type=Path, default=repo_root / "config" / "styles", help="Directory containing style pack JSON files")
    parser.add_argument("--packs", type=str, default=None, help="Comma-separated rule pack names")
    parser.add_argument("--style-pack", type=str, default=None, help="Tier-3 style pack name")
    parser.add_argument("--book-config", type=Path, default=None, help="Path to books/<slug>/book_config.json")
    parser.add_argument("--before", type=Path, default=None, help="Previous draft for delta & P6 spike check")
    parser.add_argument("--history", type=Path, nargs="+", default=None, help="Prior chapters for cross-chapter phrase check")
    parser.add_argument("--names", type=str, default=None, help="Comma-separated required character names")
    parser.add_argument("--scene-names", type=str, default=None, help="Comma-separated scene-present character names")
    parser.add_argument("--terms", type=str, default=None, help="Comma-separated required worldview terms")
    parser.add_argument("--format", choices=("md", "json"), default="md", help="Output format")
    args = parser.parse_args(argv)

    if not args.file.is_file():
        print(f"Error: file not found: {args.file}", file=sys.stderr)
        return 1
    if args.book_config and not args.book_config.is_file():
        print(f"Error: --book-config not found: {args.book_config}", file=sys.stderr)
        return 1

    try:
        rules, meta = load_merged_rules(
            args.config,
            args.packs_dir,
            _parse_csv(args.packs),
            args.book_config,
            styles_dir=args.styles_dir,
            style_pack=args.style_pack,
        )
    except FileNotFoundError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    names = _merge_list_unique(meta["required_names"], _parse_csv(args.names), [])
    scene_names = _parse_csv(args.scene_names)
    terms = _merge_list_unique(meta["required_terms"], _parse_csv(args.terms), [])
    report = build_report(args.file, rules, args.history, names, terms, meta=meta, scene_names=scene_names or None)
    if args.before:
        if not args.before.is_file():
            print(f"Error: --before file not found: {args.before}", file=sys.stderr)
            return 1
        before_report = build_report(args.before, rules, meta=meta)
        report["comparison"] = compare_with_before(before_report, report, rules)

    if args.format == "json":
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(render_markdown(report, rules), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
