#!/usr/bin/env python3
"""Scaffold an isolated per-book editorial workspace under books/<slug>/."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SLUG_RE = re.compile(r"^[a-zA-Z0-9_-]+$")
BOOK_DOCS = ("story_bible.md", "character_voices.md", "style_anchors.md", "expression_log.md")


def _parse_packs(raw: str | None) -> list[str]:
    if not raw:
        return []
    out: list[str] = []
    for item in raw.split(","):
        name = item.strip()
        if name and name not in out:
            out.append(name)
    return out


def init_book(
    root: Path,
    slug: str,
    title: str,
    packs: list[str],
    writer_model: str,
    platform: str,
    force: bool = False,
    style_pack: str = "",
) -> Path:
    if not SLUG_RE.match(slug):
        raise ValueError(f"Invalid book slug '{slug}': use only letters, digits, '_' and '-'.")

    packs_dir = root / "config" / "packs"
    pack_datas: list[dict] = []
    for pname in packs:
        pack_file = packs_dir / f"{pname}.json"
        if not pack_file.is_file():
            available = sorted(p.stem for p in packs_dir.glob("*.json"))
            raise ValueError(
                f"Unknown rule pack '{pname}'. Available packs: {', '.join(available)}"
            )
        pack_datas.append(json.loads(pack_file.read_text(encoding="utf-8")))

    style_pack = (style_pack or "").strip()
    style_data: dict | None = None
    if style_pack:
        styles_dir = root / "config" / "styles"
        style_file = styles_dir / f"{style_pack}.json"
        if not style_file.is_file():
            available_styles = sorted(p.stem for p in styles_dir.glob("*.json")) if styles_dir.is_dir() else []
            raise ValueError(
                f"Unknown style pack '{style_pack}'. Available styles: {', '.join(available_styles)}"
            )
        style_data = json.loads(style_file.read_text(encoding="utf-8"))

    book_dir = root / "books" / slug
    if book_dir.exists() and any(book_dir.iterdir()) and not force:
        raise FileExistsError(
            f"Book directory already exists and is not empty: {book_dir} (use --force to overwrite)."
        )

    templates_dir = root / "templates"
    book_dir.mkdir(parents=True, exist_ok=True)
    drafts_dir = book_dir / "drafts"
    drafts_dir.mkdir(parents=True, exist_ok=True)
    (drafts_dir / ".gitkeep").write_text("", encoding="utf-8")
    finals_dir = book_dir / "finals"
    finals_dir.mkdir(parents=True, exist_ok=True)
    (finals_dir / ".gitkeep").write_text("", encoding="utf-8")
    for sub in ("outlines", "prompts", "kb"):
        sub_dir = book_dir / sub
        sub_dir.mkdir(parents=True, exist_ok=True)
        (sub_dir / ".gitkeep").write_text("", encoding="utf-8")

    volumes_path = book_dir / "volumes.json"
    if not volumes_path.exists() or force:
        volumes_path.write_text(json.dumps({"volumes": []}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    mem_dir = book_dir / "memory"
    mem_dir.mkdir(parents=True, exist_ok=True)
    mem_path = mem_dir / "state.json"
    if not mem_path.exists() or force:
        initial_memory = {
            "version": 1,
            "updatedAt": "",
            "currentTime": "",
            "currentLocation": "",
            "activeCast": [],
            "characterStates": [],
            "foreshadowing": [],
            "chapterSummaries": [],
            "volumeSummaries": [],
        }
        mem_path.write_text(json.dumps(initial_memory, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    book_config = {
        "version": "2.0",
        "slug": slug,
        "title": title,
        "writer_model": writer_model,
        "platform": platform,
        "pov_mode": "third_limited",
        "target_words": "4000-5000",
        "packs": packs,
        "style_pack": style_pack,
        "knowledge_bases": [],
        "thresholds": {},
        "precision_allowlist": [],
        "required_names": [],
        "required_terms": [],
        "add_terms": {
            "modern_jargon": [],
            "era_anachronisms": [],
            "genre_cliches": [],
            "stiff_written_verbs": [],
        },
        "remove_terms": {},
    }
    (book_dir / "book_config.json").write_text(
        json.dumps(book_config, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    header_banner = (
        f"> **所属书目**：《{title}》（`{slug}`）｜**执笔模型**：{writer_model}｜"
        f"**平台**：{platform}｜**挂载规则包**：{', '.join(packs) if packs else '仅通用底座'}\n\n"
    )
    for doc_name in BOOK_DOCS:
        src = templates_dir / doc_name
        body = src.read_text(encoding="utf-8")
        lines = body.splitlines()
        if lines and lines[0].startswith("# "):
            rendered = lines[0] + "\n\n" + header_banner + "\n".join(lines[1:]).lstrip("\n") + "\n"
        else:
            rendered = header_banner + body

        # Auto-append Tier-2 pack scaffolding & Tier-3 style pack cold-start anchors
        if doc_name == "story_bible.md":
            extra_sections: list[str] = []
            for pdata in pack_datas:
                scaf = (pdata.get("book_scaffolding") or {}).get("story_bible_sections") or []
                for sec in scaf:
                    heading = (sec.get("heading") or "").strip()
                    content = (sec.get("content") or "").strip()
                    if heading and content:
                        extra_sections.append(f"\n## {heading}（来自 `{pdata.get('name', '')}`）\n\n{content}\n")
            if extra_sections:
                rendered = rendered.rstrip() + "\n" + "".join(extra_sections)

        if doc_name == "character_voices.md":
            extra_fields: list[str] = []
            for pdata in pack_datas:
                for field in (pdata.get("book_scaffolding") or {}).get("character_fields") or []:
                    ft = str(field).strip()
                    if ft:
                        extra_fields.append(f"- **{ft}**（待填）")
            if extra_fields:
                rendered = rendered.rstrip() + "\n\n### 外挂包专属角色字段\n" + "\n".join(extra_fields) + "\n"

        if doc_name == "style_anchors.md" and style_data:
            bullets = [f"- {b}" for b in (style_data.get("style_anchors_bullets") or []) if str(b).strip()]
            if bullets:
                s_label = style_data.get("label", style_pack)
                rendered = (
                    rendered.rstrip()
                    + f"\n\n### 文风语感包冷启动锚点（{s_label} / `{style_pack}`）\n"
                    + "\n".join(bullets)
                    + "\n"
                )

        (book_dir / doc_name).write_text(rendered, encoding="utf-8")

    return book_dir


def main(argv: list[str] | None = None) -> int:
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Initialize an isolated novel workspace under books/<slug>/")
    parser.add_argument("--book", required=True, help="Directory slug (letters, digits, '_' or '-')")
    parser.add_argument("--title", required=True, help="Book title")
    parser.add_argument("--packs", default="", help="Comma-separated rule pack names (see scripts/list_packs.py)")
    parser.add_argument("--style-pack", default="", help="Tier-3 style pack name under config/styles/")
    parser.add_argument("--writer-model", default="Gemini Neon high (Gemini App)", help="Drafting AI model name")
    parser.add_argument("--platform", default="番茄小说", help="Target publishing platform")
    parser.add_argument("--root", type=Path, default=repo_root, help="Repository root directory")
    parser.add_argument("--force", action="store_true", help="Overwrite an existing book workspace")
    args = parser.parse_args(argv)

    packs = _parse_packs(args.packs)
    try:
        book_dir = init_book(
            args.root,
            args.book,
            args.title,
            packs,
            args.writer_model,
            args.platform,
            force=args.force,
            style_pack=args.style_pack,
        )
    except (ValueError, FileExistsError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"已创建新书独立工作区：{book_dir}")
    print("  - drafts/：存放原稿与过程修订稿（如 ch01_raw.md、ch01_v1.md）")
    print("  - finals/：仅存放定稿终稿（如 ch01.md）")
    print("\n常用命令：")
    print(
        f"  python3 scripts/prescan.py books/{args.book}/drafts/ch02_raw.md "
        f"--book-config books/{args.book}/book_config.json "
        f"--history books/{args.book}/finals/ch01.md"
    )
    print(
        f"  python3 scripts/log_fix.py --book {args.book} --chapter Ch01 --category P2 "
        "--orig \"原句\" --revised \"改后句\" --why \"归因\""
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
