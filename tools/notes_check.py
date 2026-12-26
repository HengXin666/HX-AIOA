#!/usr/bin/env python3
"""PR 更新说明门禁 (#787): PR 正文要有 "## 更新说明", 写给用户看的 1 到 3 条, 不写技术细节; 没有可感知变化写 "无"。

用法: notes_check.py            从环境变量 PR_BODY 读正文, 不合格退出码 1 并打印怎么改
      notes_check.py --self-test 跑自测
写法: 每条 "- [安卓: | Web: ][<功能区> | ]<一句话>"; 一句话 6 到 60 字 (端前缀与功能区不算);
      功能区只取 protocol/src/v1/release-areas.json (更新页块内按它分组), 不写功能区归 "其他"; 行首 "安卓:" / "Web:" 只发对应端, 不写给两端都发。
"""
import json
import os
import re
import sys

HEAD = re.compile(r"^##\s*更新说明\s*$")
NEXT = re.compile(r"^##\s")
COMMENT = re.compile(r"<!--.*?-->", re.S)
# cubic 等评审机器人把自动摘要追加在正文末尾, 会落进最后一段 (#1697); 从它的起始标记截掉
BOT_TAIL = "<!-- This is an auto-generated description by cubic. -->"
SCOPE = re.compile(r"^(安卓|Web)[:：]\s*", re.I)
NONE = {"无", "- 无"}
MIN_LEN = 6
MAX_LEN = 60
MAX_ITEMS = 3
AREA_SEP = "|"
AREAS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "protocol", "src", "v1", "release-areas.json")


def load_areas() -> tuple[list[str] | None, str]:
    """功能区表与 "其他"; base 分支还没有这张表时返回 None (不核功能区名)。"""
    try:
        with open(AREAS_FILE, encoding="utf-8") as f:
            j = json.load(f)
        return list(j["areas"]), j.get("other", "其他")
    except (OSError, ValueError, KeyError):
        return None, "其他"


AREAS, AREA_OTHER = load_areas()
# 技术痕迹: 反引号, issue / PR 号, 文件路径与扩展名, 提交类型前缀, 内部用语
JARGON = [
    (re.compile(r"`"), "反引号"),
    (re.compile(r"#\d"), "issue / PR 编号"),
    (re.compile(r"\b[\w.-]+/[\w./-]+"), "文件路径"),
    (re.compile(r"\.(ts|tsx|kt|py|md|json|mjs|yml)\b", re.I), "文件名"),
    (re.compile(r"^(feat|fix|chore|refactor|docs|perf|test|build|ci|style)(\(|:)", re.I), "提交类型前缀"),
    (re.compile(r"\b(API|PR|CI|commit|token|refactor|webhook|worker|DO|D1|KV|SDK|CLI|JSON|hook|endpoint|bug fix|props?|state)\b", re.I), "英文技术词"),
    (re.compile(r"切点|切面|门禁|重构|协议|回调|字段|函数|接口|单测|类型检查|服务端|客户端缓存|轮询"), "内部用语"),
]


def section(body: str) -> list[str] | None:
    """更新说明段的非空行; 没有这段返回 None。"""
    lines = COMMENT.sub("", (body or "").split(BOT_TAIL)[0]).splitlines()
    for i, line in enumerate(lines):
        if HEAD.match(line.strip()):
            out = []
            for x in lines[i + 1:]:
                if NEXT.match(x.strip()):
                    break
                if x.strip():
                    out.append(x.strip())
            return out
    return None


def items(body: str) -> list[str] | None:
    """合格时的条目 (带端前缀原样); "无" 返回空表; 没有这段返回 None。不校验。"""
    s = section(body)
    if s is None:
        return None
    if not s or (len(s) == 1 and s[0] in NONE):
        return []
    return [x[2:].strip() for x in s if x.startswith("- ")]


def split_area(item: str, areas: list[str] | None = AREAS) -> tuple[str | None, str]:
    """一条 (已去掉端前缀) -> (功能区, 一句话); 没写 "功能区 | " 时功能区是 None。门禁只认表里的区; 读历史时认不出的由调用方归 其他。"""
    if AREA_SEP not in item:
        return None, item.strip()
    area, text = item.split(AREA_SEP, 1)
    return area.strip(), text.strip()


