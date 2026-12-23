#!/usr/bin/env python3
"""从 lucide-static 拉取线性图标, 转成 Compose ImageVector 的 Kotlin 源文件。"""
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

LUCIDE_VERSION = "1.77.0"
ICONS = [
    "activity", "alert-triangle", "bell", "check", "cpu", "gauge", "hard-drive",
    "memory-stick", "message-circle", "moon", "palette", "plug", "refresh-cw", "server", "settings", "sun",
    "thermometer", "user", "wifi-off",
    "bot", "chevron-down", "chevron-up", "file-text", "layout-dashboard", "maximize-2", "minimize-2", "send", "shield-check",
    "git-branch", "git-pull-request", "circle-dot", "git-commit-horizontal", "tag", "star", "message-square",
    "circle-play", "external-link", "puzzle", "list-checks", "square", "square-check", "download", "trash-2", "copy",
    "chevron-left", "chevron-right", "x", "globe", "shield-off",
    "search", "mail", "mail-open", "inbox", "check-check", "flame", "archive", "at-sign", "corner-up-left", "users", "calendar-days", "link", "ban", "circle-check",
    "folder", "eye", "eye-off", "sliders-horizontal", "key-round", "monitor", "circle-pause", "circle-dashed", "clock", "languages", "thumbs-up",
    "terminal", "plus", "play", "file", "corner-left-up",
    "menu", "square-pen", "lightbulb", "code-xml", "ellipsis", "pin", "grip-vertical", "mic", "arrow-up", "sparkles",
    "scan-line", "user-plus", "message-square-plus", "pencil", "chevrons-up-down", "layers", "panel-left",
    "alarm-clock", "repeat", "bell-off", "square-kanban", "corner-down-right",
    # 之前手加进 LucideIcons.kt 的, 补进清单免得重新生成时丢掉
    "image", "smile", "camera", "megaphone", "keyboard", "undo-2", "forward", "minus",
    # 终端侧栏的 Docker 页 (#206), 与 Web lucide-react 同名
    "container", "rotate-cw", "scroll-text", "square-terminal", "arrow-down",
    # v9 工作区 dock (#256)
    "arrow-left-right", "circle-plus",
    # 会话行左滑与长按 (#359)
    "log-out", "bell-ring", "pin-off",
    # 工作区 / 项目 / 域 / 群没设头像时的中性图形 (#457, protocol ui-kit.ts PLACE_GLYPH)
    "building-2", "hash", "messages-square",
    # 接入 Agent 选种类: 云 Agent / 本地 Agent (#534), 与 Web lucide-react 同名
    "cloud", "laptop",
    # 信息流卡片分层 (#710): 与你有关 / 金句 / 深读, 与 Web lucide-react 同名
    "target", "quote", "book-open",
    # 关联错了 (#732), 与 Web lucide-react Unlink 同名
    "unlink",
    # 之前手加进 LucideIcons.kt 的 (信息流踩)
    "thumbs-down",
    # 功能图标表 (#846, 协议 FN_ICON): 工作区, 插件空间, 服务器看板, fork, 群的 Git 项目, 回复
    "folder-git-2", "layout-grid", "chart-column", "git-fork", "book-marked", "message-square-reply",
    # 系统发送者按来源的图形 (#859, 协议 sender-look.ts SENDER_GLYPH; 待办 / GitHub / Agent 用上面 FN_ICON 的)
    "compass", "share-2", "stamp", "file-code", "webhook",
]
# 借用别的图标路径的名字 (品牌图标 Lucide 已移除, github 改为下面自绘)
ALIASES: dict[str, str] = {}
# 自绘图标 (不在 Lucide 里), 路径与协议 ui-kit.ts CUSTOM_GLYPHS 同 (Agent #569, GitHub 与议题一族 #846), check-kit 核对
CUSTOM = {
    "agent": ['M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719', 'M12 7c.45 2.5 1.5 3.55 4 4-2.5.45-3.55 1.5-4 4-.45-2.5-1.5-3.55-4-4 2.5-.45 3.55-1.5 4-4Z'],
    "github": ['M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4', 'M9 18c-4.51 2-5-2-7-2'],
    "topic": ["M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z", "M10 6.5 9 15.5", "M15 6.5l-1 9", "M7 9h10", "M6.5 13h10"],
    "topic-new": ["M22 11V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H12", "M8.5 6.5l-.75 7.5", "M12.5 6.5l-.75 7.5", "M5.5 8.75h8.5", "M5.25 11.75h8.5", "M19 14v7", "M15.5 17.5h7"],
    "topic-put": ["M22 11V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H12", "M8.5 6.5l-.75 7.5", "M12.5 6.5l-.75 7.5", "M5.5 8.75h8.5", "M5.25 11.75h8.5", "M22 17.5h-7", "m18 14.5-3 3 3 3"],
    "topic-done": ["M22 11V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v16.286a.71.71 0 0 0 1.212.502l2.202-2.202A2 2 0 0 1 6.828 19H12", "M8.5 6.5l-.75 7.5", "M12.5 6.5l-.75 7.5", "M5.5 8.75h8.5", "M5.25 11.75h8.5", "m15 17.5 2.5 2.5 4.5-4.5"],
}
# LucideIcons.kt 在 HX-UI-KT 仓 (#1107): 在那边的检出里跑, 或 HX_UI_KT_DIR 指向它
import os
OUT = Path(os.environ.get("HX_UI_KT_DIR", Path(__file__).resolve().parent.parent.parent / "HX-UI-KT")) / "hx-ui-kt/src/commonMain/kotlin/com/hengxin/hxui/LucideIcons.kt"


