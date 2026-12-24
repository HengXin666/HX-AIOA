#!/usr/bin/env bash
# 安卓链接改前改后实测 (#1211): 用法 link-shot.sh <apk 目录: before.apk after.apk> <输出目录>
# 每个包: 装上, 打开 debug 演示页 (LinkShotActivity: 真的 MarkdownText 与仓库胶囊), 逐个点 github 链接,
# 记前台 Activity (是不是 com.hengxin.aioa/.browser.BrowserActivity) 并截图; 结果写 result.md
set -u
APKS=$1; OUT=$2; PKG=com.hengxin.aioa; SHOT=$PKG/.debug.LinkShotActivity
mkdir -p "$OUT"; R="$OUT/result.md"

ui() { for _ in 1 2 3; do adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml && return; sleep 1; done; }
# 含某段文字的最小节点, 打印 "x y"; 第二个参数是点在节点宽度的几成处 (链接在一整段文字里时)
spot() {
  python3 -c '
import re,sys
xml=sys.stdin.read(); key=sys.argv[1]; frac=float(sys.argv[2])
best=None
for m in re.finditer(r"<node [^>]*>", xml):
    n=m.group(0); t=re.search(r"text=\"([^\"]*)\"", n); d=re.search(r"content-desc=\"([^\"]*)\"", n)
    s=(t.group(1) if t else "")+" "+(d.group(1) if d else "")
    b=re.search(r"bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"", n)
    if key in s and b:
        x1,y1,x2,y2=map(int,b.groups()); a=(x2-x1)*(y2-y1)
        if a>0 and (best is None or a<best[0]): best=(a,x1,y1,x2,y2,len(s.strip()))
if best:
    a,x1,y1,x2,y2,ln=best
    f=0.5 if ln<=len(key)+2 else frac
    print(int(x1+(x2-x1)*f),(y1+y2)//2)
' "$@"
}
front() { adb shell dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity" | sed -E 's/.* ([^ ]+\/[^ ]+) .*/\1/'; }

declare -A V
echo "| 点的链接 | 改前 前台 | 改后 前台 |" > "$OUT/table.tmp"
CASES=("chat-https|https://github.com/HengXin666/HX-AIOA，|0.3" "chat-bare|github.com/HengXin666/HX-AIOA 也能点|0.4" "repo-chip|HengXin666/HX-AIOA|0.5")
for name in before after; do
  adb uninstall $PKG >/dev/null 2>&1
  adb install -r -g "$APKS/$name.apk" || { echo "装 $name 失败"; exit 1; }
  for c in "${CASES[@]}"; do
    IFS='|' read -r id key frac <<< "$c"
    adb shell am start -S -W -n $SHOT >/dev/null 2>&1; sleep 3
    [ "$id" = chat-https ] && adb exec-out screencap -p > "$OUT/$name-page.png"
    xy=$(ui | spot "$key" "$frac")
    if [ -z "$xy" ]; then V[$name,$id]="没找到节点"; continue; fi
    adb shell input tap $xy; sleep 6
    f=$(front)
    adb exec-out screencap -p > "$OUT/$name-$id.png"
    case "$f" in
      "$PKG/.browser.BrowserActivity"|"$PKG/com.hengxin.aioa.browser.BrowserActivity") V[$name,$id]="内置浏览器";;
      "$PKG/"*) V[$name,$id]="没跳 ($f)";;
      *) V[$name,$id]="跳出 App ($f)";;
    esac
    echo "$name $id: $f"
  done
done
{
  echo "## 安卓链接实测 (#1211)"
  echo
  echo "模拟器 API 33, debug 演示页 LinkShotActivity (真的 MarkdownText 与 KitRepoChip, 根上挂 BrowserUriHandler)"
  echo
  echo "| 点的链接 | 改前 | 改后 |"
  echo "| --- | --- | --- |"
  for c in "${CASES[@]}"; do IFS='|' read -r id key _ <<< "$c"; echo "| $id \`$key\` | ${V[before,$id]:-} | ${V[after,$id]:-} |"; done
} > "$R"
rm -f "$OUT/table.tmp"
cat "$R"
