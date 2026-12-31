#!/usr/bin/env python3
"""Append editorial fix records to a book's expression_log.md and tally categories."""

from __future__ import annotations

import argparse
import re
from collections import Counter
from pathlib import Path

VALID_CATEGORIES = (
    "P1",
    "P2",
    "P3",
    "P4",
    "P5",
    "P6",
    "Genre",
    "Worldview",
    "Structure",
    "Voice",
)

TABLE_HEADER = "| 章节 | 类别 | 原句（问题） | 改后（活人感） | 归因 |"
TABLE_SEP = "| :--- | :--- | :--- | :--- | :--- |"
UNESCAPED_PIPE_RE = re.compile(r"(?<!\\)\|")


def _parse_table_row(line: str) -> list[str] | None:
    s = line.strip()
    if not (s.startswith("|") and s.endswith("|")):
        return None
    cells = [c.strip() for c in UNESCAPED_PIPE_RE.split(s[1:-1])]
    return cells if len(cells) == 5 else None


def _escape_cell(value: str) -> str:
    return value.replace("\r\n", " ").replace("\n", " ").replace("|", "\\|").strip()


def _ensure_log_file(log_path: Path) -> str:
    if not log_path.exists():
        log_path.parent.mkdir(parents=True, exist_ok=True)
        starter = (
            "# 动态错题与表达库（Expression Log）\n\n"
            "## 记录表\n\n"
            f"{TABLE_HEADER}\n"
            f"{TABLE_SEP}\n\n"
            "## 定期提炼的正向个人规则（每满15-20条汇总一次）\n\n"
            "- （待积累满 15 条后汇总）\n"
        )
        log_path.write_text(starter, encoding="utf-8")
        return starter
    return log_path.read_text(encoding="utf-8")


def append_fix(
    log_path: Path,
    chapter: str,
    category: str,
    orig: str,
    revised: str,
    why: str,
) -> tuple[int, Counter[str]]:
    content = _ensure_log_file(log_path)
    row = (
        f"| {_escape_cell(chapter)} | {_escape_cell(category)} "
        f"| {_escape_cell(orig)} | {_escape_cell(revised)} | {_escape_cell(why)} |"
    )

    lines = content.splitlines()
    in_record_section = False
    insert_at = None
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("## 记录表"):
            in_record_section = True
            continue
        if in_record_section and stripped.startswith("## "):
            break
        if in_record_section:
            if stripped.startswith("| :---"):
                insert_at = idx + 1
            elif stripped.startswith("|") and "原句（问题）" not in stripped:
                insert_at = idx + 1

    if insert_at is None:
        lines.extend(["", "## 记录表", "", TABLE_HEADER, TABLE_SEP, row])
    else:
        lines.insert(insert_at, row)

    updated = "\n".join(lines) + "\n"
    log_path.write_text(updated, encoding="utf-8")

    counts: Counter[str] = Counter()
    total = 0
    in_record_section = False
    for line in lines:
        s = line.strip()
        if s.startswith("## 记录表"):
            in_record_section = True
            continue
        if in_record_section and s.startswith("## "):
            break
        if not in_record_section or not s.startswith("|") or s.startswith("| :---") or "原句（问题）" in s:
            continue
        cells = _parse_table_row(s)
        if cells:
            cat = cells[1]
            if cat and cat != "类别":
                counts[cat] += 1
                total += 1
    return total, counts


def main(argv: list[str] | None = None) -> int:
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Log editorial fixes into expression_log.md")
    parser.add_argument("--book", type=str, default=None, help="Book slug under books/<slug>/")
    parser.add_argument("--file", type=Path, default=None, help="Explicit expression_log.md path")
    parser.add_argument("--root", type=Path, default=repo_root, help="Repository root (used with --book)")
    parser.add_argument("--chapter", required=True, help="Chapter label, e.g. Ch01")
    parser.add_argument("--category", required=True, choices=VALID_CATEGORIES, help="Fix category")
    parser.add_argument("--orig", required=True, help="Original problematic sentence")
    parser.add_argument("--revised", required=True, help="Humanized / revised sentence")
    parser.add_argument("--why", required=True, help="Root-cause note")
    args = parser.parse_args(argv)

    if args.file:
        target = args.file
    elif args.book:
        target = args.root / "books" / args.book / "expression_log.md"
    else:
        target = args.root / "templates" / "expression_log.md"

    total, counts = append_fix(target, args.chapter, args.category, args.orig, args.revised, args.why)
    summary = "、".join(f"{k}:{v}" for k, v in sorted(counts.items()))
    print(f"已记录至 {target}（累计 {total} 条｜{summary}）")
    if total >= 15 and total % 15 == 0:
        print(
            f"[提示] 表达库已累计 {total} 条，建议汇总 3-5 条正向文风规则并更新至对应书籍的 style_anchors.md。"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
