# 入口: run 跑被测 Agent, score 做确定性检查与 LLM 评分并写报告
import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from checks import run_checks
from judge import judge, report
from runner import export_skill, list_cases, load_case, run_one

AGENT = "claude -p {prompt} --dangerously-skip-permissions --output-format json"
JUDGE = "claude -p {prompt} --output-format text"


def cmd_run(a) -> int:
    out = Path(a.out).resolve()
    skill = Path(a.skill).resolve() if a.skill else export_skill(a.ref, out / "_skill")
    cases = list_cases(a.cases)
    with ThreadPoolExecutor(max_workers=a.jobs) as ex:
        metas = list(ex.map(lambda c: run_one(c, skill, out, a.agent_cmd, a.timeout), cases))
    (out / "run.json").write_text(
        json.dumps({"skill": str(skill), "ref": a.ref, "agent": a.agent_cmd, "runs": metas}, ensure_ascii=False, indent=1)
    )
    print(json.dumps(metas, ensure_ascii=False, indent=1))
    return 0


def score_variant(run_dir: Path, label: str, names, judge_cmd: str | None, jobs: int) -> list[dict]:
    def one(case_dir: Path) -> dict:
        case = load_case(case_dir)
        state = run_dir / f".{case_dir.name}-state"
        meta = json.loads((state / "meta.json").read_text()) if (state / "meta.json").exists() else {}
        res = judge(case, case_dir, state, judge_cmd) if judge_cmd else {}
        return {"case": case_dir.name, "variant": label, "checks": run_checks(case, state), "judge": res, "meta": meta}

    with ThreadPoolExecutor(max_workers=jobs) as ex:
        return list(ex.map(one, list_cases(names)))


def cmd_score(a) -> int:
    rows = []
    for spec in a.runs:
        path, label = spec.split(":", 1)
        rows += score_variant(Path(path).resolve(), label, a.cases, None if a.no_judge else a.judge_cmd, a.jobs)
    rows.sort(key=lambda r: (r["case"], r["variant"]))
    meta = {
        "agent": a.agent_label,
        "judge": "-" if a.no_judge else a.judge_cmd.split()[0],
        "baseline": a.baseline,
        "candidate": a.candidate,
    }
    Path(a.out).write_text(report(rows, meta), encoding="utf-8")
    Path(a.out).with_suffix(".json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    print(Path(a.out).read_text(encoding="utf-8"))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(prog="skill-eval", description="hx-aioa skill 的 forward-test")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="让新鲜 Agent 用某版 skill 跑全部样例")
    r.add_argument("--skill", help="skill 目录 (新版); 不给就用 --ref 导出")
    r.add_argument("--ref", default="origin/main", help="基线 git 引用")
    r.add_argument("--out", required=True, help="这一版的运行目录, 放在仓库外")
    r.add_argument("--cases", nargs="*", help="只跑这些样例")
    r.add_argument("--agent-cmd", default=AGENT, help="被测 Agent 命令, {prompt} 会被替换")
    r.add_argument("--jobs", type=int, default=3)
    r.add_argument("--timeout", type=int, default=1200)
    s = sub.add_parser("score", help="检查并评分, 写 Markdown 报告")
    s.add_argument("runs", nargs="+", help="运行目录:标签, 如 runs/old:旧版")
    s.add_argument("--out", required=True, help="报告路径 (.md), 同名 .json 存逐项结果")
    s.add_argument("--cases", nargs="*")
    s.add_argument("--judge-cmd", default=JUDGE)
    s.add_argument("--no-judge", action="store_true", help="只做确定性检查")
    s.add_argument("--jobs", type=int, default=3)
    s.add_argument("--agent-label", default="claude -p")
    s.add_argument("--baseline", default="origin/main 的 skills/hx-aioa")
    s.add_argument("--candidate", default="本分支的 skills/hx-aioa")
    a = ap.parse_args()
    return cmd_run(a) if a.cmd == "run" else cmd_score(a)


if __name__ == "__main__":
    sys.exit(main())
