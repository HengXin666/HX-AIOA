#!/usr/bin/env bash
# 安卓连接实测 (#1381): 用法 ws-shot.sh <apk> <输出目录> <服务端 http://127.0.0.1:端口> <账号> <密码> <主人令牌> <群 channel>
# 装包后经 debug 广播 (WsShotReceiver) 登录, 再测两幕: 冷启动直接进群 (/#/c/<群>), 按 HOME 放后台 30 秒再切回来;
# 每幕前 5 秒反复读界面, 记群页头有没有出过 未连接 (或首页离线条), 再由主人从服务端发一条消息, 看几毫秒后出现在群里 (证明是实时连接, 不是缓存);
# 用时按 logcat: 本脚本打 WsShot 发消息, App 群页排进这条时打 AioaStart 群页显示, 两点相减; 界面轮询只证明画出来了 (一次 dump 1 到 3 秒, 还要点弹层, 不拿来计时)
# 截图 first-open.png resume.png, 结果写 result.md, 有一幕不通过就退出码 1
set -u
APK=$1; OUT=$2; SERVER=$3; NAME=$4; PASS=$5; TOKEN=$6; CH=$7
PKG=com.hengxin.aioa; MAIN=$PKG/.ui.MainActivity
# 离线条要等 2 秒宽限 (Constants.OFFLINE_GRACE_MS) 才出, 看满 5 秒; 实时消息 5 秒内出现算通过
WATCH_MS=5000; LIVE_MS=5000; GIVE_UP_MS=15000; AWAY_S=30
mkdir -p "$OUT"; R="$OUT/result.md"

