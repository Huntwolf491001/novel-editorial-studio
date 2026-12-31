#!/usr/bin/env python3
"""List available Tier-2 rule packs (config/packs/) and Tier-3 style packs (config/styles/)."""

from __future__ import annotations

import json
from pathlib import Path


def list_packs(packs_dir: Path) -> list[dict]:
    items = []
    for path in sorted(packs_dir.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        highlights = []
        if data.get("precision_unit_regex"):
            highlights.append("自定义度量衡正则")
        if data.get("platform_checks"):
            highlights.append("平台结构检测")
        for key, vals in (data.get("add_terms") or {}).items():
            if vals:
                highlights.append(f"+{key}:{len(vals)}")
        for key, vals in (data.get("remove_terms") or {}).items():
            if vals:
                highlights.append(f"-{key}:{len(vals)}")
        if data.get("thresholds"):
            th = ",".join(f"{k}={v}" for k, v in data["thresholds"].items())
            highlights.append(th)
        items.append(
            {
                "name": data.get("name", path.stem),
                "category": data.get("category", "genre"),
                "label": data.get("label", path.stem),
                "description": data.get("description", ""),
                "highlights": "；".join(highlights) or "—",
            }
        )
    return items


def list_style_packs(styles_dir: Path) -> list[dict]:
    if not styles_dir.is_dir():
        return []
    items = []
    for path in sorted(styles_dir.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        highlights = []
        if data.get("thresholds"):
            highlights.append(",".join(f"{k}={v}" for k, v in data["thresholds"].items()))
        if data.get("normal_word_families"):
            highlights.append(f"调校词族:{len(data['normal_word_families'])}")
        items.append(
            {
                "name": data.get("name", path.stem),
                "category": "style",
                "label": data.get("label", path.stem),
                "description": data.get("description", ""),
                "highlights": "；".join(highlights) or "—",
            }
        )
    return items


def main() -> int:
    cfg_dir = Path(__file__).resolve().parent.parent / "config"
    packs = list_packs(cfg_dir / "packs")
    print("## 第二层：题材 / 关系 / 平台约束包")
    print("| Pack ID | 类别 | 中文名 | 用途说明 | 规则摘要 |")
    print("| :--- | :--- | :--- | :--- | :--- |")
    for p in packs:
        print(f"| `{p['name']}` | {p['category']} | {p['label']} | {p['description']} | {p['highlights']} |")

    styles = list_style_packs(cfg_dir / "styles")
    if styles:
        print("\n## 第三层：文风语感包")
        print("| Style ID | 中文名 | 用途说明 | 规则摘要 |")
        print("| :--- | :--- | :--- | :--- |")
        for s in styles:
            print(f"| `{s['name']}` | {s['label']} | {s['description']} | {s['highlights']} |")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
