#!/bin/sh
# HX-AIOA 探针一行安装 (命令由 App "资源 → 添加主机" 生成):
#   curl -fsSL -A hx-aioa-agent/1 <服务端>/install.sh | sh -s -- --server <服务端> --key <key> --name <名字> [--shell] [--agent] [--agent-listen <地址:端口>]
#   --agent-listen: Agent GUI 直连监听地址, 默认 127.0.0.1:7841; 0.0.0.0:7841 开局域网 (隐含 --agent)
# 已装主机开启 Agent: 用安装时的同一用户运行 curl -fsSL -A hx-aioa-agent/1 <服务端>/install.sh | sh -s -- --agent (沿用已装配置)
# 卸载: 同一条命令把参数换成 --uninstall
# 交互: 有终端时会问 (root 安装要确认, Node 不够新时选怎么装); --yes 不问, 按默认 (root 照装, Node 只给探针下载)。
#   没有终端 (如 ssh host '命令') 又不带 --yes 时: root 拒绝安装, Node 按默认处理
# 平台: Linux 用 systemd (没有就 nohup 后台), macOS 用 launchd (普通用户 ~/Library/LaunchAgents, root /Library/LaunchDaemons);
#   Node: 系统没有 22+ 时自动下载官方 Node 22 到探针目录 (AIOA_NODE_MIRROR 可换镜像), 不动系统的 node
#   Windows 用 install.ps1 (PowerShell): irm <服务端>/install.ps1 -UserAgent hx-aioa-agent/1 | iex 之前先设 $env:AIOA_ARGS, 见 install.ps1 头注释
set -eu
UA="hx-aioa-agent/1"
UNIT="hx-aioa-probe"
LABEL="com.hx-aioa.probe"
OS=$(uname -s)
SERVER=""
KEY=""
NAME=""
SHELL_ON=0
AGENT_ON=0
AGENT_LISTEN=""
UNINSTALL=0
YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER=$2; shift 2 ;;
    --key) KEY=$2; shift 2 ;;
    --name) NAME=$2; shift 2 ;;
    --shell) SHELL_ON=1; shift ;;
    --agent) AGENT_ON=1; shift ;;
    --agent-listen) AGENT_LISTEN=$2; AGENT_ON=1; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    --yes | -y) YES=1; shift ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

case "$OS" in
  MINGW* | MSYS* | CYGWIN*) echo "Windows 请用 PowerShell 安装: App 里 添加主机 选 Windows, 复制 install.ps1 那条命令" >&2; exit 1 ;;
esac
if [ "$OS" = Darwin ]; then
  # launchd: root 装成系统守护 (开机即起), 普通用户装成登录项 (登录后起); plist 只放路径, key 仍在 600 的 env 里
  if [ "$(id -u)" = 0 ]; then
    DIR=/opt/$UNIT
    UNIT_DIR=/Library/LaunchDaemons
    DOMAIN=system
  else
    DIR=${XDG_DATA_HOME:-$HOME/.local/share}/$UNIT
    UNIT_DIR=$HOME/Library/LaunchAgents
    DOMAIN=gui/$(id -u)
  fi
  PLIST=$UNIT_DIR/$LABEL.plist
elif [ "$(id -u)" = 0 ]; then
  DIR=/opt/$UNIT
  UNIT_DIR=/etc/systemd/system
  SC="systemctl"
  TARGET=multi-user.target
else
  DIR=${XDG_DATA_HOME:-$HOME/.local/share}/$UNIT
  UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  SC="systemctl --user"
  TARGET=default.target
fi

if [ "$UNINSTALL" = 1 ]; then
  if [ "$OS" = Darwin ]; then
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
  else
    $SC disable --now "$UNIT" 2>/dev/null || true
    rm -f "$UNIT_DIR/$UNIT.service"
  fi
  command -v pkill >/dev/null 2>&1 && pkill -f "$DIR/probe.mjs" 2>/dev/null || true
  rm -rf "$DIR"
  echo "已卸载。记得在 App 里删掉这台主机 (主机卡片右键, 或详情里的删除主机)。"
  exit 0
