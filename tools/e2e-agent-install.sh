#!/bin/sh
# 安装脚本模拟安装 (macOS / Linux, CI: .github/workflows/agent-xplat.yml): sh tools/e2e-agent-install.sh
# 不连服务端, 不真注册系统服务: HOME 指到临时目录 (装到 ~/.local/share/hx-aioa-probe 的临时版),
# PATH 前面放桩: curl 从仓库拷文件, launchctl / systemctl / loginctl / pkill 只记下调用
# 验证: 文件齐 (按 install.sh 的 FILES 下载后 node 能整套 import), env 权限 600, launchd plist / systemd 单元内容, 补开 Agent 沿用配置, 卸载
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
LOG="$T/calls.log"
STUB="$T/stub"
SERVER="https://xplat.invalid"
KEY="k_xplat_test"
FAIL=0
mkdir -p "$STUB" "$T/home"
: > "$LOG"

ok() { echo "通过: $1"; }
bad() { echo "失败: $1"; FAIL=1; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

cat > "$STUB/curl" <<EOF
#!/bin/sh
out=""; url=""
while [ \$# -gt 0 ]; do
  case "\$1" in
    -o | -A) [ "\$1" = -o ] && out=\$2; shift 2 ;;
    -*) shift ;;
    *) url=\$1; shift ;;
  esac
done
f=\${url##*/}
echo "curl \$f" >> "$LOG"
src="$ROOT/tools/\$f"
[ -f "\$src" ] || src="$ROOT/server/public/\$f"
cp "\$src" "\$out"
EOF
for c in launchctl systemctl loginctl pkill; do
  printf '#!/bin/sh\necho "%s $*" >> "%s"\nexit 0\n' "$c" "$LOG" > "$STUB/$c"
done
chmod +x "$STUB"/*

run() {
  env -u XDG_DATA_HOME -u XDG_CONFIG_HOME HOME="$T/home" PATH="$STUB:$PATH" sh "$ROOT/server/public/install.sh" "$@"
}

DIR="$T/home/.local/share/hx-aioa-probe"
OS=$(uname -s)
echo "平台 $OS, 临时目录 $T"
run --server "$SERVER" --key "$KEY" --name xplat --agent

# install.sh 的 Agent 文件清单: 都下载了, 且整套能 import (漏一个文件这里就会报找不到模块)
FILES=$(sed -n 's/.*AGENT_ON" = 1 ] && FILES="\$FILES \(.*\)"$/\1/p' "$ROOT/server/public/install.sh")
check "解析出 Agent 文件清单" '[ -n "$FILES" ]'
missing=""
for f in probe.mjs probe-term.mjs $FILES; do [ -f "$DIR/$f" ] || missing="$missing $f"; done
check "文件都下载了${missing:+ (缺$missing)}" '[ -z "$missing" ]'
check "下载的模块整套能 import" 'node -e "Promise.all([\"probe-agent.mjs\",\"probe-term.mjs\"].map((f)=>import(require(\"node:url\").pathToFileURL(require(\"node:path\").join(process.argv[1],f)).href))).then(()=>process.exit(0),(e)=>{console.error(e);process.exit(1)})" "$DIR"'
check "probe.mjs 语法" 'node --check "$DIR/probe.mjs"'
check "env 只给自己读写 (600)" '[ -n "$(find "$DIR/env" -perm 600)" ]'
check "env 带 key 与 Agent 开关" 'grep -qx "AIOA_TOKEN=$KEY" "$DIR/env" && grep -qx "AIOA_AGENT=1" "$DIR/env"'

if [ "$OS" = Darwin ]; then
  PLIST="$T/home/Library/LaunchAgents/com.hx-aioa.probe.plist"
  check "launchd plist 生成且合法" '[ -f "$PLIST" ] && plutil -lint "$PLIST" >/dev/null'
  check "plist: KeepAlive 与 run.sh" 'grep -q "<key>KeepAlive</key><true/>" "$PLIST" && grep -q "$DIR/run.sh" "$PLIST"'
  check "run.sh 读 env, 设 AIOA_SUPERVISED" 'grep -q "AIOA_SUPERVISED=1" "$DIR/run.sh" && sh -n "$DIR/run.sh"'
  check "launchctl bootstrap gui/<uid> (模拟)" 'grep -q "^launchctl bootstrap gui/$(id -u) $PLIST" "$LOG"'
else
  UNITF="$T/home/.config/systemd/user/hx-aioa-probe.service"
  check "systemd 用户单元生成" '[ -f "$UNITF" ] && grep -q "EnvironmentFile=$DIR/env" "$UNITF"'
  check "systemctl --user enable --now (模拟)" 'grep -q "^systemctl --user enable --now hx-aioa-probe" "$LOG"'
fi

# 真机拉起: 用装好的文件与 env 真起一次探针 (服务端不可达, Agent 数据放临时目录), 直连端口能连上, 几秒内不退出
check "真机拉起探针" "node \"$ROOT/tools/e2e-agent-launch.mjs\" \"$DIR\""

# 已装主机补开 Agent: 不带 --key, 沿用已装配置, 自定义变量保留
echo "AIOA_CUSTOM=1" >> "$DIR/env"
run --agent
check "补开 Agent 沿用 key 与自定义变量" 'grep -qx "AIOA_TOKEN=$KEY" "$DIR/env" && grep -qx "AIOA_CUSTOM=1" "$DIR/env"'

run --uninstall
check "卸载删掉探针目录" '[ ! -d "$DIR" ]'
if [ "$OS" = Darwin ]; then check "卸载删掉 plist" '[ ! -f "$PLIST" ]'; fi

echo "--- 模拟的系统调用 ---"
cat "$LOG"
rm -rf "$T"
exit "$FAIL"
