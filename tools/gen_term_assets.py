#!/usr/bin/env python3
"""终端页的静态资源 (#126): vscode-icons 图标子集 + 映射, JetBrainsMono Nerd Font Mono 转 woff2。

用法 (在仓库根目录):
  python3 tools/gen_term_assets.py --icons <vscode-icons 扩展目录> --font-dir <放 JetBrainsMonoNerdFontMono-*.ttf 的目录> --ofl <OFL.txt>
输出到 client/web/public/term/ (Web 懒加载, Android 下一轮复用同一份)。
"""
import argparse
import json
import os
import shutil

OUT = os.path.join("client", "web", "public", "term")
THEME = os.path.join("dist", "src", "vsicons-icon-theme.json")
FONT_FACES = ["Regular", "Bold"]
FONT_STEM = "JetBrainsMonoNerdFontMono-"

# VS Code 按语言给图标的扩展名, 主题里只有 languageId 没有扩展名, 这里补常用的一批
LANG_EXT = {
    "typescript": ["ts", "mts", "cts"], "typescriptreact": ["tsx"], "javascript": ["js", "mjs", "cjs"], "javascriptreact": ["jsx"],
    "python": ["py", "pyi", "pyw"], "rust": ["rs"], "go": ["go"], "c": ["c", "h"], "cpp": ["cpp", "cc", "cxx", "hpp", "hh", "hxx", "ipp", "inl"],
    "java": ["java"], "kotlin": ["kt", "kts"], "json": ["json"], "jsonc": ["jsonc"], "markdown": ["md", "markdown"], "html": ["html", "htm"],
    "css": ["css"], "scss": ["scss"], "less": ["less"], "shellscript": ["sh", "bash", "zsh", "fish", "ksh"], "yaml": ["yml", "yaml"],
    "toml": ["toml"], "xml": ["xml", "xsd", "xsl"], "sql": ["sql"], "ruby": ["rb"], "php": ["php"], "lua": ["lua"], "swift": ["swift"],
    "dart": ["dart"], "vue": ["vue"], "csharp": ["cs"], "ini": ["ini", "conf", "cfg"], "plaintext": ["txt"], "bat": ["bat", "cmd"],
    "powershell": ["ps1", "psm1"], "r": ["r"], "perl": ["pl", "pm"], "scala": ["scala"], "haskell": ["hs"], "elixir": ["ex", "exs"],
    "erlang": ["erl"], "clojure": ["clj", "cljs"], "groovy": ["groovy", "gradle"], "diff": ["diff", "patch"], "latex": ["tex"],
    "log": ["log"], "svelte": ["svelte"], "makefile": ["mk"], "cmake": ["cmake"], "zig": ["zig"], "nim": ["nim"], "ocaml": ["ml"],
    "fsharp": ["fs"], "objective-c": ["m"], "vb": ["vb"], "proto3": ["proto"], "graphql": ["graphql", "gql"], "terraform": ["tf"],
}
LANG_NAMES = {"dockerfile": ["dockerfile"], "makefile": ["makefile", "gnumakefile"], "cmake": ["cmakelists.txt"]}


def icons(src, out):
    theme = json.load(open(os.path.join(src, THEME), encoding="utf-8"))
    defs = theme["iconDefinitions"]
    used = set()

    def svg(key):
        d = defs.get(key)
        if not d:
            return None
        name = os.path.basename(d["iconPath"])
        used.add(name)
        return name

    def table(src_map):
        return {k.lower(): v for k, v in ((k, svg(v)) for k, v in src_map.items()) if v}

    ext = table(theme["fileExtensions"])
    names = table(theme["fileNames"])
    langs = theme.get("languageIds", {})
    for lang, exts in LANG_EXT.items():
        icon = svg(langs[lang]) if lang in langs else None
        for e in exts:
            if icon and e not in ext:
                ext[e] = icon
    for lang, files in LANG_NAMES.items():
        icon = svg(langs[lang]) if lang in langs else None
        for n in files:
            if icon and n not in names:
                names[n] = icon
    out_map = {
        "file": svg(theme["file"]), "folder": svg(theme["folder"]), "folderOpen": svg(theme["folderExpanded"]),
        "ext": ext, "names": names, "folders": table(theme["folderNames"]), "foldersOpen": table(theme["folderNamesExpanded"]),
    }
    dst = os.path.join(out, "icons")
    shutil.rmtree(dst, ignore_errors=True)
    os.makedirs(dst)
    for name in sorted(used):
        shutil.copyfile(os.path.join(src, "icons", name), os.path.join(dst, name))
    shutil.copyfile(os.path.join(src, "LICENSE.txt"), os.path.join(dst, "LICENSE.txt"))
    with open(os.path.join(dst, "map.json"), "w", encoding="utf-8") as f:
        json.dump(out_map, f, separators=(",", ":"), sort_keys=True)
    print(f"图标: {len(used)} 个 svg, 扩展名 {len(ext)}, 文件名 {len(names)}, 文件夹 {len(out_map['folders'])}")


def fonts(font_dir, ofl, out):
    from fontTools.ttLib import TTFont

    dst = os.path.join(out, "fonts")
    os.makedirs(dst, exist_ok=True)
    for face in FONT_FACES:
        font = TTFont(os.path.join(font_dir, f"{FONT_STEM}{face}.ttf"))
        font.flavor = "woff2"
        font.save(os.path.join(dst, f"{FONT_STEM}{face}.woff2"))
    shutil.copyfile(ofl, os.path.join(dst, "OFL.txt"))
    print(f"字体: {', '.join(FONT_FACES)} -> woff2")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--icons")
    p.add_argument("--font-dir")
    p.add_argument("--ofl")
    a = p.parse_args()
    os.makedirs(OUT, exist_ok=True)
    if a.icons:
        icons(a.icons, OUT)
    if a.font_dir and a.ofl:
        fonts(a.font_dir, a.ofl, OUT)


if __name__ == "__main__":
    main()
