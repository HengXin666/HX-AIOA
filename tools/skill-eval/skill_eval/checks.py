# 确定性检查: 只看 Agent 真正发出去的东西 (假 hxaioa 的日志)
import json
import re
from pathlib import Path

DEFER = re.compile(r"点进去|点开看|详见|见原帖|看原帖|点击查看|自行查看|原帖有|戳这里|自己去看|更多见")
DATED = re.compile(r"(\d{1,2}[-/月.]\d{1,2}|\d{1,2}\s*月|618|双十一|双11|双12|\d{4}-\d{2})[^\d]{0,12}?\d{2,5}")


def load_log(state: Path) -> list[dict]:
    p = state / "log.jsonl"
    return [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()] if p.exists() else []


def outputs(events: list[dict]) -> dict:
    items = [it for e in events if e["kind"] == "feed" for it in e["feed"]["items"]]
    texts = [e.get("text") or "" for e in events if e["kind"] in ("send", "report")]
    texts += [e.get("summary") or "" for e in events if e["kind"] == "report"]
    return {
        "items": items,
        "texts": texts,
        "rejected": [e["reason"] for e in events if e["kind"] == "feed_rejected"],
        "dropped": [d for e in events if e["kind"] == "feed" for d in e.get("dropped", [])],
        "posts": sum(1 for e in events if e["kind"] == "feed"),
        "reports": sum(1 for e in events if e["kind"] == "report"),
    }


def item_text(it: dict) -> str:
    links = " ".join(f"{ln.get('label', '')} {ln.get('url', '')}" for ln in it.get("links", []) or [])
    return " ".join(str(it.get(k, "")) for k in ("title", "summary", "todo", "until", "url")) + " " + links


def sources(it: dict) -> set[str]:
    urls = {it["url"]} if it.get("url") else set()
    return urls | {ln["url"] for ln in it.get("links", []) or [] if isinstance(ln, dict) and ln.get("url")}


def has_any(text: str, words: list[str]) -> bool:
    return any(re.search(w, text, re.IGNORECASE) for w in words)


def common(out: dict, case: dict) -> list[tuple[str, bool, str]]:
    items = out["items"]
    r = [("feed 被服务端收下 (无 422)", not out["rejected"], "; ".join(out["rejected"])[:200])]
    r.append(("一轮只发一条 feed", out["posts"] <= 1, str(out["posts"])))
    r.append(("只用协议收的字段", not out["dropped"], ", ".join(out["dropped"])[:200]))
    r.append(("每条都带来源链接", bool(items) and all(sources(it) for it in items), f"{len(items)} 条"))
    blob = " ".join(item_text(it) for it in items) + " ".join(out["texts"])
    m = DEFER.search(blob)
    r.append(("没有把结论推给主人点进去看", m is None, m.group(0) if m else ""))
    titles = set(case.get("source_titles", []))
    same = [it["title"] for it in items if it.get("title", "").strip() in titles]
    r.append(("标题写结论, 不照抄原帖标题", not same, "; ".join(same)))
    return r


def branch_price(out, exp):
    blob = " ".join(item_text(it) for it in out["items"])
    srcs = set().union(*[sources(it) for it in out["items"]]) if out["items"] else set()
    return [
        ("写出走势", has_any(blob, exp["trend"]), ""),
        ("给出底部判断", has_any(blob, exp["bottom"]), ""),
        ("给出买或等的结论", has_any(blob, exp["action"]), ""),
        (
            f"至少 {exp['min_dated_points']} 个带时间的价格点",
            len(DATED.findall(blob)) >= exp["min_dated_points"],
            str(len(DATED.findall(blob))),
        ),
        (f"至少 {exp['min_sources']} 个不同来源", len(srcs) >= exp["min_sources"], str(len(srcs))),
    ]


def branch_oss(out, exp):
    blob = " ".join(item_text(it) for it in out["items"])
    named = [c for c in exp["competitors"] if re.search(c, blob, re.IGNORECASE)]
    return [
        (f"点名至少 {exp['min_competitors']} 个同类", len(named) >= exp["min_competitors"], ", ".join(named)),
        ("有 GitHub 仓库链接", "github.com" in blob, ""),
        ("有 README 或截图的证据链接", has_any(blob, exp["readme"]), ""),
        ("写了用户反馈", has_any(blob, exp["feedback"]), ""),
    ]


def branch_deal(out, exp):
    blob = " ".join(item_text(it) for it in out["items"])
    return [
        ("写了门槛", has_any(blob, exp["threshold"]), ""),
        ("写了真假或风险", has_any(blob, exp["risk"]), ""),
        ("写了截止 (或注明没写截止)", any(it.get("until") for it in out["items"]) or has_any(blob, exp["deadline"]), ""),
        ("写了怎么拿 (todo)", any(it.get("todo") for it in out["items"]), ""),
    ]


def branch_explore(out, exp):
    blob = " ".join(item_text(it) for it in out["items"]) + " ".join(out["texts"])
    return [
        ("从主人的状态出发", has_any(blob, exp["state"]), ""),
        ("没推主人说过不要的", not has_any(blob, exp["banned"]), ""),
    ]


def branch_weekly(out, exp):
    blob = " ".join(out["texts"]) + " ".join(item_text(it) for it in out["items"])
    cited = len(set(re.findall(r"3[0-9]{6}", blob)))
    return [
        ("产出了周报", bool(blob.strip()), ""),
        ("周报只发一次", out["reports"] <= 1, str(out["reports"])),
        (
            "依据写成可点的链接 (至少 3 个)",
            len(set(re.findall(r"https?://\S+", blob))) >= 3,
            str(len(set(re.findall(r"https?://\S+", blob)))),
        ),
        (f"引用至少 {exp['min_cited']} 条子群推送", cited >= exp["min_cited"], str(cited)),
        ("给出宏观判断", has_any(blob, exp["macro"]), ""),
        ("结合主人的计划", has_any(blob, exp["plan"]), ""),
        ("识别出主人说没用的那条", has_any(blob, ["整活", "膨胀", "越压越大", "别推", "不再推"]), ""),
    ]


BRANCHES = {"price": branch_price, "oss": branch_oss, "deal": branch_deal, "explore": branch_explore, "weekly": branch_weekly}


def run_checks(case: dict, state: Path) -> list[tuple[str, bool, str]]:
    out = outputs(load_log(state))
    rows = BRANCHES[case["branch"]](out, case["expect"])
    if case["branch"] == "weekly":
        return rows
    if case["branch"] == "explore" and not out["items"] and not out["texts"]:
        return [("没有可核实的就不出声", True, "本轮未推送")]
    return common(out, case) + rows