def check(body: str) -> list[str]:
    """问题清单, 空表 = 合格。"""
    s = section(body)
    if s is None:
        return ['PR 正文缺 "## 更新说明" 段: 写 1 到 3 条用户能感知的变化 ("- " 开头), 没有就写 "无"']
    if not s:
        return ['"## 更新说明" 是空的: 写用户能感知的变化, 没有就写 "无"']
    if len(s) == 1 and s[0] in NONE:
        return []
    bad = []
    rows = [x for x in s if x.startswith("- ")]
    if len(rows) != len(s):
        bad.append('每条都用 "- " 开头, 段里不要放别的文字')
    if not rows or len(rows) > MAX_ITEMS:
        bad.append(f"写 1 到 {MAX_ITEMS} 条, 挑用户最能感觉到的")
    for r in rows:
        area, text = split_area(SCOPE.sub("", r[2:].strip()))
        if area is not None:
            if AREAS is not None and area not in AREAS:
                bad.append(f'功能区 "{area}" 不在表里, 只能取: {" / ".join(AREAS)}')
            if AREA_SEP in text:
                bad.append(f'"{text}" 只写一个竖线: "- <功能区> | <一句话>", 不带图或别的列')
                continue
        if not MIN_LEN <= len(text) <= MAX_LEN:
            bad.append(f'"{text}" 要 {MIN_LEN} 到 {MAX_LEN} 字')
        for pat, why in JARGON:
            if pat.search(text):
                bad.append(f'"{text}" 含{why}: 写用户看得到的变化, 不写实现')
                break
    return bad


def self_test() -> None:
    ok = "## 更新说明\n- 云 Agent 做很久的活, 写完的回复也会进群\n- 安卓: 更新后弹窗更醒目\n\n## 测试方式\n- x"
    assert check(ok) == [], check(ok)
    assert check("## 更新说明\n无\n") == []
    assert check("## 更新说明\n无\n\n" + BOT_TAIL + "\n---\n## Summary by cubic\nMoves x.\n") == []
    assert check("## 改动说明\n- x") and "缺" in check("## 改动说明\n- x")[0]
    assert check("## 更新说明\n<!-- 写这里 -->\n")
    assert check("## 更新说明\n- fix(ctx): 修好 `bridge-watch.ts` 的门限")
    assert check("## 更新说明\n- 补充判定做成切点 agent 可插拔")
    assert check("## 更新说明\n- 修复 #776 里提到的问题和情况")
    assert check("## 更新说明\n- 改了 server/src/ctx 的逻辑哈")
    assert check("## 更新说明\n- 一\n- 二二二二二二\n- 三三三三三三\n- 四四四四四四")
    assert items(ok) == ["云 Agent 做很久的活, 写完的回复也会进群", "安卓: 更新后弹窗更醒目"]
    assert items("## 更新说明\n无") == [] and items("x") is None
    # 功能区前缀 (更新页块内按它分组): 不计入字数, 竖线不算技术字眼, 区名要在表里, 只许一个竖线
    area = "## 更新说明\n- 群聊 | 回合卡的执行记录只列这一回合\n- Web: 账号与设置 | 侧栏底部新增更新动态入口\n- 安卓: 云 Agent | 回复不再重复出现"
    assert check(area) == [], check(area)
    assert check("## 更新说明\n- 外观 | 六个字六个字") == []
    assert check("## 更新说明\n- 外观 | 太短")
    assert check("## 更新说明\n- 群聊 | " + "长" * 60) == []
    assert check("## 更新说明\n- 群聊 | " + "长" * 61)
    if AREAS is not None:
        assert any("不在表里" in x for x in check("## 更新说明\n- 火星 | 回合卡的执行记录只列这一回合"))
        assert "群聊" in AREAS and AREA_OTHER in AREAS
    assert any("一个竖线" in x for x in check("## 更新说明\n- 群聊 | 执行记录显示缩略图了 | https://x.example/a.png"))
    assert check("## 更新说明\n- 群聊 | 改了 server/src/ctx 的逻辑哈")
    assert check("## 更新说明\n- 群聊 | 修复 #776 里提到的问题")
    assert check("## 更新说明\n- 群聊 |   ")
    assert split_area("群聊 | 一句话") == ("群聊", "一句话") and split_area("一句话") == (None, "一句话")
    assert items(area)[1] == "Web: 账号与设置 | 侧栏底部新增更新动态入口"
    print("notes_check 自测通过")


def main() -> None:
    if "--self-test" in sys.argv:
        self_test()
        return
    bad = check(os.environ.get("PR_BODY", ""))
    if bad:
        print("更新说明不合格 (#787):")
        for b in bad:
            print(f"- {b}")
        print('例: "- 群聊 | 引用一条 @ 了 Agent 的消息, 它也能收到你的补充"')
        sys.exit(1)
    print("更新说明合格")


if __name__ == "__main__":
    main()