fi

# 已装主机补开 Agent (#126): 不带 --key 时沿用已装的 env (server, key, 名字, 终端, 监听地址), 其它自定义变量原样保留
EXTRA=""
if [ -z "$KEY" ] && [ -f "$DIR/env" ]; then
  envget() { sed -n "s/^$1=//p" "$DIR/env" | tail -n 1; }
  [ -n "$SERVER" ] || SERVER=$(envget AIOA_SERVER)
  KEY=$(envget AIOA_TOKEN)
  [ -n "$NAME" ] || NAME=$(envget AIOA_SUBJECT)
  [ "$(envget AIOA_SHELL)" = 1 ] && SHELL_ON=1
  [ "$(envget AIOA_AGENT)" = 1 ] && AGENT_ON=1
  [ -n "$AGENT_LISTEN" ] || AGENT_LISTEN=$(envget AIOA_AGENT_LISTEN)
  EXTRA=$(grep -v -E '^AIOA_(SERVER|TOKEN|SUBJECT|SHELL|AGENT|AGENT_LISTEN)=' "$DIR/env" || true)
  echo "沿用已装配置: $NAME ($SERVER)"
fi
case "$SERVER" in https://*) ;; *) echo "--server 必须是 https 地址" >&2; exit 1 ;; esac
[ -n "$KEY" ] && [ -n "$NAME" ] || { echo "需要 --key 和 --name (已装过的主机可只给 --agent)" >&2; exit 1; }
if [ -n "$AGENT_LISTEN" ]; then
  case "$AGENT_LISTEN" in *:[0-9]*) ;; *) echo "--agent-listen 需要 地址:端口, 如 0.0.0.0:7841" >&2; exit 1 ;; esac
  case "$AGENT_LISTEN" in *[!0-9A-Za-z.:\[\]-]*) echo "--agent-listen 含非法字符" >&2; exit 1 ;; esac
fi
# 交互走 /dev/tty: curl | sh 时标准输入是脚本本身, 不能 read
HAS_TTY=0
[ "$YES" != 1 ] && (true </dev/tty) 2>/dev/null && HAS_TTY=1
ask() {
  printf '%s' "$1" >/dev/tty
  ans=""
  read -r ans </dev/tty || ans=""
}
if [ "$(id -u)" = 0 ] && [ "$YES" != 1 ]; then
  if [ "$HAS_TTY" != 1 ]; then
    echo "正在以 root 安装, 但没有终端可以确认。确定要以 root 安装请加 --yes; 更安全的做法是用普通用户安装。" >&2
    exit 1
  fi
  echo "注意: 正在以 root 身份安装。探针会以 root 运行$([ "$SHELL_ON" = 1 ] && echo ", 打开的终端也是 root 权限")。"
  echo "更安全的做法: 切到普通用户 (如 su - <用户>) 再执行同一条命令。"
  ask "确定以 root 安装吗? [y/N] "
  case "$ans" in y | Y | yes | YES) ;; *) echo "已取消, 什么都没改。"; exit 0 ;; esac
fi

