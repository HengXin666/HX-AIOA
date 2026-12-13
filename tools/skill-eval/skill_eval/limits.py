# 从 protocol 源码读 feed 的上限并按服务端同样的规则校验, 不在这里另抄一份数字
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
FEED_TS = REPO / "protocol/src/v1/feed.ts"
TAGS_TS = REPO / "protocol/src/v1/feed-tags.ts"
URL_RE = re.compile(r"^https?://", re.IGNORECASE)
FIELDS = {"title", "id", "url", "site", "kind", "status", "summary", "todo", "until", "heat", "likes", "replies", "at", "links"}


def _consts(src: str) -> dict[str, int]:
    return {k: int(v) for k, v in re.findall(r"(?:export )?const (MAX_FEED_\w+) = (\d+);", src)}


def load_limits() -> dict:
    src = FEED_TS.read_text(encoding="utf-8")
    statuses = re.search(r"FEED_STATUSES = \[([^\]]+)\]", src)
    tags = re.findall(r'\{ id: "([a-z][a-z0-9-]*)"', TAGS_TS.read_text(encoding="utf-8"))
    return {**_consts(src), "statuses": re.findall(r'"(\w+)"', statuses.group(1)), "tags": tags}


def _time_ok(v) -> bool:
    """近似服务端的 Date.parse: 正数时间戳, 或带年月日的时间字符串"""
    if isinstance(v, (int, float)):
        return v > 0
    return isinstance(v, str) and len(v) <= 80 and re.search(r"\d{4}-\d{1,2}-\d{1,2}", v) is not None


def _str_ok(v, n: int) -> bool:
    return v is None or (isinstance(v, str) and len(v) <= n)


def check_item(it, i: int, lim: dict, tags: list[str]) -> str | None:
    at = f"feed.items[{i}]"
    if not isinstance(it, dict):
        return f"{at} 需要是对象"
    t = it.get("title")
    if not isinstance(t, str) or not t.strip() or len(t) > lim["MAX_FEED_TITLE"]:
        return f"{at}.title 必填 (不超过 {lim['MAX_FEED_TITLE']} 字)"
    if "url" in it and not (isinstance(it["url"], str) and URL_RE.match(it["url"]) and len(it["url"]) <= lim["MAX_FEED_URL"]):
        return f"{at}.url 需要 http(s) 链接"
    if "kind" in it and it["kind"] not in tags:
        return f"{at}.kind {it['kind']!r} 不在本群标签表 {tags}"
    if "status" in it and it["status"] not in lim["statuses"]:
        return f"{at}.status 只能是 {lim['statuses']}"
    if not _str_ok(it.get("summary"), lim["MAX_FEED_SUMMARY"]) or not _str_ok(it.get("todo"), lim["MAX_FEED_TODO"]):
        return f"{at} summary / todo 过长"
    for k in ("id", "site", "until"):
        if not _str_ok(it.get(k), lim["MAX_FEED_SHORT"]):
            return f"{at}.{k} 过长"
    for k in ("heat", "likes", "replies"):
        if k in it and not (isinstance(it[k], (int, float)) and (k == "heat" or it[k] >= 0)):
            return f"{at}.{k} 需要数字"
    if "at" in it and not _time_ok(it["at"]):
        return f"{at}.at 需要毫秒时间戳或 ISO 时间"
    links = it.get("links")
    if links is not None:
        if not isinstance(links, list) or len(links) > lim["MAX_FEED_LINKS"]:
            return f"{at}.links 最多 {lim['MAX_FEED_LINKS']} 个"
        for ln in links:
            ok = isinstance(ln, dict) and isinstance(ln.get("label"), str) and ln["label"] and len(ln["label"]) <= lim["MAX_FEED_SHORT"]
            if not ok or not (isinstance(ln.get("url"), str) and URL_RE.match(ln["url"])):
                return f"{at}.links 每项需要 label 与 http(s) url"
    return None


def check_feed(feed, lim: dict | None = None, tags: list[str] | None = None) -> str | None:
    lim = lim or load_limits()
    tags = tags or lim["tags"]
    if not isinstance(feed, dict) or not isinstance(feed.get("items"), list):
        return "feed 需要 items 数组"
    if not 1 <= len(feed["items"]) <= lim["MAX_FEED_ITEMS"]:
        return f"feed.items 需要 1 到 {lim['MAX_FEED_ITEMS']} 条"
    for i, it in enumerate(feed["items"]):
        err = check_item(it, i, lim, tags)
        if err:
            return err
    return None


def dropped_fields(feed) -> list[str]:
    """服务端解析时静默丢掉的字段, 写了等于没写"""
    out = []
    for i, it in enumerate(feed.get("items", []) if isinstance(feed, dict) else []):
        if isinstance(it, dict):
            out += [f"items[{i}].{k}" for k in sorted(set(it) - FIELDS)]
    return out
