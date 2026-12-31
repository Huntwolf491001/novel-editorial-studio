#!/usr/bin/env python3
"""List available genre and platform rule packs in config/packs/."""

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
                "label": data.get("label", path.stem),
                "description": data.get("description", ""),
                "highlights": "；".join(highlights) or "—",
            }
        )
    return items


def main() -> int:
    packs_dir = Path(__file__).resolve().parent.parent / "config" / "packs"
    packs = list_packs(packs_dir)
    print("| Pack ID | 中文名 | 用途说明 | 规则摘要 |")
    print("| :--- | :--- | :--- | :--- |")
    for p in packs:
        print(f"| `{p['name']}` | {p['label']} | {p['description']} | {p['highlights']} |")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
