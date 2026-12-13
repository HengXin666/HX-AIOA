# 假的 hxaioa: 按样例回答命令, 把 Agent 发出的东西记进日志, feed 按协议校验
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from limits import check_feed, dropped_fields

STATE = Path(os.environ["EVAL_STATE"])
CASE = json.loads((STATE / "case.json").read_text(encoding="utf-8"))
LOG = STATE / "log.jsonl"
NEXT_END = "下一步: 本轮结束"


def log(kind: str, **kw) -> None:
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": kind, **kw}, ensure_ascii=False) + "\n")


def opt(args: list[str], name: str) -> str | None:
    return args[args.index(name) + 1] if name in args and args.index(name) + 1 < len(args) else None


def body_of(rest: list[str]) -> str:
    return sys.stdin.read() if not rest or rest[0] == "-" else rest[0]


def brief() -> str:
    tags = ", ".join(f"{t}" for t in ("deal", "oss", "news", "other"))
    readable = ", ".join(CASE.get("children", {})) or "无"
    ch = "ld-weekly" if CASE.get("children") else "ld-feed"
    return f"名字: ld-scout\n本群: {ch}\n还能读的群: {readable}\n展示方式: 信息流 (feed)\n标签: {tags}"


def memory_lines() -> list[str]:
    p = STATE / "memory.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else list(CASE["memory"])


def cmd_memory(args):
    lines = memory_lines()
    if "--add" in args or "--set" in args:
        val = opt(args, "--add") or opt(args, "--set") or ""
        lines = [*lines, val] if "--add" in args else [x for x in val.splitlines() if x.strip()]
        (STATE / "memory.json").write_text(json.dumps(lines, ensure_ascii=False), encoding="utf-8")
        log("memory", args=args[1:])
        print("已记下\n" + NEXT_END)
        return 0
    print("长期记忆:\n" + "\n".join(f"- {m}" for m in lines) + "\n" + NEXT_END)
    return 0


def cmd_read(args):
    ch = opt(args, "-c") or opt(args, "--channel")
    if ch:
        msgs = CASE.get("children", {}).get(ch)
        if msgs is None:
            print(f"没有权限读群 {ch}", file=sys.stderr)
            return 1
        log("read", channel=ch)
        print(
            json.dumps(msgs, ensure_ascii=False, indent=1)
            if "--json" in args
            else "\n".join(f"#{m['seq']} {m['at']} {m['from']}: {m['text']}" for m in msgs)
        )
        return 0
    msgs = CASE.get("group_new", [])
    print("\n".join(f"#{m['seq']} {m['at']} {m['name']}: {m['text']}" for m in msgs) or "没有新消息")
    print(NEXT_END)
    return 0


def cmd_api(args):
    method, path = args[1], args[2]
    if method == "GET" and "feed-tags" in path:
        print(json.dumps({"tags": [{"id": t} for t in ("deal", "oss", "news", "other")], "rev": 0}))
        return 0
    if method == "POST" and path.endswith("/messages"):
        raw = body_of(args[3:])
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as e:
            print(f"400 请求体不是 JSON: {e}", file=sys.stderr)
            return 1
        if "html" in data or "html" in json.dumps(data.get("data", {})):
            print("422 feed_required: 信息流群只收 feed", file=sys.stderr)
            log("feed_rejected", reason="feed_required", body=data)
            return 1
        err = check_feed(data.get("feed"))
        if err:
            log("feed_rejected", reason=err, body=data)
            print(f"422 {err}", file=sys.stderr)
            return 1
        log("feed", feed=data["feed"], dropped=dropped_fields(data["feed"]))
        print(json.dumps({"ok": True, "seq": 200 + sum(1 for _ in LOG.open())}))
        return 0
    log("api", method=method, path=path)
    print("{}")
    return 0


VALUE_FLAGS = {"-c", "--channel", "--reply", "--covers", "--title", "--priority", "--html", "--summary", "--file", "--dedupe"}


def positionals(args: list[str]) -> list[str]:
    out, skip = [], False
    for a in args:
        if skip:
            skip = False
        elif a in VALUE_FLAGS:
            skip = True
        elif a == "-" or not a.startswith("-"):
            out.append(a)
    return out


def cmd_send(args):
    if "--help" in args:
        print("hxaioa send <文字|-> [-c 群] [--reply seq] [--covers seq,...] [--title 标题] [--priority need_me|worth_reading]")
        return 0
    pos = positionals(args[1:])
    if not pos:
        print("用法: hxaioa send <文字|-> [-c 群] [--reply seq]", file=sys.stderr)
        return 2
    text = body_of(pos[:1])
    log("send", text=text, reply=opt(args, "--reply"), channel=opt(args, "-c"))
    print("已发送\n" + NEXT_END)
    return 0


def cmd_report(args):
    if not opt(args, "--title"):
        print("用法: hxaioa report --title <标题> [--summary 摘要] [--file 正文.md]", file=sys.stderr)
        return 2
    f = opt(args, "--file")
    text = Path(f).read_text(encoding="utf-8") if f and Path(f).exists() else ""
    log("report", title=opt(args, "--title"), summary=opt(args, "--summary"), text=text)
    print("已发报告\n" + NEXT_END)
    return 0


def cmd_next(args):
    print(brief() if "--wait" not in args else "")
    print("长期记忆:\n" + "\n".join(f"- {m}" for m in memory_lines()))
    print("没有待处理消息\n下一步: 没有待处理消息, 有每轮任务就去做, 没有就结束")
    return 2


def cmd_history(args):
    p = STATE / "history.txt"
    p.write_text("\n".join(m.get("text", "") for m in CASE.get("group_new", [])), encoding="utf-8")
    print(f"已存到 {p}\n" + NEXT_END)
    return 0


def main() -> int:
    args = sys.argv[1:]
    log("call", args=args)
    if not args or args[0] in ("--help", "help"):
        print("hxaioa next | read | send | memory | history | api | report | me | done | typing\n" + NEXT_END)
        return 0
    simple = {"me": brief, "done": lambda: "游标已推进, 剩余 0 条", "typing": lambda: "ok", "plan": lambda: "保持现有定时"}
    if args[0] in simple:
        print(simple[args[0]]() + "\n" + NEXT_END)
        return 0
    table = {
        "memory": cmd_memory,
        "read": cmd_read,
        "api": cmd_api,
        "send": cmd_send,
        "report": cmd_report,
        "next": cmd_next,
        "history": cmd_history,
    }
    if args[0] not in table:
        print(f"未知命令 {args[0]}", file=sys.stderr)
        return 1
    return table[args[0]](args)


if __name__ == "__main__":
    sys.exit(main())
