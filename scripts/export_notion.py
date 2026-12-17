#!/usr/bin/env python3
"""
Export Azabrass (吹奏楽研究) hint/menu JSON files from content/prescriptions/*.json into:
  1. docs/data/prescriptions.json        (Web app data bundle)
  2. notion/exported/<id>.md             (Notion page import Markdown)
  3. notion/exported/prescriptions-db.csv (Notion Database import CSV)

Uses only the Python standard library.
"""

from __future__ import annotations

import csv
import json
import pathlib
from typing import Any


def load_prescriptions(source_dir: pathlib.Path) -> list[dict[str, Any]]:
    files = sorted(source_dir.glob("*.json"))
    prescriptions: list[dict[str, Any]] = []
    for path in files:
        data = json.loads(path.read_text(encoding="utf-8"))
        prescriptions.append(data)
    # Newest first (ties: larger ID first), matching compareNewestFirst in docs/app.js
    prescriptions.sort(key=lambda rx: (rx.get("published_date", ""), rx["id"]), reverse=True)
    return prescriptions


def step_meta(step: dict[str, Any]) -> str:
    """Optional （目安 / ドローン） suffix; hints may omit either one."""
    parts = []
    if step.get("duration_minutes"):
        parts.append(f"目安 {step['duration_minutes']}分")
    if step.get("drone_id"):
        parts.append(f"ドローン: `{step['drone_id']}`")
    return f"（{' / '.join(parts)}）" if parts else ""


def render_notion_markdown(rx: dict[str, Any]) -> str:
    """Render a single Azabrass hint entry into clean Notion-importable Markdown."""
    service_name = rx.get("service_name", "吹奏楽研究")
    copy = rx.get("copy", {})
    fb = rx.get("feedback_form", {})
    gf = fb.get("google_form", {})

    lines: list[str] = []
    lines.append(f"# [{service_name}] {rx['title']}")
    lines.append("")
    if copy.get("top_intro"):
        lines.append("## トップ紹介文（原文）")
        for line in copy["top_intro"].splitlines():
            lines.append(f"> {line}")
        lines.append("")
    if copy.get("hints_intro"):
        lines.append("## ヒント（大切なこと）導入文（原文）")
        lines.append(f"> {copy['hints_intro']}")
        lines.append("")
    if copy.get("drone_intro"):
        lines.append("## 純正律ドローン（音の道具箱）説明文（原文）")
        for line in copy["drone_intro"].splitlines():
            lines.append(f"> {line}")
        lines.append("")
    lines.append("## 基本情報")
    lines.append(f"- **サービス名**: {service_name}")
    lines.append(f"- **ヒントID**: `{rx['id']}`")
    lines.append(f"- **ラベル**: {rx.get('week_label', '')}")
    lines.append(f"- **公開日**: {rx.get('published_date', '')}")
    lines.append(f"- **ステータス**: {rx.get('status', '')}")
    lines.append(f"- **対象セクション**: {rx.get('target_section', '')}")
    lines.append(f"- **目安時間**: {rx.get('duration_minutes', '')}分")
    lines.append(f"- **バテ注意度**: {rx.get('fatigue_level', '')} / {rx.get('fatigue_max', 5)}")
    lines.append(f"- **推奨ドローン**: {', '.join(rx.get('recommended_drones', []))}")
    lines.append("")
    lines.append("## 運用・安全上の最優先ルール")
    lines.append(f"> **プロの指導方針を最優先**: {rx.get('guidance_priority_notice', '')}")
    lines.append("")
    lines.append(f"- **バテ防止の合言葉**: {rx.get('fatigue_quick_rule', '')}")
    for rule in rx.get("fatigue_rules", []):
        lines.append(f"- **{rule['title']}**: {rule['detail']}")
    lines.append("")
    lines.append("## ヒントのステップ（シンプル一覧）")
    for step in rx.get("steps", []):
        lines.append(
            f"{step['order']}. **{step['title']}**{step_meta(step)}"
        )
        for line in step.get("short_action", "").splitlines():
            lines.append(f"   - {line}")
        for choice in step.get("choices", []):
            lines.append(f"     - {choice}")
    lines.append("")
    lines.append("## 詳細・コツ（折りたたみ参照用）")
    lines.append("")
    for step in rx.get("steps", []):
        if not step.get("goal"):
            continue
        lines.append(f"### ステップ{step['order']}：{step['title']}（目安 {step['duration_minutes']}分）")
        lines.append(f"- **使用ドローン**: `{step['drone_id']}`")
        lines.append(f"- **ゴール**: {step['goal']}")
        lines.append("")
        lines.append("**詳しいやり方**")
        for idx, inst in enumerate(step.get("instructions", []), start=1):
            lines.append(f"{idx}. {inst}")
        lines.append("")
        lines.append(f"- **聴くポイント**: {step.get('listen_for', '')}")
        lines.append(f"- **トロンボーン向け補足**: {step.get('trombone_tip', '')}")
        lines.append(f"- **他金管・共通補足**: {step.get('brass_tip', '')}")
        lines.append("")

    lines.append("## 一次ソース・根拠（譜面スキャン画像なし・番号のみ参照）")
    for src in rx.get("primary_sources", []):
        lines.append(f"- **{src['category']}**: {src['title']}")
        lines.append(f"  - 参照箇所: {src['reference']}")
        lines.append(f"  - 目的: {src['purpose']}")
    lines.append("")

    lines.append(f"## {fb.get('form_title', 'お便りフォーム')}（7項目）")
    if copy.get("letter_prompt"):
        lines.append(f"> {copy['letter_prompt']}")
        lines.append("")
    if gf.get("enabled") and gf.get("base_url"):
        lines.append(f"- **回答URL**: {gf['base_url']}")
    if fb.get("form_description"):
        lines.append(f"- **フォーム説明文**: {fb['form_description']}")
    for field in fb.get("schema_fields", []):
        opt_note = ""
        if field.get("options"):
            opt_note = f"（{' / '.join(field['options'])}）"
        lines.append(f"- **{field['label']}**{opt_note}")
    lines.append("")
    return "\n".join(lines)


