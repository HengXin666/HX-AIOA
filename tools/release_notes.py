#!/usr/bin/env python3
"""更新说明 (#787): 只取合入 PR 正文里写给用户看的 "## 更新说明" (写法与门禁见 notes_check.py), 不再用提交标题。

安卓: release_notes.py --since 上个标签或提交 [--max 30] --out changes.json
      上个标签到 HEAD 间碰了安卓的合入 PR (merge 或 squash 的 "(#N)"), 取说明里给两端与 "安卓:" 的条目, 供 release.py 写进 update.json
Web:  release_notes.py --web --out release-notes.json
      最近合入的 PR, 取给两端与 "Web:" 的条目, 按 PR 号新到旧, 部署时随 Web 静态资源发布
没写说明或写 "无" 的 PR 跳过; 读 PR 用 gh (环境变量 GH_TOKEN)。
"""
import argparse
import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from notes_check import SCOPE, items as note_items  # noqa: E402

PR_MERGE = re.compile(r"^Merge pull request #(\d+)")
SQUASH = re.compile(r"\(#(\d+)\)\s*$")
REPO = os.environ.get("GITHUB_REPOSITORY", "HengXin666/HX-AIOA")
WEB_MAX = 40
WEB_SCAN = 80
SEP = "\x1f"
END = "\x1e"


def git_log(since: str) -> list[tuple[str, str, str]]:
    rng = f"{since}..HEAD" if since else "HEAD"
    fmt = f"%h{SEP}%s{SEP}%b{END}"
    out = subprocess.run(
        ["git", "log", "--first-parent", f"--pretty=format:{fmt}", rng, "--", "client/android", "protocol", "tools/release.py"],
        check=True, capture_output=True, text=True,
    ).stdout
    rows = []
    for raw in out.split(END):
        raw = raw.strip("\n")
        if not raw:
            continue
        sha, subject, body = (raw.split(SEP) + ["", ""])[:3]
        rows.append((sha, subject.strip(), body.strip()))
    return rows


def pr_body(n: int) -> str | None:
    r = subprocess.run(["gh", "api", f"repos/{REPO}/pulls/{n}", "--jq", ".body"], capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None


def for_side(lines: list[str], side: str) -> list[str]:
    """给这一端的条目: 没有端前缀的两端都给, "安卓:" / "Web:" 只给对应端 (去掉前缀)。"""
    out = []
    for x in lines:
        m = SCOPE.match(x)
        if not m:
            out.append(x)
        elif m.group(1).lower() == side:
            out.append(x[m.end():].strip())
    return out


def changes(since: str, limit: int) -> list[dict]:
    result = []
    for sha, subject, body in git_log(since):
        m = PR_MERGE.match(subject) or SQUASH.search(subject)
        if not m:
            continue
        n = int(m.group(1))
        for line in for_side(note_items(pr_body(n) or "") or [], "安卓"):
            if all(x["title"] != line for x in result):
                result.append({"title": line, "sha": sha, "pr": n})
        if len(result) >= limit:
            break
    return result[:limit]


def web_notes() -> list[dict]:
    r = subprocess.run(["gh", "pr", "list", "-R", REPO, "--state", "merged", "-L", str(WEB_SCAN), "--json", "number,body,mergedAt"], check=True, capture_output=True, text=True)
    out = []
    for pr in sorted(json.loads(r.stdout), key=lambda x: -x["number"]):
        lines = for_side(note_items(pr.get("body") or "") or [], "web")
        if lines:
            out.append({"id": pr["number"], "date": (pr.get("mergedAt") or "")[:10], "lines": lines})
    return out[:WEB_MAX]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="")
    ap.add_argument("--max", type=int, default=30)
    ap.add_argument("--web", action="store_true")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    if args.web:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump({"items": web_notes()}, f, ensure_ascii=False, indent=2)
        return
    items = changes(args.since, args.max)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
    for x in items:
        print(f"- {x['title']}")


if __name__ == "__main__":
    main()