mkdir -p "$DIR" "$UNIT_DIR"
# Node 22+: 系统里的够新就用; 没有或太旧就下载官方 Node 22 到探针目录 (只给探针用, 不动系统的 node),
# 校验 SHASUMS256 后解压。国内可设 AIOA_NODE_MIRROR=https://npmmirror.com/mirrors/node
node_ok() { [ -x "$1" ] && "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; }
sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
fetch_node() {
  case "$OS" in Linux) nos=linux ;; Darwin) nos=darwin ;; *) echo "不支持自动安装 Node 的系统: $OS, 请自行安装 Node 22+" >&2; return 1 ;; esac
  [ -f /etc/alpine-release ] && { echo "Alpine (musl) 没有官方 Node 构建, 请用 apk add nodejs 装 22+ 后重试" >&2; return 1; }
  case "$(uname -m)" in
    x86_64 | amd64) narch=x64 ;;
    aarch64 | arm64) narch=arm64 ;;
    armv7l) narch=armv7l ;;
    ppc64le) narch=ppc64le ;;
    s390x) narch=s390x ;;
    *) echo "不支持自动安装 Node 的架构: $(uname -m), 请自行安装 Node 22+" >&2; return 1 ;;
  esac
  base="${AIOA_NODE_MIRROR:-https://nodejs.org/dist}/latest-v22.x"
  sums=$(curl -fsSL "$base/SHASUMS256.txt") || { echo "取不到 Node 版本列表: $base" >&2; return 1; }
  line=$(printf '%s\n' "$sums" | grep " node-v22\.[0-9.]*-$nos-$narch\.tar\.gz\$" | head -n 1)
  [ -n "$line" ] || { echo "没有 $nos-$narch 的 Node 22 构建" >&2; return 1; }
  want=${line%% *}
  file=${line##* }
  echo "系统 Node 不满足 22+, 下载 ${file%.tar.gz} 到 $DIR/node (只给探针用)"
  # 调用方用 || 接住失败, set -e 在这里不生效, 每步都要自己判
  curl -fSL --progress-bar "$base/$file" -o "$DIR/node.tgz.new" || { echo "下载 Node 失败" >&2; return 1; }
  [ "$(sha256_of "$DIR/node.tgz.new")" = "$want" ] || { rm -f "$DIR/node.tgz.new"; echo "Node 安装包校验失败" >&2; return 1; }
  rm -rf "$DIR/node.new"
  mkdir -p "$DIR/node.new" && tar -xzf "$DIR/node.tgz.new" -C "$DIR/node.new" --strip-components=1 || { rm -rf "$DIR/node.new" "$DIR/node.tgz.new"; echo "解压 Node 失败 (需要 tar 与 gzip)" >&2; return 1; }
  rm -f "$DIR/node.tgz.new"
  rm -rf "$DIR/node"
  mv "$DIR/node.new" "$DIR/node" || return 1
}
# 用系统包管理器把系统 Node 升到 22 (要 root): Debian / Ubuntu / RHEL 系走 NodeSource, macOS 走 Homebrew
sys_pkg() {
  if [ "$OS" = Darwin ]; then
    command -v brew >/dev/null 2>&1 && [ "$(id -u)" != 0 ] && echo brew
  elif [ "$(id -u)" = 0 ]; then
    if command -v apt-get >/dev/null 2>&1; then echo apt
    elif command -v dnf >/dev/null 2>&1; then echo dnf
    elif command -v yum >/dev/null 2>&1; then echo yum
    fi
  fi
}
upgrade_system_node() {
  case "$1" in
    apt) curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs ;;
    dnf | yum) curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - && "$1" install -y nodejs ;;
    brew) brew install node@22 && brew link --overwrite --force node@22 ;;
  esac
}
NODE=$(command -v node 2>/dev/null || true)
if ! node_ok "$NODE"; then
  if node_ok "$DIR/node/bin/node"; then
    NODE="$DIR/node/bin/node"
  else
    HAVE=$([ -n "$NODE" ] && "$NODE" -v 2>/dev/null || echo "没有")
    PKG=$(sys_pkg || true)
    CHOICE=1
    if [ "$HAS_TTY" = 1 ]; then
      echo "探针需要 Node.js 22+, 系统里的是: $HAVE"
      echo "  1) 下载官方 Node 22 到探针目录, 只给探针用, 不动系统 (推荐)"
      [ -n "$PKG" ] && echo "  2) 把系统 Node 升级到 22 ($PKG, 会影响本机其它用 node 的程序)"
      echo "  0) 退出, 我自己装"
      ask "选择 [1]: "
      CHOICE=${ans:-1}
    else
      echo "系统 Node 是 $HAVE, 不满足 22+, 按默认下载官方 Node 22 到探针目录"
    fi
    case "$CHOICE" in
      0) echo "已退出。装好 Node 22+ 后重新执行同一条命令即可。"; exit 0 ;;
      2)
        [ -n "$PKG" ] || { echo "没有可用的包管理器 (或不是 root), 请选 1" >&2; exit 1; }
        upgrade_system_node "$PKG" || { echo "升级系统 Node 失败, 可改选 1 重新执行" >&2; exit 1; }
        hash -r 2>/dev/null || true
        NODE=$(command -v node 2>/dev/null || true)
        node_ok "$NODE" || { echo "升级后系统 Node 仍不满足 22+ ($("$NODE" -v 2>/dev/null)), 可改选 1 重新执行" >&2; exit 1; }
        echo "系统 Node 已是 $("$NODE" -v)"
        ;;
      1)
        fetch_node || exit 1
        NODE="$DIR/node/bin/node"
        node_ok "$NODE" || { echo "下载的 Node 跑不起来 (系统 glibc 可能太旧), 请自行安装 Node 22+" >&2; exit 1; }
        ;;
      *) echo "无效的选择: $CHOICE" >&2; exit 1 ;;
    esac
  fi