def fetch(name: str) -> str:
    url = f"https://unpkg.com/lucide-static@{LUCIDE_VERSION}/icons/{name}.svg"
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read().decode()


def num(v: str) -> float:
    return float(v or 0)


def to_path(el: ET.Element) -> str:
    tag = el.tag.split("}")[-1]
    a = el.attrib
    if tag == "path":
        return a["d"]
    if tag == "line":
        return f"M{a['x1']} {a['y1']}L{a['x2']} {a['y2']}"
    if tag == "polyline" or tag == "polygon":
        pts = re.split(r"[\s,]+", a["points"].strip())
        pairs = [f"{pts[i]} {pts[i + 1]}" for i in range(0, len(pts) - 1, 2)]
        return "M" + "L".join(pairs) + ("Z" if tag == "polygon" else "")
    if tag == "circle":
        cx, cy, r = num(a["cx"]), num(a["cy"]), num(a["r"])
        return f"M{cx - r} {cy}a{r} {r} 0 1 0 {2 * r} 0a{r} {r} 0 1 0 {-2 * r} 0"
    if tag == "rect":
        x, y, w, h = num(a.get("x")), num(a.get("y")), num(a["width"]), num(a["height"])
        rx = num(a.get("rx", a.get("ry", "0")))
        if rx == 0:
            return f"M{x} {y}h{w}v{h}h{-w}Z"
        return (f"M{x + rx} {y}h{w - 2 * rx}a{rx} {rx} 0 0 1 {rx} {rx}v{h - 2 * rx}"
                f"a{rx} {rx} 0 0 1 {-rx} {rx}h{-(w - 2 * rx)}a{rx} {rx} 0 0 1 {-rx} {-rx}"
                f"v{-(h - 2 * rx)}a{rx} {rx} 0 0 1 {rx} {-rx}Z")
    raise ValueError(f"未支持的元素 {tag}")


def camel(name: str) -> str:
    return "".join(p.capitalize() for p in name.split("-"))


def main() -> int:
    lines = [
        "// 由 tools/gen_icons.py 生成, 请勿手改。图标来自 Lucide (ISC 许可)。",
        "package com.hengxin.hxui",
        "",
        "/** 图标名到 SVG 路径的映射, 由 [Icons] 转成 ImageVector; 只有字符串, :link 进程画通知头像也读它 (不加载 Compose 类)。 */",
        "object LucidePaths {",
        "    val all: Map<String, List<String>> = mapOf(",
    ]
    bodies = {}
    for name in ICONS:
        root = ET.fromstring(fetch(name))
        paths = [to_path(el) for el in root if el.tag.split("}")[-1] != "title"]
        body = ", ".join('"' + p.replace('"', "") + '"' for p in paths)
        bodies[name] = body
        lines.append(f'        "{name}" to listOf({body}),')
    for alias, target in ALIASES.items():
        lines.append(f'        "{alias}" to listOf({bodies[target]}),')
    for name, paths in CUSTOM.items():
        lines.append(f'        "{name}" to listOf(' + ", ".join('"' + p + '"' for p in paths) + "),")
    lines += ["    )", "}", ""]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"写入 {OUT.name}, 共 {len(ICONS)} 个图标")
    return 0


if __name__ == "__main__":
    sys.exit(main())
