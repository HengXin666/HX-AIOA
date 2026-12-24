#!/usr/bin/env python3
"""更新说明 (#787): 只取合入 PR 正文里写给用户看的 "## 更新说明" (写法与门禁见 notes_check.py), 不再用提交标题。

安卓: release_notes.py --since 上个标签或提交 [--max 30] --out changes.json
      上个标签到 HEAD 间碰了安卓的合入 PR (merge 或 squash 的 "(#N)"), 取说明里给两端与 "安卓:" 的条目, 供 release.py 写进 update.json
Web:  release_notes.py --web --out release-notes.json
      全部合入的 PR (#1150 全量, 不截版数), 取全部条目; 按合入日 (UTC+8) 一天一版, 版本号是日期 (2026.12.19), 新到旧;
      每条带功能区 ("- <功能区> | <一句话>", 没写或认不出的归 "其他"), 种类 (按 PR 标题), PR 号与合入时间,
      只给一端的 ("安卓:" / "Web:") 带 side; 部署时随 Web 静态资源发布, 两端读同一份 (协议 parseReleaseFile 按端滤):
      Web 侧栏 更新动态, 更新页 #/updates 与新版弹窗 (client/web/src/core/release-notes.ts), 安卓 我 → 更新 → 更新动态
      没有 gh, 没联网或读不到时退化成空表 (退出码 0, 原因打到 stderr), 不挡部署
自测: release_notes.py --self-test (不读 gh)
没写说明或写 "无" 的 PR 跳过; 读 PR 用 gh (环境变量 GH_TOKEN)。
"""
import argparse
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from notes_check import AREA_OTHER, AREAS, SCOPE, items as note_items, split_area  # noqa: E402

PR_MERGE = re.compile(r"^Merge pull request #(\d+)")
SQUASH = re.compile(r"\(#(\d+)\)\s*$")
REPO = os.environ.get("GITHUB_REPOSITORY", "HengXin666/HX-AIOA")
# 全量 (#1150): 一次取够全部合入的 PR, 不截版数
WEB_SCAN = 5000
SEP = "\x1f"
END = "\x1e"
TZ = timezone(timedelta(hours=8))
KIND = re.compile(r"^(\w+)(?:\([^)]*\))?!?:")
KINDS = {"feat": "feat", "fix": "fix", "perf": "perf"}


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
    try:
        r = subprocess.run(["gh", "api", f"repos/{REPO}/pulls/{n}", "--jq", ".body"], capture_output=True, text=True)
    except OSError:
        return None
    return r.stdout if r.returncode == 0 else None


def area_of(line: str) -> tuple[str, str]:
    """一条 (已去掉端前缀) -> (功能区, 一句话); 没写功能区或不在表里的归 其他 (整句原样)。"""
    area, text = split_area(line)
    if area is None or (AREAS is not None and area not in AREAS) or not text:
        return AREA_OTHER, line.strip()
    return area, text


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


def sides(lines: list[str]) -> list[tuple[str | None, str]]:
    """每条 -> (端, 去掉前缀的一句); 没有端前缀的端为 None (两端都给), 否则 "android" / "web"。"""
    out = []
    for x in lines:
        m = SCOPE.match(x)
        out.append((None, x) if not m else ("android" if m.group(1) == "安卓" else "web", x[m.end():].strip()))
    return out


def changes(since: str, limit: int) -> list[dict]:
    result = []
    for sha, subject, body in git_log(since):
        m = PR_MERGE.match(subject) or SQUASH.search(subject)
        if not m:
            continue
        n = int(m.group(1))
        for line in for_side(note_items(pr_body(n) or "") or [], "安卓"):
            area, title = area_of(line)
            if all(x["title"] != title for x in result):
                result.append({"title": title, "area": area, "sha": sha, "pr": n})
        if len(result) >= limit:
            break
    return result[:limit]


def merged_prs() -> list[dict]:
    """最近合入的 PR (number, title, body, mergedAt); 没有 gh, 没联网或没权限时返回空表并说明原因。"""
    cmd = ["gh", "pr", "list", "-R", REPO, "--state", "merged", "-L", str(WEB_SCAN), "--json", "number,title,body,mergedAt"]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    except (OSError, subprocess.TimeoutExpired) as e:
        print(f"读不到合入的 PR ({e}), 更新说明发空表", file=sys.stderr)
        return []
    if r.returncode != 0:
        print(f"读不到合入的 PR (gh 退出码 {r.returncode}: {r.stderr.strip()[:200]}), 更新说明发空表", file=sys.stderr)
        return []
    try:
        return json.loads(r.stdout)
    except ValueError:
        print("gh 返回的不是 JSON, 更新说明发空表", file=sys.stderr)
        return []


def kind_of(title: str) -> str:
    m = KIND.match(title or "")
    return KINDS.get(m.group(1).lower(), "other") if m else "other"