fi
if [ "$SHELL_ON" = 1 ]; then
  command -v python3 >/dev/null 2>&1 || { echo "终端需要 python3" >&2; exit 1; }
fi

FILES="probe.mjs probe-link.mjs probe-update.mjs probe-state.mjs probe-alert.mjs probe-term.mjs probe-term-ring.mjs probe-fs.mjs probe-docker.mjs probe-docker-compose.mjs"
# Agent GUI (#126): 直连代理拆成几个模块, 只在 --agent 时下载
[ "$AGENT_ON" = 1 ] && FILES="$FILES probe-agent.mjs probe-agent-acp.mjs probe-agent-acp2.mjs probe-agent-api.mjs probe-agent-card.mjs probe-agent-ckpt.mjs probe-agent-const.mjs probe-agent-git.mjs probe-agent-handoff.mjs probe-agent-hx.mjs probe-agent-index.mjs probe-agent-media.mjs probe-agent-opts.mjs probe-agent-orch.mjs probe-agent-orch-mcp.mjs probe-agent-platform.mjs probe-agent-prompts.mjs probe-agent-prompts-default.mjs probe-agent-queue.mjs probe-agent-runtime.mjs probe-agent-search.mjs probe-agent-session.mjs probe-agent-store.mjs probe-agent-load.mjs probe-agent-pr.mjs probe-agent-issue.mjs probe-agent-workflow.mjs probe-agent-workflow-def.mjs probe-agent-workflow-run.mjs probe-agent-workflow-wire.mjs probe-agent-workflow-edit.mjs probe-agent-preview.mjs probe-agent-wtgc.mjs probe-agent-scripts.mjs probe-agent-term.mjs probe-agent-worktree.mjs probe-agent-ws.mjs"
# 平台层 (#126 跨平台): Agent 模块都引用它; 只开终端时 probe-term.mjs 也用它选 PTY 后端
[ "$AGENT_ON" != 1 ] && [ "$SHELL_ON" = 1 ] && FILES="$FILES probe-agent-platform.mjs"
for f in $FILES; do
  curl -fsSL -A "$UA" "$SERVER/$f" -o "$DIR/$f.new"
  mv "$DIR/$f.new" "$DIR/$f"
done
# 配置里有 key, 只给自己读
umask 077
cat > "$DIR/env" <<CONF
AIOA_SERVER=$SERVER
AIOA_TOKEN=$KEY
AIOA_SUBJECT=$NAME
AIOA_SHELL=$SHELL_ON
AIOA_AGENT=$AGENT_ON
CONF
[ -n "$AGENT_LISTEN" ] && echo "AIOA_AGENT_LISTEN=$AGENT_LISTEN" >> "$DIR/env"
[ -n "$EXTRA" ] && printf '%s\n' "$EXTRA" >> "$DIR/env"
chmod 600 "$DIR/env"

