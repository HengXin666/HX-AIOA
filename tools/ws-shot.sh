#!/usr/bin/env bash
# 安卓连接实测 (#1381): 用法 ws-shot.sh <apk> <输出目录> <服务端 http://127.0.0.1:端口> <账号> <密码> <主人令牌> <群 channel>
# 装包后经 debug 广播 (WsShotReceiver) 登录, 再测两幕: 冷启动首页, 按 HOME 放后台 30 秒再切回来;
# 每幕前 5 秒反复读界面, 记有没有出过离线条, 再由主人从服务端发一条消息, 看几毫秒后出现在首页 (证明是实时连接, 不是缓存);
# 截图 first-open.png resume.png, 结果写 result.md, 有一幕不通过就退出码 1
set -u
APK=$1; OUT=$2; SERVER=$3; NAME=$4; PASS=$5; TOKEN=$6; CH=$7
PKG=com.hengxin.aioa; MAIN=$PKG/.ui.MainActivity
# 离线条要等 2 秒宽限 (Constants.OFFLINE_GRACE_MS) 才出, 看满 5 秒; 实时消息 5 秒内出现算通过
WATCH_MS=5000; LIVE_MS=5000; GIVE_UP_MS=15000; AWAY_S=30
mkdir -p "$OUT"; R="$OUT/result.md"

ui() { for _ in 1 2 3; do adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml && return; sleep 1; done; }
now() { date +%s%3N; }
# 打开后 WATCH_MS 内反复读界面, 出现过离线条就打印次数与第一次距打开的毫秒
watch_offline() {
  local t0=$1 seen="" t
  while [ $(($(now) - t0)) -lt $WATCH_MS ]; do
    t=$(($(now) - t0))
    if ui | grep -qE "离线 · |未连接"; then seen="$seen ${t}ms"; fi
    echo "  ${t}ms 读界面${seen:+, 离线条出现过:$seen}" >&2
  done
  [ -n "$seen" ] && set -- $seen && echo "出现过 $# 次, 第一次在 $1"
}
# 主人发一条消息, 打印它出现在首页用的毫秒数, 超过 GIVE_UP_MS 打印空
live() {
  local text="$1" t0
  t0=$(now)
  curl -sf -X POST "$SERVER/api/v1/messages" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d "{\"text\":\"$text\",\"channel\":\"$CH\"}" >/dev/null || { echo "发消息失败" >&2; return; }
  while [ $(($(now) - t0)) -lt $GIVE_UP_MS ]; do
    if ui | grep -qF "$text"; then echo $(($(now) - t0)); return; fi
  done
}

declare -A OFF MS OK
scene() {
  local id=$1 label=$2 t0 off ms
  t0=$(now)
  adb shell am start -W -n $MAIN >/dev/null 2>&1
  echo "$label: 打开用了 $(($(now) - t0))ms"
  off=$(watch_offline "$t0")
  ms=$(live "实时消息 $label $(date +%H:%M:%S)")
  adb exec-out screencap -p > "$OUT/$id.png"
  ui > "$OUT/$id.xml"
  OFF[$id]=${off:-没有}; MS[$id]=${ms:+${ms}ms}; MS[$id]=${MS[$id]:-超过 ${GIVE_UP_MS}ms 没出现}
  if [ -z "$off" ] && [ -n "$ms" ] && [ "$ms" -le $LIVE_MS ]; then OK[$id]=通过; else OK[$id]=不通过; fi
  echo "$label: 离线条 ${OFF[$id]}, 实时消息 ${MS[$id]}, ${OK[$id]}"
}

adb uninstall $PKG >/dev/null 2>&1
adb install -r -g "$APK" || { echo "装包失败"; exit 1; }
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null
adb reverse tcp:"${SERVER##*:}" tcp:"${SERVER##*:}"
adb logcat -c
# 刚装的包处于停止状态, 带 FLAG_INCLUDE_STOPPED_PACKAGES (32) 才收得到广播
adb shell am broadcast -f 32 -a com.hengxin.aioa.debug.WS_SHOT_LOGIN -n $PKG/.debug.WsShotReceiver --es server "$SERVER" --es name "$NAME" --es password "$PASS" >/dev/null
login=""
for _ in $(seq 30); do login=$(adb logcat -d -s WsShot:I | grep -m1 "login "); [ -n "$login" ] && break; sleep 1; done
echo "登录: ${login:-没有结果}"
case "$login" in *"login ok"*) ;; *) echo "登录失败"; exit 1;; esac
# 登录后从冷启动开始, 和用户第一次打开一样
adb shell am force-stop $PKG; sleep 1

scene first-open 首次打开
adb shell input keyevent KEYCODE_HOME
sleep $AWAY_S
scene resume 切回前台
adb logcat -d > "$OUT/logcat.txt"

{
  echo "## 安卓连接实测 (#1381)"
  echo
  echo "模拟器 API 33, 本地 wrangler 服务端; 打开后 ${WATCH_MS}ms 内反复读界面找离线条 (\`离线 · \` 或 \`未连接\`), 再由主人发一条消息, ${LIVE_MS}ms 内出现在首页算实时连接; 用时含一次读界面的耗时 (约 1 秒)"
  echo
  echo "| 场景 | 离线条出现过? | 实时消息出现用时 | 结论 |"
  echo "| --- | --- | --- | --- |"
  echo "| 首次打开 (冷启动) | ${OFF[first-open]} | ${MS[first-open]} | ${OK[first-open]} |"
  echo "| 切回前台 (后台 ${AWAY_S} 秒) | ${OFF[resume]} | ${MS[resume]} | ${OK[resume]} |"
} > "$R"
cat "$R"
[ "${OK[first-open]}" = 通过 ] && [ "${OK[resume]}" = 通过 ]
