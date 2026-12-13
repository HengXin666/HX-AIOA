#!/usr/bin/env python3
# 生成 HX-AIOA 信息流 / 工作台效果图 (#663). HX-UI ink 暗色.
from xml.sax.saxutils import escape

BG, SIDE, CARD, WELL, LINE = "#000000", "#0D0D0D", "#212121", "#2A2A2A", "#373737"
T1, T2, T3 = "#ECECEC", "#A0A0A0", "#6B6B6B"
BLUE, GREEN, AMBER, RED, PURPLE, TEAL = "#4C8DFF", "#3FB950", "#D29922", "#F85149", "#A371F7", "#2DB4A8"
FONT = "'Noto Sans SC','PingFang SC','Microsoft YaHei',sans-serif"
MONO = "'JetBrains Mono','SF Mono',Consolas,'Noto Sans SC',monospace"


class S:
    def __init__(s, w, h):
        s.w, s.h, s.o = w, h, []

    def add(s, x):
        s.o.append(x)

    def rect(s, x, y, w, h, fill, r=12, stroke=None, op=1, sw=1):
        st = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ""
        s.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" fill-opacity="{op}"{st}/>')

    def text(s, x, y, t, size=13, fill=T1, w=400, anchor="start", mono=False):
        f = MONO if mono and all(ord(c) < 128 for c in t) else FONT
        s.add(f'<text x="{x}" y="{y}" font-family="{f}" font-size="{size}" font-weight="{w}" fill="{fill}" text-anchor="{anchor}">{escape(t)}</text>')

    def line(s, x1, y1, x2, y2, c=LINE, sw=1):
        s.add(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="{sw}"/>')

    def dot(s, x, y, r, c):
        s.add(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{c}"/>')

    def pill(s, x, y, t, c, size=11, solid=False):
        w = len(t) * size * 0.95 + 14 if any(ord(ch) > 127 for ch in t) else len(t) * size * 0.62 + 14
        s.rect(x, y, w, size + 9, c, r=(size + 9) / 2, op=1 if solid else 0.16)
        s.text(x + w / 2, y + size + 2, t, size, "#000" if solid else c, 500, "middle")
        return w

    def svg(s):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{s.w}" height="{s.h}" viewBox="0 0 {s.w} {s.h}">'
                f'<rect width="100%" height="100%" fill="{BG}"/>' + "".join(s.o) + "</svg>")


def note(s, x, y, n, t, w=240):
    """标注: 编号圈 + 说明 (紫色, 不属于界面本身)."""
    s.dot(x, y, 10, PURPLE)
    s.text(x, y + 4, str(n), 11, "#000", 700, "middle")
    s.text(x + 16, y + 4, t, 12, PURPLE, 500)


def feed_card(s, x, y, w, it, compact=False):
    h = it.get("h", 118)
    s.rect(x, y, w, h, CARD, 12)
    cx = x + 16
    # 头行: 标签 + 标题
    pw = s.pill(cx, y + 14, it["tag"], it["tagc"])
    s.text(cx + pw + 8, y + 27, it["title"], 15 if not compact else 14, T1, 600)
    if it.get("new"):
        s.dot(x + w - 18, y + 22, 4, BLUE)
    # 为什么和你有关
    s.text(cx, y + 52, "→ " + it["why"], 13, AMBER if it.get("hot") else T2, 500)
    # 金句 + 楼层 (井)
    s.rect(cx, y + 62, w - 32, 30, WELL, 8)
    s.rect(cx, y + 62, 3, 30, it["tagc"], 1.5)
    s.text(cx + 12, y + 82, "“" + it["quote"] + "”", 12.5, T1)
    s.text(x + w - 26, y + 82, it["floor"], 11, T3, 400, "end")
    # 来源行
    s.text(cx, y + h - 10, it["src"], 11, T3)
    if it.get("acts", True):
        ax = x + w - 16
        for a in ["噪音", "有用", "☆"]:
            ax -= len(a) * 12 + 14
            s.text(ax + (len(a) * 12) / 2 + 2, y + h - 10, a, 11.5, T2, 500, "middle")
    return h


ITEMS = [
    dict(tag="AI", tagc=BLUE, title="Claude Code 子 agent 并行的三个坑", why="你在做多会话并行改同一仓库", hot=True,
         quote="worktree 必须一会话一个, 共享 node_modules 会串", floor="#37 楼 · 214 赞", src="linux.do · 开发调优 · 2 小时前", new=True),
    dict(tag="硬件", tagc=TEAL, title="DDR5 现货本周又涨 8%", why="你在追踪 内存涨价 → 海力士",
         quote="渠道说一季度合约价还要涨, 别等双十二", floor="楼主补充 #12", src="linux.do · 搞七捻三 · 5 小时前", new=True),
    dict(tag="开源", tagc=GREEN, title="CF Workers 免费额度 DO 计费改了", why="HX-AIOA 跑在 DO 免费额度内", hot=True,
         quote="SQLite 写入从按行改成按页, 小写入更贵", floor="#5 楼 · 官方文档链接", src="linux.do · 开发调优 · 昨天"),
]


# ---------------- 电脑端 1: 开发工作台 ----------------
def desktop_workbench():
    s = S(1440, 900)
    # 侧栏
    s.rect(0, 0, 232, 900, SIDE, 0)
    s.text(20, 36, "HX-AIOA", 16, T1, 700)
    s.text(212, 36, "⌘K", 11, T3, 400, "end", True)
    rows = [("工作台", True, "3"), ("收件箱", False, "5"), ("信息流", False, "12"), ("点子待办", False, "2"),
            (None,), ("开发", None, None), ("HX-AIOA", False, ""), ("hxoa", False, ""), ("HX-UI", False, ""),
            (None,), ("Agent", None, None), ("oa_1 · 群聊对齐 P2", False, "●"), ("oa_2 · KitTabs", False, "●"), ("oa_3 · #663", False, "◐"),
            (None,), ("服务器", None, None), ("vps-sg", False, ""), ("home-nas", False, "")]
    y = 64
    for r in rows:
        if r[0] is None:
            y += 10
            continue
        name, sel, badge = r
        if sel is None:
            s.text(20, y + 14, name, 11, T3, 600)
            y += 26
            continue
        if sel:
            s.rect(10, y, 212, 32, CARD, 8)
        s.text(24, y + 21, name, 13, T1 if sel else T2, 500 if sel else 400)
        if badge:
            c = GREEN if badge == "●" else AMBER if badge == "◐" else T3
            s.text(208, y + 21, badge, 11 if badge not in "●◐" else 10, c, 500, "end")
        y += 34
    s.line(232, 0, 232, 900)

    # 顶栏
    s.text(260, 40, "工作台", 20, T1, 700)
    s.text(332, 40, "自上次打开 (今天 09:12) 以来", 12, T3)
    s.rect(1110, 20, 310, 32, CARD, 10)
    s.text(1124, 41, "搜索或输入命令…", 12, T3)
    s.text(1406, 41, "⌘K", 11, T3, 400, "end", True)

    # 左列: 需要我
    X1, W1 = 260, 520
    s.text(X1, 84, "需要我", 13, T1, 700)
    s.pill(X1 + 54, 71, "3", RED)
    needs = [
        (RED, "CI 失败 · PR #660 typecheck", "oa_2 · client/web/src/ui/kit/tabs.tsx:41", "看日志", "重跑"),
        (AMBER, "oa_1 等你审批: 改 protocol/src/v1/chat.ts", "跨模块: 会动 server 与两端解析", "看 diff", "批准"),
        (BLUE, "PR #662 可合并 · 2 个检查全绿", "fix(im): 云 Agent 名称与 @ 体验", "打开", "合并"),
    ]
    y = 100
    for c, t, sub, a1, a2 in needs:
        s.rect(X1, y, W1, 64, CARD, 12)
        s.rect(X1, y + 14, 3, 36, c, 1.5)
        s.text(X1 + 18, y + 27, t, 14, T1, 600)
        s.text(X1 + 18, y + 48, sub, 12, T2, 400, mono="/" in sub)
        s.rect(X1 + W1 - 152, y + 18, 64, 28, WELL, 8)
        s.text(X1 + W1 - 120, y + 37, a1, 12, T1, 500, "middle")
        s.rect(X1 + W1 - 80, y + 18, 64, 28, c, 8)
        s.text(X1 + W1 - 48, y + 37, a2, 12, "#000", 600, "middle")
        y += 74

    # 左列: Agent 实时
    y += 30
    s.text(X1, y, "Agent 正在跑", 13, T1, 700)
    s.text(X1 + W1, y, "3 个会话 · 2 个子 agent", 12, T3, 400, "end")
    y += 14
    s.rect(X1, y, W1, 196, CARD, 12)
    agent_top = y
    agents = [("oa_1", "群聊对齐 P2: Web 接入协议规则", "impl 3/5", 0.6, GREEN, "npm test  ·  42s"),
              ("oa_2", "KitTabs 1px 竖滚动条", "verify", 0.9, GREEN, "等 CI  ·  后台"),
              ("oa_3", "#663 信息流效果图", "plan 2/4", 0.5, AMBER, "写 docs/design/mockups")]
    yy = y + 16
    for n, t, ph, p, c, cmd in agents:
        s.dot(X1 + 24, yy + 12, 5, c)
        s.text(X1 + 38, yy + 16, n, 12, T2, 500, mono=True)
        s.text(X1 + 84, yy + 16, t, 13, T1, 500)
        s.text(X1 + W1 - 16, yy + 16, ph, 11, T3, 400, "end", True)
        s.rect(X1 + 84, yy + 26, W1 - 100, 4, WELL, 2)
        s.rect(X1 + 84, yy + 26, (W1 - 100) * p, 4, c, 2)
        s.text(X1 + 84, yy + 46, cmd, 11, T3, 400, mono=True)
        yy += 60

    # 中列: 信息流一眼
    X2, W2 = 804, 616
    s.text(X2, 84, "信息流 · 一眼", 13, T1, 700)
    s.text(X2 + W2, 84, "推 31 条, 过线 3 条   全部 ›", 12, T3, 400, "end")
    y = 100
    for it in ITEMS:
        y += feed_card(s, X2, y, W2, it) + 10
    # 想法追踪
    y += 22
    s.text(X2, y, "在追踪", 13, T1, 700)
    y += 12
    s.rect(X2, y, W2, 120, CARD, 12)
    tracks = [("内存涨价 → 海力士", "+2 条新证据", "现货 +8% · 合约价预期上调", AMBER),
              ("Cloudflare 免费额度变动", "+1", "DO SQLite 计费改按页", BLUE),
              ("hxoa 同类工具", "无变化", "上次 12-10", T3)]
    yy = y + 14
    for t, d, sub, c in tracks:
        s.text(X2 + 16, yy + 16, t, 13, T1, 500)
        s.text(X2 + W2 - 16, yy + 16, d, 12, c, 600, "end")
        s.text(X2 + 16, yy + 32, sub, 11, T3)
        yy += 36

    # 左列: 点子待办 (从点子群推导)
    y = agent_top + 196 + 36
    s.text(X1, y, "点子待办", 13, T1, 700)
    s.text(X1 + W1, y, "Agent 从你随手记的点子里推导", 12, T3, 400, "end")
    y += 14
    todos = [("给 hxoa 面板加 '谁在改哪个文件' 视图", "来自 12-12 的点子 · 估 2h", BLUE),
             ("把京东内存条价格接进 在追踪", "来自 12-13 · 缺商品链接", AMBER),
             ("HX-UI 2.4 发版说明", "来自 12-11 · 已拖 2 天", T3)]
    s.rect(X1, y, W1, 40 * len(todos) + 20, CARD, 12)
    yy = y + 10
    for t, sub, c in todos:
        s.rect(X1 + 16, yy + 8, 14, 14, "none", 4, T3, 1, 1.2)
        s.text(X1 + 40, yy + 20, t, 13, T1)
        s.text(X1 + W1 - 16, yy + 20, sub, 11, c, 400, "end")
        yy += 40

    # 标注
    note(s, 268, 870, 1, "需要我: 只放要你动手的, 每行带两个动作, 不跳页")
    note(s, 700, 870, 2, "信息流只给过线的, 原因 + 金句 + 楼层")
    note(s, 1080, 870, 3, "在追踪: 只显示变化")
    return s


# ---------------- 电脑端 2: 信息流 + 原帖 + 标准 ----------------
def desktop_feed():
    s = S(1440, 900)
    s.rect(0, 0, 232, 900, SIDE, 0)
    s.text(20, 36, "HX-AIOA", 16, T1, 700)
    y = 64
    for name, sel, b in [("工作台", False, "3"), ("收件箱", False, "5"), ("信息流", True, "12"), ("点子待办", False, "2")]:
        if sel:
            s.rect(10, y, 212, 32, CARD, 8)
        s.text(24, y + 21, name, 13, T1 if sel else T2, 500 if sel else 400)
        s.text(208, y + 21, b, 11, T3, 400, "end")
        y += 34
    y += 12
    s.text(20, y + 14, "来源", 11, T3, 600)
    y += 26
    for n, c in [("linux.do", "8"), ("NodeLoc", "3"), ("GitHub Trending", "1"), ("V2EX", "0")]:
        s.text(24, y + 21, n, 13, T2)
        s.text(208, y + 21, c, 11, T3, 400, "end")
        y += 34
    s.line(232, 0, 232, 900)

    # 列表列
    X, W = 256, 560
    s.text(X, 40, "信息流", 20, T1, 700)
    tx = X + 80
    for i, t in enumerate(["自上次", "全部", "收藏", "用过", "噪音"]):
        c = T1 if i == 0 else T3
        s.text(tx, 40, t, 13, c, 600 if i == 0 else 400)
        if i == 0:
            s.rect(tx, 48, 40, 2, T1, 1)
        tx += len(t) * 13 + 22
    s.rect(X + W - 70, 22, 70, 28, WELL, 8)
    s.text(X + W - 35, 41, "+ 漏了", 12, T1, 600, "middle")
    # 汇总条
    s.rect(X, 66, W, 40, CARD, 10)
    s.text(X + 14, 91, "Agent 读了 31 帖 / 412 楼, 过线 3 条, 丢掉 28 条", 12, T2)
    s.text(X + W - 14, 91, "看丢掉的 ›", 12, T3, 400, "end")
    y = 118
    sel_y = None
    for i, it in enumerate(ITEMS):
        if i == 0:
            sel_y = y
            s.rect(X - 2, y - 2, W + 4, it.get("h", 118) + 4, BLUE, 14, op=0.25)
        y += feed_card(s, X, y, W, it) + 10
    # 已看过
    s.text(X, y + 16, "更早 · 已看过", 12, T3, 600)
    y += 28
    for t in ["NodeLoc 新人 30 天免费 VPS 活动 (失效)", "GitHub: 一个 Rust 写的 Workers 本地模拟器"]:
        s.rect(X, y, W, 40, CARD, 10, op=0.55)
        s.text(X + 14, y + 25, t, 13, T3)
        y += 48

    # 右侧: 原帖阅读 + 本条为什么推
    RX, RW = 840, 580
    s.rect(RX, 20, RW, 560, CARD, 14)
    s.text(RX + 18, 50, "Claude Code 子 agent 并行的三个坑", 16, T1, 700)
    s.text(RX + 18, 72, "linux.do/t/topic/1043xxx · 开发调优 · 1.2k 浏览 · 86 回复", 11, T3)
    s.line(RX, 88, RX + RW, 88)
    s.text(RX + 18, 116, "为什么推给你", 12, AMBER, 700)
    for i, t in enumerate(["• 命中规则 R7: 多 Agent 并行 / worktree 实操 (你收藏过 4 条同类)",
                           "• 回复里有可执行做法, 主楼只是提问",
                           "• 未命中 R3 噪音: 不是工具推荐列表"]):
        s.text(RX + 18, 140 + i * 22, t, 12.5, T2)
    s.line(RX + 18, 208, RX + RW - 18, 208)
    s.text(RX + 18, 234, "精选楼层", 12, T1, 700)
    floors = [("#37", "214 赞", "worktree 必须一会话一个, 共享 node_modules 会串, 用 pnpm store 解决"),
              ("#52", "楼主", "补充: 合并前让子 agent 先 rebase 主线, 冲突在它那边解决"),
              ("#61", "反驳", "小仓库没必要, 开销比收益大, 10 个文件以内单会话就行")]
    yy = 250
    for f, k, t in floors:
        s.rect(RX + 18, yy, RW - 36, 56, WELL, 10)
        s.text(RX + 32, yy + 22, f, 12, BLUE, 600, mono=True)
        s.text(RX + 70, yy + 22, k, 11, T3)
        s.text(RX + 32, yy + 44, t, 12.5, T1)
        yy += 66
    s.rect(RX + 18, 520, 130, 36, WELL, 10)
    s.text(RX + 83, 543, "在内置浏览器打开", 12, T1, 500, "middle")
    bx = RX + RW - 18
    for t, c, solid in [("用过", GREEN, False), ("收藏", BLUE, False), ("有用", GREEN, True), ("噪音…", RED, False)][::-1]:
        bw = 72
        bx -= bw
        s.rect(bx, 520, bw - 8, 36, c if solid else WELL, 10)
        s.text(bx + (bw - 8) / 2, 543, t, 12, "#000" if solid else (RED if t.startswith("噪") else T1), 600, "middle")

    # 右下: 筛选标准
    s.rect(RX, 596, RW, 264, CARD, 14)
    s.text(RX + 18, 626, "筛选标准", 14, T1, 700)
    s.pill(RX + 90, 613, "v12", T2)
    s.text(RX + RW - 18, 626, "历史与回滚 ›", 12, T3, 400, "end")
    s.text(RX + 18, 652, "本周 命中 41% (上周 23%) · 漏报 2 · 新规则 1", 12, T2)
    rules = [("R7", "多 Agent 并行 / worktree 实操优先", "收藏 4 · 漏了 1", GREEN, "新"),
             ("R3", "工具推荐合集一律不推", "噪音 6", RED, ""),
             ("R9", "内存 / 存储价格: 只推有渠道价或合约价的", "有用 3", GREEN, ""),
             ("R2", "福利帖只推 24 小时内仍有效的", "失效 5", AMBER, "")]
    yy = 668
    for r, t, ev, c, tag in rules:
        s.text(RX + 18, yy + 22, r, 12, T3, 600, mono=True)
        s.text(RX + 52, yy + 22, t, 13, T1)
        if tag:
            s.pill(RX + 52 + sum(13 if ord(ch) > 127 else 7.2 for ch in t) + 8, yy + 9, tag, BLUE)
        s.text(RX + RW - 18, yy + 22, ev, 11, c, 500, "end")
        s.line(RX + 18, yy + 34, RX + RW - 18, yy + 34, LINE, 0.5)
        yy += 40
    s.text(RX + 18, 846, "规则由 Agent 从你的反馈提炼, 同类反馈 ≥2 次才成规则; 你可以直接改或删", 11, T3)

    note(s, 268, 884, 1, "首屏 = 自上次以来; 丢掉的也能翻, 防止黑箱")
    note(s, 700, 884, 2, "右栏直接读精选楼层, 不用再逛原帖")
    note(s, 1080, 884, 3, "标准可见可回滚")
    return s


# ---------------- 手机端: 三屏 ----------------
def phone_frame(s, x, y, title):
    W, H = 360, 760
    s.rect(x, y, W, H, BG, 36, LINE, 1, 1.5)
    s.text(x + 24, y + 30, "08:12", 12, T1, 600)
    s.text(x + W - 24, y + 30, "5G 86%", 11, T1, 500, "end")
    s.text(x + W / 2, y + H + 30, title, 14, T2, 600, "middle")
    return W, H


def m_card(s, x, y, w, it, h=None):
    it = dict(it)
    it["h"] = h or 128
    hh = it["h"]
    s.rect(x, y, w, hh, CARD, 14)
    pw = s.pill(x + 14, y + 14, it["tag"], it["tagc"])
    if it.get("new"):
        s.dot(x + w - 16, y + 22, 4, BLUE)
    s.text(x + 14, y + 52, it["title"], 15, T1, 600)
    s.text(x + 14 + pw + 6, y + 26, it["src"].split(" · ")[-1], 11, T3)
    s.text(x + 14, y + 74, "→ " + it["why"], 12.5, AMBER if it.get("hot") else T2, 500)
    s.rect(x + 14, y + 84, w - 28, 32, WELL, 8)
    s.rect(x + 14, y + 84, 3, 32, it["tagc"], 1.5)
    q = it["quote"]
    if len(q) > 17:
        q = q[:17] + "…"
    s.text(x + 26, y + 105, "“" + q + "”", 12, T1)
    s.text(x + w - 22, y + 105, it["floor"].split(" · ")[0], 10.5, T3, 400, "end")
    return hh


def mobile():
    s = S(1260, 860)
    xs = [30, 450, 870]
    # 屏 1: 一眼
    x, y = xs[0], 20
    W, H = phone_frame(s, x, y, "① 打开 = 自上次以来")
    s.text(x + 20, y + 74, "≡", 20, T1, 500)
    s.text(x + 48, y + 74, "一眼", 20, T1, 700)
    s.rect(x + W - 92, y + 54, 72, 30, WELL, 10)
    s.text(x + W - 56, y + 74, "+ 漏了", 12, T1, 600, "middle")
    s.text(x + 20, y + 104, "离开 11 小时 · 3 条值得看 · 2 件要你动手", 12, T2)
    # 需要我条
    s.rect(x + 16, y + 118, W - 32, 52, CARD, 14)
    s.rect(x + 16, y + 132, 3, 24, RED, 1.5)
    s.text(x + 32, y + 140, "CI 失败 · PR #660", 13.5, T1, 600)
    s.text(x + 32, y + 159, "oa_2 · typecheck", 11, T3)
    s.rect(x + W - 92, y + 130, 64, 28, RED, 9)
    s.text(x + W - 60, y + 149, "重跑", 12, "#000", 600, "middle")
    yy = y + 182
    for it in ITEMS[:3]:
        yy += m_card(s, x + 16, yy, W - 32, it) + 10
    s.text(x + W / 2, yy + 14, "到底了 · 丢掉 28 条 ›", 11.5, T3, 400, "middle")
    # 底部手势提示
    s.rect(x + W / 2 - 60, y + H - 14, 120, 4, T3, 2)

    # 屏 2: 左滑 / 长按
    x = xs[1]
    W, H = phone_frame(s, x, y, "② 右滑有用 · 左滑噪音 · 长按更多")
    s.add(f'<defs><clipPath id="p2"><rect x="{x+1}" y="{y+1}" width="{W-2}" height="{H-2}" rx="35"/></clipPath></defs><g clip-path="url(#p2)">')
    s.text(x + 20, y + 74, "‹", 22, T1, 500)
    s.text(x + 48, y + 74, "一眼", 20, T1, 700)
    yy = y + 100
    # 右滑中的卡片
    s.rect(x + 16, yy, W - 32, 128, GREEN, 14, op=0.85)
    s.text(x + 34, yy + 70, "✓ 有用", 15, "#000", 700)
    m_card(s, x + 110, yy, W - 32, ITEMS[0])
    yy += 140
    # 左滑露出
    s.rect(x + 16, yy, W - 32, 128, RED, 14, op=0.85)
    s.text(x + W - 34, yy + 70, "× 噪音", 15, "#000", 700, "end")
    m_card(s, x - 70, yy, W - 32, ITEMS[1])
    # 盖回边框
    s.rect(x, y, W, H, "none", 36, LINE, 1, 1.5)
    # 底部弹出: 理由
    sy = y + H - 330
    s.rect(x, sy - 10, W, 40, BG, 0, op=0.5)
    s.rect(x + 1, sy, W - 2, 329, "#1A1A1A", 22, LINE, 1, 1)
    s.rect(x + W / 2 - 20, sy + 10, 40, 4, T3, 2)
    s.text(x + 20, sy + 44, "为什么是噪音? (可跳过)", 15, T1, 700)
    s.text(x + 20, sy + 66, "DDR5 现货本周又涨 8%", 12, T3)
    chips = ["话题不想看", "来源不靠谱", "太旧了", "我已经知道", "只想要合约价"]
    cx, cy = x + 20, sy + 82
    for c in chips:
        cw = len(c) * 13 + 24
        if cx + cw > x + W - 20:
            cx, cy = x + 20, cy + 40
        sel = c == "我已经知道"
        s.rect(cx, cy, cw, 30, BLUE if sel else WELL, 15, op=0.2 if sel else 1)
        s.text(cx + cw / 2, cy + 20, c, 12.5, BLUE if sel else T1, 500, "middle")
        cx += cw + 8
    s.rect(x + 20, cy + 46, W - 40, 44, WELL, 12)
    s.text(x + 34, cy + 74, "补一句 (语音或文字)…", 13, T3)
    s.rect(x + 20, cy + 104, W - 40, 44, T1, 12)
    s.text(x + W / 2, cy + 132, "完成 · 会少推这类", 14, "#000", 700, "middle")
    s.add("</g>")
    s.rect(x, y, W, H, "none", 36, LINE, 1, 1.5)

    # 屏 3: 漏了 (系统分享) + 周复盘
    x = xs[2]
    W, H = phone_frame(s, x, y, "③ 从任何 App 分享 “漏了” · 每周一次复盘")
    s.text(x + 20, y + 74, "复盘 · 第 50 周", 20, T1, 700)
    # 指标卡
    s.rect(x + 16, y + 92, W - 32, 112, CARD, 14)
    s.text(x + 30, y + 118, "命中率", 13, T2, 500)
    s.text(x + W - 30, y + 118, "12-07 ~ 12-13", 11, T3, 400, "end")
    s.text(x + 30, y + 166, "41", 40, T1, 400, mono=True)
    s.text(x + 82, y + 166, "%", 15, T2)
    s.pill(x + 108, y + 150, "↑ 18%", GREEN)
    s.text(x + 30, y + 190, "推 21 · 有用 9 · 噪音 4 · 漏了 2", 11.5, T3)
    # 漏报诊断
    s.text(x + 20, y + 234, "漏了 2 条, 原因", 13, T1, 700)
    miss = [("没抓到", "V2EX 不在来源里", "加入来源", BLUE), ("打分低", "回复里才有干货, 主楼很水", "已改 R7", GREEN)]
    yy = y + 246
    for k, t, a, c in miss:
        s.rect(x + 16, yy, W - 32, 56, CARD, 12)
        s.pill(x + 28, yy + 10, k, AMBER)
        s.text(x + 28, yy + 46, t, 12.5, T1)
        s.text(x + W - 30, yy + 22, a, 12, c, 600, "end")
        yy += 64
    s.text(x + 20, yy + 22, "本周学到", 13, T1, 700)
    yy += 34
    s.rect(x + 16, yy, W - 32, 74, CARD, 12)
    s.pill(x + 28, yy + 12, "新 R7", BLUE)
    s.text(x + 28, yy + 50, "多 Agent 并行 / worktree 实操优先", 13, T1)
    s.text(x + 28, yy + 66, "依据: 收藏 4 条同类 + 漏了 1 条", 11, T3)
    yy += 86
    s.rect(x + 16, yy, (W - 40) / 2, 40, WELL, 10)
    s.text(x + 16 + (W - 40) / 4, yy + 25, "撤销这条", 12.5, T1, 500, "middle")
    s.rect(x + 24 + (W - 40) / 2, yy, (W - 40) / 2, 40, T1, 10)
    s.text(x + 24 + 3 * (W - 40) / 4, yy + 25, "保留", 12.5, "#000", 700, "middle")
    # 分享浮层示意
    sy = y + H - 150
    s.rect(x + 16, sy, W - 32, 120, "#1A1A1A", 18, LINE, 1, 1)
    s.text(x + 30, sy + 26, "分享到", 12, T3)
    apps = [("AIOA 漏了", BLUE), ("微信", T3), ("复制链接", T3), ("浏览器", T3)]
    ax = x + 34
    for n, c in apps:
        s.rect(ax, sy + 40, 48, 48, c, 14, op=1 if c == BLUE else 0.25)
        s.text(ax + 24, sy + 106, n, 10.5, T1 if c == BLUE else T2, 500, "middle")
        ax += 74
    return s


for name, fn in [("feed-desktop-workbench", desktop_workbench), ("feed-desktop-reader", desktop_feed), ("feed-mobile", mobile)]:
    open(f"/workspace/work/mock/{name}.svg", "w").write(fn().svg())
print("ok")