dump() { for _ in 1 2 3; do adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml && return; sleep 1; done; }
# 盖住页面的弹层点掉再读: 模拟器刚开机的 "System UI isn't responding" 点 Wait; CI 包版本低于最新发布, 自动更新弹 "新版本已就绪" 点 稍后 (稍后不在屏上就按返回键)
ui() {
  local x xy; x=$(dump)
  if grep -qE "isn't responding|新版本已就绪" <<< "$x"; then
    xy=$(python3 -c 'import re,sys
for n in re.findall(r"<node [^>]*>",sys.stdin.read()):
    if re.search(r"text=\"(Wait|等待|稍后)\"",n):
        b=list(map(int,re.findall(r"\d+",re.search(r"bounds=\"([^\"]*)\"",n).group(1))));print((b[0]+b[2])//2,(b[1]+b[3])//2);break' <<< "$x")
    # 更新说明长了 稍后 会滚出屏 (dump 里没有), 这时按返回键收起弹层
    [ -z "$xy" ] && grep -q "新版本已就绪" <<< "$x" && adb shell input keyevent KEYCODE_BACK && echo "  点掉弹层: 新版本已就绪 (返回键)" >&2 && adb shell log -t WsShot "点掉弹层" >/dev/null && sleep 1 && x=$(dump)
    [ -n "$xy" ] && adb shell input tap $xy && echo "  点掉弹层: $(grep -oE "isn.t responding|新版本已就绪" <<< "$x" | head -1)" >&2 && adb shell log -t WsShot "点掉弹层" >/dev/null && sleep 1 && x=$(dump)
  fi
  printf '%s' "$x"
}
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
# logcat 里 WsShot 发消息 <文字> 到 AioaStart 群页显示 <seq> <文字前 24 字> 的毫秒数, 找不到打印空
app_ms() {
  adb logcat -d -s WsShot:I AioaStart:I | python3 -c 'import re,sys
from datetime import datetime
text=sys.argv[1]; sent=shown=None
for l in sys.stdin:
    m=re.match(r"(\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})",l)
    if not m: continue
    t=datetime.strptime(m.group(1),"%m-%d %H:%M:%S.%f")
    if sent is None and l.rstrip().endswith("发消息 "+text): sent=t
    elif sent and shown is None and re.search(r"群页显示 \d+ "+re.escape(text[:24])+"$",l.rstrip()): shown=t
if sent and shown: print(round((shown-sent).total_seconds()*1000))' "$1"
}
# 主人发一条消息; 界面读到后打印 "应用内毫秒 界面读到毫秒", 应用内没有打点时第一个为空; GIVE_UP_MS 内没读到打印空
live() {
  local text="$1" t0 seen
  t0=$(now)
  adb shell log -t WsShot "发消息 $text"
  curl -sf -X POST "$SERVER/api/v1/messages" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d "{\"text\":\"$text\",\"channel\":\"$CH\"}" >/dev/null || { echo "发消息失败" >&2; return; }
  while [ $(($(now) - t0)) -lt $GIVE_UP_MS ]; do
    if ui | grep -qF "$text"; then seen=$(($(now) - t0)); echo "$(app_ms "$text") $seen"; return; fi
    echo "  $(($(now) - t0))ms 读界面, 还没出现" >&2
  done
}

declare -A OFF MS UIMS OK
scene() {
  local id=$1 label=$2 t0 off got app seen ms
  shift 2
  t0=$(now)
  adb shell log -t WsShot "打开 $label"
  adb shell am start -W -n $MAIN "$@" >/dev/null 2>&1
  echo "$label: 打开用了 $(($(now) - t0))ms"
  off=$(watch_offline "$t0")
  got=$(live "实时消息 $label $(date +%H:%M:%S)")
  adb exec-out screencap -p > "$OUT/$id.png"
  ui > "$OUT/$id.xml"
  read -r app seen <<< "$got"
  # 只有一个数说明没有应用内打点 (StartTrace 行数用完等), 退回界面轮询的用时
  [ -z "$seen" ] && seen=$app && app=""
  ms=${app:-$seen}
  OFF[$id]=${off:-没有}
  if [ -n "$app" ]; then MS[$id]="${app}ms"; elif [ -n "$seen" ]; then MS[$id]="${seen}ms (没有打点, 按界面轮询)"; else MS[$id]="超过 ${GIVE_UP_MS}ms 没出现"; fi
  UIMS[$id]=${seen:+${seen}ms}; UIMS[$id]=${UIMS[$id]:--}
  if [ -z "$off" ] && [ -n "$ms" ] && [ "$ms" -le $LIVE_MS ]; then OK[$id]=通过; else OK[$id]=不通过; fi
  echo "$label: 离线条 ${OFF[$id]}, 实时消息 ${MS[$id]}, 界面读到 ${UIMS[$id]}, ${OK[$id]}"
}

# 等系统界面稳下来再装包, 少碰开机后的无响应弹窗
sleep 20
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

# 首次打开带跳转直接进群 (同通知点开), 群页头离线时写 未连接; 切回前台不带参数, 回到同一个群
scene first-open 首次打开 --es nav "/#/c/$CH"
adb shell input keyevent KEYCODE_HOME
sleep $AWAY_S
scene resume 切回前台
adb logcat -d > "$OUT/logcat.txt"
# 冷启动分段打点 (#1848): App 的 AioaStart 与本脚本的 WsShot 排成一条时间线
grep -E ' (AioaStart|WsShot) *:' "$OUT/logcat.txt" > "$OUT/timeline.txt"

{
  echo "## 安卓连接实测 (#1381)"
  echo
  echo "模拟器 API 33, 本地 wrangler 服务端; 打开后 ${WATCH_MS}ms 内反复读界面找 \`未连接\` (群页头) 或 \`离线 · \` (首页离线条), 再由主人发一条消息, ${LIVE_MS}ms 内出现在群里算实时连接; 首次打开带跳转冷启动进群, 切回前台不带参数; 实时消息用时 = logcat 里 App 群页排进这条 (\`AioaStart 群页显示\`) 减脚本发消息 (\`WsShot 发消息\`), 同一台模拟器的时钟; 界面读到用时含每次 uiautomator dump 与点掉弹层, 只作对照"
  echo
  echo "| 场景 | 离线条出现过? | 实时消息出现用时 | 界面读到用时 | 结论 |"
  echo "| --- | --- | --- | --- | --- |"
  echo "| 首次打开 (冷启动) | ${OFF[first-open]} | ${MS[first-open]} | ${UIMS[first-open]} | ${OK[first-open]} |"
  echo "| 切回前台 (后台 ${AWAY_S} 秒) | ${OFF[resume]} | ${MS[resume]} | ${UIMS[resume]} | ${OK[resume]} |"
} > "$R"
cat "$R"
[ "${OK[first-open]}" = 通过 ] && [ "${OK[resume]}" = 通过 ]
