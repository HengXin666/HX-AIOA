#!/usr/bin/env bash
# 动图头像选图实测 (#2194): 用法 gif-pick-shot.sh <debug apk> <GIF> <输出目录>
# 模拟器上: 放一张 GIF 进相册, 打开 debug 演示页 (GifPickShotActivity: 真 ImagePickerRoot + KitAvatarEdit), 点头像 → 系统照片选择器选 GIF →
# 截裁剪页 (保留动画 开关) → 点 完成 → 隔 300ms 截两张结果 (资料卡头像在动, 列表首帧加 GIF 标); 深浅两套; 结果写 result.md
set -u
APK=$1; GIF=$2; OUT=$3; PKG=com.hengxin.aioa; SHOT=$PKG/.debug.GifPickShotActivity
mkdir -p "$OUT"; R="$OUT/result.md"

ui() { for _ in 1 2 3; do adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml && return; sleep 1; done; }
# 第一个文字或描述含 key 的节点中心 "x y"; key 用 | 分隔多选一
spot() {
  python3 -c '
import re,sys
xml=sys.stdin.read(); keys=sys.argv[1].split("|")
for m in re.finditer(r"<node [^>]*>", xml):
    n=m.group(0); t=re.search(r"text=\"([^\"]*)\"", n); d=re.search(r"content-desc=\"([^\"]*)\"", n)
    s=(t.group(1) if t else "")+" "+(d.group(1) if d else "")
    b=re.search(r"bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"", n)
    if b and any(k in s for k in keys):
        x1,y1,x2,y2=map(int,b.groups())
        if x2>x1 and y2>y1: print((x1+x2)//2,(y1+y2)//2); break
' "$1"
}
# 照片选择器里第一张图: 描述带 Photo / GIF / 照片 的格子, 找不到点网格左上第一格
first_photo() { local xml; xml=$(ui); echo "$xml" > "$OUT/picker-$1.xml"; local xy; xy=$(echo "$xml" | spot "GIF|Photo|photo|照片|图片"); [ -n "$xy" ] && echo "$xy" || echo "180 700"; }

adb install -r -g "$APK" || { echo "装包失败"; exit 1; }
adb push "$GIF" /sdcard/Pictures/hx-avatar.gif >/dev/null
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/hx-avatar.gif >/dev/null 2>&1
adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null 2>&1
sleep 5

echo "## 安卓动图头像选图实测 (#2194)" > "$R"; echo >> "$R"
echo "模拟器 API 33, debug 演示页 GifPickShotActivity (真 ImagePickerRoot + KitAvatarEdit), 系统照片选择器选 $(basename "$GIF")" >> "$R"; echo >> "$R"
for theme in dark light; do
  dark=true; [ $theme = light ] && dark=false
  adb shell am start -S -W -n $SHOT --ez dark $dark >/dev/null 2>&1; sleep 3
  adb exec-out screencap -p > "$OUT/$theme-0-page.png"
  xy=$(ui | spot "头像"); [ -z "$xy" ] && xy="200 400"
  adb shell input tap $xy; sleep 4
  adb exec-out screencap -p > "$OUT/$theme-1-picker.png"
  adb shell input tap $(first_photo $theme); sleep 6
  adb exec-out screencap -p > "$OUT/$theme-2-crop.png"
  crop=$(ui); echo "$crop" > "$OUT/crop-$theme.xml"
  anim=$(echo "$crop" | grep -c "保留动画")
  done_xy=$(echo "$crop" | spot "完成")
  [ -n "$done_xy" ] && adb shell input tap $done_xy
  sleep 8
  adb exec-out screencap -p > "$OUT/$theme-3-done-a.png"; sleep 0.3
  adb exec-out screencap -p > "$OUT/$theme-3-done-b.png"
  meta=$(ui | grep -o 'text="image/[^"]*"' | head -1)
  moved=$(python3 -c '
import sys,hashlib
a,b=(open(p,"rb").read() for p in sys.argv[1:3]); print("变了" if hashlib.sha1(a).digest()!=hashlib.sha1(b).digest() else "没变")' "$OUT/$theme-3-done-a.png" "$OUT/$theme-3-done-b.png")
  echo "- $theme: 裁剪页有 保留动画 开关: $([ "$anim" -gt 0 ] && echo 有 || echo 没有); 结果 ${meta:-没读到}; 隔 300ms 两张截图 $moved" | tee -a "$R"
done