# 从非登录 shell (ssh 命令, 远程执行) 安装时补上用户会话的环境, 否则会误判成没有 systemd
if [ "$(id -u)" != 0 ] && [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$(id -u)" ]; then
  XDG_RUNTIME_DIR="/run/user/$(id -u)"
  export XDG_RUNTIME_DIR
fi
xml_esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
if [ "$OS" = Darwin ]; then
  # launchd 不读 env 文件: 用 run.sh 读入再 exec node; AIOA_SUPERVISED=1 让远程更新后交给 KeepAlive 拉起
  cat > "$DIR/run.sh" <<RUN
#!/bin/sh
set -a; . "$DIR/env"; set +a
export AIOA_SUPERVISED=1
exec "$NODE" "$DIR/probe.mjs"
RUN
  chmod 700 "$DIR/run.sh"
  # launchd 给的 PATH 只有系统目录: 补上 node 所在目录与 Homebrew, Agent CLI 再由探针按登录 shell 补全
  LPATH="$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  umask 022
  cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>$(xml_esc "$DIR/run.sh")</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(xml_esc "$LPATH")</string></dict>
  <key>WorkingDirectory</key><string>$(xml_esc "$DIR")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml_esc "$DIR/probe.log")</string>
  <key>StandardErrorPath</key><string>$(xml_esc "$DIR/probe.log")</string>
</dict>
</plist>
PL
  # 重装: 先卸下旧的 (含 nohup 起的), 再 enable (清掉持久的 disable) 和 bootstrap; ssh 里没有图形会话时退到 user 域, 再退到老的 load -w
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  command -v pkill >/dev/null 2>&1 && pkill -f "$DIR/probe.mjs" 2>/dev/null || true
  launchctl enable "$DOMAIN/$LABEL" 2>/dev/null || true
  if launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null; then
    echo "已安装并启动: $LABEL (launchctl print $DOMAIN/$LABEL 查看, 日志 $DIR/probe.log)"
  elif [ "$DOMAIN" != system ] && launchctl bootstrap "user/$(id -u)" "$PLIST" 2>/dev/null; then
    echo "已安装并启动 (user 域, 没有图形会话): $LABEL, 日志 $DIR/probe.log"
  else
    launchctl load -w "$PLIST"
    echo "已安装并启动: $LABEL (launchctl load), 日志 $DIR/probe.log"
  fi
  [ "$DOMAIN" != system ] && echo "普通用户安装: 登录后自动运行; 要开机即起 (不登录) 请用 sudo 安装。"
elif command -v systemctl >/dev/null 2>&1 && $SC show-environment >/dev/null 2>&1; then
  cat > "$UNIT_DIR/$UNIT.service" <<SVC
[Unit]
Description=HX-AIOA 探针 ($NAME)
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=$DIR/env
ExecStart=$NODE $DIR/probe.mjs
WorkingDirectory=$DIR
Restart=always
RestartSec=5

[Install]
WantedBy=$TARGET
SVC
  $SC daemon-reload
  $SC enable --now "$UNIT"
  $SC restart "$UNIT"
  echo "已安装并启动: $UNIT ($SC status $UNIT 查看)"
  [ "$(id -u)" != 0 ] && echo "普通用户安装: 执行 loginctl enable-linger $(id -un) 让探针在退出登录后继续运行。"
else
  # 没有 systemd: 后台运行, 重启后需要再执行一次
  set -a
  # shellcheck disable=SC1091
  . "$DIR/env"
  set +a
  # 重装 (如补开 Agent) 时先停掉上一次后台跑的探针, 免得两个同时连
  command -v pkill >/dev/null 2>&1 && pkill -f "$DIR/probe.mjs" 2>/dev/null || true
  nohup "$NODE" "$DIR/probe.mjs" >"$DIR/probe.log" 2>&1 &
  echo "没有 systemd, 已在后台运行 (日志 $DIR/probe.log), 开机自启请自行配置。"
fi
exit 0
