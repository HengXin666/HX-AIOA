#!/usr/bin/env bash
# 安卓通知改前改后实测 (#1208): 用法 notify-shot.sh <apk 目录: before.apk after.apk> <输出目录>
# 每个包: 装上, 授通知权限, 发同一组演示通知, 截通知栏, 数弹了几次 (事件日志 notification_alert),
# 点 "全部清除" 后数剩几条; 再发一次 "正在回复" 与常驻连接, 逐条往右滑, 看还在不在。结果写 result.md
set -u
APKS=$1; OUT=$2; PKG=com.hengxin.aioa
mkdir -p "$OUT"
R="$OUT/result.md"

ours() { adb shell dumpsys notification --noredact | grep -E "NotificationRecord\(.*pkg=$PKG" | sed -E 's/.*id=([0-9-]+) tag=([^ ]*) .*/id=\1 tag=\2/' | sort -u; }
shade() { adb shell cmd statusbar expand-notifications; sleep 2; }
collapse() { adb shell cmd statusbar collapse; sleep 1; }
ui() { for _ in 1 2 3; do adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml && return; sleep 1; done; }
# 找含某段文字的节点中心: 打印 "x y"; 第二个参数为 exact 时文字要完全相同
center() {
  python3 -c '
import re,sys
xml=sys.stdin.read(); key=sys.argv[1]
for m in re.finditer(r"<node [^>]*>", xml):
    n=m.group(0)
    t=re.search(r"text=\"([^\"]*)\"", n); d=re.search(r"content-desc=\"([^\"]*)\"", n)
    s=(t.group(1) if t else "")+" "+(d.group(1) if d else "")
    exact=len(sys.argv)>2
    if (exact and t and t.group(1)==key) or (not exact and key in s):
        b=re.search(r"bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"", n)
        if b:
            x1,y1,x2,y2=map(int,b.groups()); print((x1+x2)//2,(y1+y2)//2); break
' "$@"
}
swipe_away() {
  shade
  local xy; xy=$(ui | center "$1")
  if [ -z "$xy" ]; then echo "没找到"; collapse; return; fi
  set -- $xy
  adb shell input swipe $((W / 10)) "$2" $((W * 9 / 10)) "$2" 300; sleep 2
  collapse
}

declare -A V
read -r W H <<< "$(adb shell wm size | sed -E 's/.* ([0-9]+)x([0-9]+).*/\1 \2/')"
echo "屏幕 ${W}x${H}"
for name in before after; do
  adb uninstall $PKG >/dev/null 2>&1
  adb install -r -g "$APKS/$name.apk" || { echo "装 $name 失败"; exit 1; }
  adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS
  adb shell am start -W -n $PKG/.ui.MainActivity >/dev/null 2>&1; sleep 4
  adb shell input keyevent KEYCODE_HOME; sleep 1
  adb logcat -b events -c
  adb shell am broadcast -a com.hengxin.aioa.debug.NOTIFY_SHOT -n $PKG/.link.NotifyShotReceiver --es scene all
  sleep 25
  ours > "$OUT/$name-posted.txt"
  adb logcat -b events -d | grep notification_alert | grep "$PKG" > "$OUT/$name-alerts.txt"
  burst=$(grep -c 'msg:demo-group' "$OUT/$name-alerts.txt")
  alerts=$(wc -l < "$OUT/$name-alerts.txt")
  shade
  adb exec-out screencap -p > "$OUT/$name-shade.png"
  adb shell input swipe $((W / 2)) $((H * 8 / 10)) $((W / 2)) $((H * 3 / 10)) 400; sleep 1
  adb exec-out screencap -p > "$OUT/$name-shade-more.png"
  # 滑到底, 点通知栏底部的 "Clear all" (不是静默区那个 X)
  adb shell input swipe $((W / 2)) $((H * 8 / 10)) $((W / 2)) $((H * 2 / 10)) 300; sleep 1
  xy=$(ui | center "Clear all" exact); [ -z "$xy" ] && xy=$(ui | center "全部清除" exact)
  if [ -n "$xy" ]; then adb shell input tap $xy; else echo "没找到全部清除"; fi
  sleep 3
  ours > "$OUT/$name-after-clear.txt"
  shade; adb exec-out screencap -p > "$OUT/$name-cleared.png"; collapse
  # 逐条滑: 正在回复 (插件卡进行中) 与常驻连接
  adb shell am broadcast -a com.hengxin.aioa.debug.NOTIFY_SHOT -n $PKG/.link.NotifyShotReceiver --es scene running >/dev/null
  adb shell am broadcast -a com.hengxin.aioa.debug.NOTIFY_SHOT -n $PKG/.link.NotifyShotReceiver --es scene link >/dev/null
  sleep 3
  swipe_away "正在回复"
  swipe_away "消息通道运行中"
  ours > "$OUT/$name-after-swipe.txt"
  run_left=$(grep -c 'tag=live:demo-run' "$OUT/$name-after-swipe.txt")
  link_left=$(grep -c 'id=1 ' "$OUT/$name-after-swipe.txt")
  V[$name,posted]=$(wc -l < "$OUT/$name-posted.txt")
  V[$name,alerts]=$alerts
  V[$name,burst]=$burst
  V[$name,clear]="$(wc -l < "$OUT/$name-after-clear.txt") 条 ($(tr '\n' ' ' < "$OUT/$name-after-clear.txt"))"
  V[$name,run]=$([ "$run_left" = 0 ] && echo "滑掉了" || echo "滑不掉")
  V[$name,link]=$([ "$link_left" = 0 ] && echo "滑掉了" || echo "滑不掉")
done

{
  echo "## 安卓通知改前改后 (模拟器 API 33)"
  echo
  echo "| 项目 | 改前 (main) | 改后 (本分支) |"
  echo "| --- | --- | --- |"
  echo "| 发出后栏里的条数 (含组摘要) | ${V[before,posted]} | ${V[after,posted]} |"
  echo "| 弹 / 响的次数 (全部) | ${V[before,alerts]} | ${V[after,alerts]} |"
  echo "| 其中同群连发 6 条 (第 6 条 @所有人) | ${V[before,burst]} | ${V[after,burst]} |"
  echo "| 点全部清除后剩下 | ${V[before,clear]} | ${V[after,clear]} |"
  echo "| 正在回复 往右滑 | ${V[before,run]} | ${V[after,run]} |"
  echo "| 常驻连接 往右滑 | ${V[before,link]} | ${V[after,link]} |"
  echo
  echo "演示里的常驻连接不是真前台服务 (演示进程没起 LinkService), 真前台服务通知 \"全部清除\" 清不掉是系统规定, 只能单条滑。"
} > "$R"
cat "$R"