def write_notion_csv(prescriptions: list[dict[str, Any]], csv_path: pathlib.Path) -> None:
    """Write Notion Database import CSV (UTF-8 with BOM for Excel/Notion friendliness)."""
    fieldnames = [
        "サービス名",
        "タイトル",
        "ヒントID",
        "ラベル",
        "公開日",
        "ステータス",
        "対象セクション",
        "対象楽器",
        "目安時間(分)",
        "バテ注意度",
        "ヒント導入文",
        "推奨ドローン",
        "ステップ数",
        "一次ソース",
        "お便りフォーム項目",
    ]
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for rx in prescriptions:
            steps = rx.get("steps", [])
            sources_summary = " / ".join(
                f"{s['category']}:{s['title']}" for s in rx.get("primary_sources", [])
            )
            form_fields = " / ".join(
                fld["label"]
                for fld in rx.get("feedback_form", {}).get("schema_fields", [])
            )
            writer.writerow(
                {
                    "サービス名": rx.get("service_name", "吹奏楽研究"),
                    "タイトル": rx.get("title", ""),
                    "ヒントID": rx.get("id", ""),
                    "ラベル": rx.get("week_label", ""),
                    "公開日": rx.get("published_date", ""),
                    "ステータス": rx.get("status", ""),
                    "対象セクション": rx.get("target_section", ""),
                    "対象楽器": ", ".join(rx.get("target_instruments", [])),
                    "目安時間(分)": rx.get("duration_minutes", ""),
                    "バテ注意度": f"{rx.get('fatigue_level', '')}/{rx.get('fatigue_max', 5)}",
                    "ヒント導入文": rx.get("copy", {}).get("hints_intro", ""),
                    "推奨ドローン": ", ".join(rx.get("recommended_drones", [])),
                    "ステップ数": len(steps),
                    "一次ソース": sources_summary,
                    "お便りフォーム項目": form_fields,
                }
            )


def main() -> None:
    repo_root = pathlib.Path(__file__).resolve().parent.parent
    source_dir = repo_root / "content" / "prescriptions"
    docs_data_dir = repo_root / "docs" / "data"
    notion_export_dir = repo_root / "notion" / "exported"

    prescriptions = load_prescriptions(source_dir)
    if not prescriptions:
        raise SystemExit(f"No prescription JSON files found in {source_dir}")

    # 1. Export Web app bundle (docs/data/prescriptions.json)
    docs_data_dir.mkdir(parents=True, exist_ok=True)
    bundle_path = docs_data_dir / "prescriptions.json"
    bundle = {
        "schema_version": 3,
        "service_name": "吹奏楽研究",
        "count": len(prescriptions),
        "prescriptions": prescriptions,
    }
    bundle_path.write_text(
        json.dumps(bundle, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Exported {bundle_path.relative_to(repo_root)}")

    # 2. Export Notion Markdown pages (notion/exported/<id>.md)
    notion_export_dir.mkdir(parents=True, exist_ok=True)
    for rx in prescriptions:
        md_path = notion_export_dir / f"{rx['id']}.md"
        md_path.write_text(render_notion_markdown(rx), encoding="utf-8")
        print(f"Exported {md_path.relative_to(repo_root)}")

    # 3. Export Notion DB CSV (notion/exported/prescriptions-db.csv)
    csv_path = notion_export_dir / "prescriptions-db.csv"
    write_notion_csv(prescriptions, csv_path)
    print(f"Exported {csv_path.relative_to(repo_root)}")


if __name__ == "__main__":
    main()
