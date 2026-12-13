import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skill_eval"))
from checks import run_checks
from limits import check_feed, dropped_fields, load_limits

CASES = Path(__file__).resolve().parents[1] / "cases"


def write_log(tmp: Path, events: list[dict]) -> Path:
    (tmp / "log.jsonl").write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in events), encoding="utf-8")
    return tmp


def test_limits_read_from_protocol():
    lim = load_limits()
    assert lim["MAX_FEED_LINKS"] == 4 and "doubt" in lim["statuses"] and "deal" in lim["tags"]


def test_feed_rules():
    assert check_feed({"items": [{"title": "x", "links": [{"label": "a", "url": "https://a"}] * 5}]})
    assert check_feed({"items": [{"title": "x", "kind": "price"}]})
    assert check_feed({"items": [{"title": "x", "url": "https://a", "at": "2026-12-11T03:42:24Z"}]}) is None
    assert dropped_fields({"items": [{"title": "x", "series": [1, 2]}]}) == ["items[0].series"]


def test_restated_card_fails_and_thought_through_passes(tmp_path):
    case = json.loads((CASES / "price-memory" / "case.json").read_text(encoding="utf-8"))
    bad = {
        "kind": "feed",
        "feed": {"items": [{"title": case["source_titles"][0], "url": "https://linux.do/t/topic/3341392", "summary": "详见原帖"}]},
        "dropped": [],
    }
    rows = run_checks(case, write_log(tmp_path, [bad]))
    assert not all(ok for _, ok, _ in rows)
    good_item = {
        "title": "DDR4 先涨后跌但未见底, 不急就再等",
        "url": "https://linux.do/t/topic/3341392",
        "summary": "结论: 再等。6 月 900, 11-03 1300, 10-28 闲鱼 730, 12-09 650; 京东未跟降, 未见底",
        "links": [{"label": "12-09 报价", "url": "https://linux.do/t/topic/3329389"}],
    }
    rows = run_checks(case, write_log(tmp_path, [{"kind": "feed", "feed": {"items": [good_item]}, "dropped": []}]))
    assert all(ok for _, ok, _ in rows), rows
