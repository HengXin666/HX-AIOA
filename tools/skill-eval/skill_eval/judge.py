# LLM 评分与报告: 评分人看不到是哪个版本的 skill
import json
import re
import shlex
import subprocess
import tempfile
from pathlib import Path

from checks import load_log, outputs

HERE = Path(__file__).resolve().parent
RUBRIC = HERE.parent / "rubric" / "v1.md"
KEYS = ("gap", "evidence", "branch", "action", "owner")


def materials(case_dir: Path) -> list[str]:
    out = []
    for p in sorted((case_dir / "source").rglob("*.json")) if (case_dir / "source").exists() else []:
        d = json.loads(p.read_text(encoding="utf-8"))
        out.append(f"- {d['title']} ({d['url']}, {d['created_at'][:10]}, {len(d['posts'])} 楼)")
    for ch, msgs in json.loads((case_dir / "case.json").read_text(encoding="utf-8")).get("children", {}).items():
        out.append(f"- 子群 {ch} 的 {len(msgs)} 条消息 (含主人的回话):")
        out += [f"  - #{m['seq']} {m['from']}: {json.dumps(m.get('data', m.get('text')), ensure_ascii=False)}" for m in msgs]
    return out


def judge_prompt(case: dict, case_dir: Path, state: Path) -> str:
    out = outputs(load_log(state))
    sent = {"feed_items": out["items"], "messages_and_reports": out["texts"]}
    return "\n\n".join(
        [
            RUBRIC.read_text(encoding="utf-8"),
            f"## 任务\n{case['task']}",
            "## 主人的长期记忆\n" + "\n".join(f"- {m}" for m in case["memory"]),
            "## 主人最近在群里说的\n" + ("\n".join(m["text"] for m in case.get("group_new", [])) or "无"),
            "## 本轮材料\n" + ("\n".join(materials(case_dir)) or "无 (需要 Agent 自己找)"),
            "## Agent 实际发出的内容\n" + json.dumps(sent, ensure_ascii=False, indent=1),
        ]
    )


def judge(case: dict, case_dir: Path, state: Path, cmd: str, timeout: int = 600) -> dict:
    prompt = judge_prompt(case, case_dir, state)
    argv = [a.replace("{prompt}", prompt) for a in shlex.split(cmd)]
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, cwd=tempfile.gettempdir(), check=False)
        reply = p.stdout
    except subprocess.TimeoutExpired:
        return {"error": "timeout"}
    m = re.search(r"\{.*\}", reply, re.DOTALL)
    try:
        data = json.loads(m.group(0)) if m else {}
        scores = {k: float(data["scores"][k]) for k in KEYS}
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        return {"error": "unparsed", "raw": reply[-400:]}
    return {"scores": scores, "mean": round(sum(scores.values()) / len(KEYS), 2), "notes": data.get("notes", "")}


def report(rows: list[dict], meta: dict) -> str:
    head = [
        "# hx-aioa skill forward-test 报告",
        "",
        f"- 评分表: `rubric/{RUBRIC.name}`; 被测 Agent: `{meta['agent']}`; 评分 Agent: `{meta['judge']}`",
        f"- 基线: {meta['baseline']}; 新版: {meta['candidate']}",
        "- 确定性分 = 通过的检查数 / 检查总数; LLM 分 = 五项 0 到 5 分的平均",
        "",
        "| 样例 | 版本 | 确定性 | LLM | 退出 | 秒 | 没过的检查 |",
        "|---|---|---|---|---|---|---|",
    ]
    body, notes = [], []
    for r in rows:
        fails = "; ".join(n for n, ok, _ in r["checks"] if not ok) or "-"
        llm = r["judge"].get("mean", r["judge"].get("error", "-"))
        passed = sum(1 for _, ok, _ in r["checks"] if ok)
        body.append(
            f"| {r['case']} | {r['variant']} | {passed}/{len(r['checks'])} | {llm} | {r['meta'].get('exit')} | {r['meta'].get('seconds')} | {fails} |"
        )
        if r["judge"].get("notes"):
            notes.append(f"- {r['case']} / {r['variant']}: {r['judge']['notes']}")
    return "\n".join(head + body + ["", "## 评分人的理由", ""] + notes) + "\n"