def merged_at(s: str) -> datetime | None:
    try:
        return datetime.fromisoformat((s or "").replace("Z", "+00:00")).astimezone(TZ)
    except ValueError:
        return None


def web_notes(prs: list[dict]) -> list[dict]:
    """合入的 PR -> 按合入日 (UTC+8) 一天一版, 新到旧; 版内条目按合入时间新到旧, 同端同功能区同一句只留最新的。"""
    rows = []
    for pr in prs:
        at = merged_at(pr.get("mergedAt") or "")
        lines = sides(note_items(pr.get("body") or "") or [])
        if at and lines:
            rows.append((at, pr, lines))
    rows.sort(key=lambda x: (x[0], x[1]["number"]), reverse=True)
    versions: list[dict] = []
    for at, pr, lines in rows:
        day = at.strftime("%Y-%m-%d")
        if not versions or versions[-1]["day"] != day:
            versions.append({"version": f"{at.year}.{at.month}.{at.day}", "day": day, "items": []})
        v = versions[-1]
        for side, line in lines:
            area, text = area_of(line)
            if any(x["area"] == area and x["text"] == text and x.get("side") == side for x in v["items"]):
                continue
            item = {"area": area, "text": text, "kind": kind_of(pr.get("title") or ""), "pr": pr["number"], "merged": at.isoformat(timespec="seconds")}
            v["items"].append(item if side is None else {**item, "side": side})
    return versions


def self_test() -> None:
    body = lambda *xs: "## 更新说明\n" + "\n".join(xs) + "\n\n## 改动说明\n- x"
    prs = [
        {"number": 801, "title": "feat(web): 更新动态 (#787)", "mergedAt": "2026-12-19T03:00:00Z", "body": body("- 账号与设置 | 侧栏底部新增更新动态入口", "- 安卓: 群聊 | 只给安卓的这一条")},
        {"number": 799, "title": "fix(web): 回合卡", "mergedAt": "2026-12-18T17:30:00Z", "body": body("- Web: 群聊 | 回合卡执行记录只看这一回合", "- 旧写法没有功能区的一句话")},
        {"number": 800, "title": "docs: 文档", "mergedAt": "2026-12-19T01:00:00Z", "body": body("无")},
        {"number": 798, "title": "perf: 群信息", "mergedAt": "2026-12-18T15:00:00Z", "body": body("- 火星 | 认不出的区归其他")},
        {"number": 797, "title": "feat: 没写说明", "mergedAt": "2026-12-17T01:00:00Z", "body": "## 改动说明\n- x"},
        {"number": 796, "title": "feat: 没合入时间", "mergedAt": None, "body": body("- 群聊 | 不该出现的一条啊")},
    ]
    v = web_notes(prs)
    assert [x["version"] for x in v] == ["2026.12.19", "2026.12.18"], v
    assert [(x["area"], x["pr"], x.get("side")) for x in v[0]["items"]] == [("账号与设置", 801, None), ("群聊", 801, "android"), ("群聊", 799, "web"), (AREA_OTHER, 799, None)], v[0]
    assert v[0]["items"][2]["merged"] == "2026-12-19T01:30:00+08:00" and v[0]["items"][2]["kind"] == "fix" and v[0]["items"][3]["text"] == "旧写法没有功能区的一句话"
    assert v[0]["items"][1]["text"] == "只给安卓的这一条"
    assert v[1]["items"] == [{"area": AREA_OTHER, "text": "火星 | 认不出的区归其他", "kind": "perf", "pr": 798, "merged": "2026-12-18T23:00:00+08:00"}], v[1]
    assert web_notes([]) == []
    old = [{"number": 900 - i, "title": "feat: x", "mergedAt": f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}T02:00:00Z", "body": body("- 群聊 | 早年的某一条更新")} for i in range(60)]
    assert len(web_notes(old)) == 60, "全量: 不截版数"
    assert area_of("群聊 | 一句话") == ("群聊", "一句话") and area_of("一句话") == (AREA_OTHER, "一句话")
    assert for_side(["安卓: 群聊 | a", "Web: 外观 | b", "c"], "安卓") == ["群聊 | a", "c"]
    print("release_notes 自测通过")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="")
    ap.add_argument("--max", type=int, default=30)
    ap.add_argument("--web", action="store_true")
    ap.add_argument("--out")
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()
    if args.self_test:
        self_test()
        return
    if not args.out:
        ap.error("要 --out")
    if args.web:
        versions = web_notes(merged_prs())
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump({"versions": versions}, f, ensure_ascii=False, indent=2)
        print(f"更新说明: {len(versions)} 版, {sum(len(v['items']) for v in versions)} 条")
        return
    items = changes(args.since, args.max)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
    for x in items:
        print(f"- {x['title']}")


if __name__ == "__main__":
    main()
