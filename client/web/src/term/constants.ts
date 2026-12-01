// 终端页 (#126) 的常量: 存储键, 字体, 重连, 文案
export const STORAGE_TABS = "aioa.term.tabs";
export const STORAGE_FONT_SIZE = "aioa.term.fontSize";
export const STORAGE_TREE = "aioa.term.tree";
export const STORAGE_DK = "aioa.docker.sessions";

// 字体: 与主人本机 Konsole / VS Code 终端同款; 静态资源在 public/term/fonts (懒加载, 不进主包), 安卓下一轮复用同一份
export const TERM_FONT_NAME = "JetBrainsMono Nerd Font Mono";
export const TERM_FONT_FILES = { regular: "/term/fonts/JetBrainsMonoNerdFontMono-Regular.woff2", bold: "/term/fonts/JetBrainsMonoNerdFontMono-Bold.woff2" } as const;
export const TERM_FONT_FAMILY = `'${TERM_FONT_NAME}', 'JetBrains Mono', 'Sarasa Mono SC', 'Noto Sans Mono CJK SC', 'Source Han Mono SC', 'PingFang SC', 'Microsoft YaHei UI', monospace`;
export const TERM_FONT_SIZE = { base: 14, min: 9, max: 28 } as const;
export const TERM_SCROLLBACK = 10_000;

// 图标: vscode-icons 子集 + 映射 (tools/gen_term_assets.py 生成)
export const ICON_BASE = "/term/icons/";
export const ICON_MAP = `${ICON_BASE}map.json`;

// 重连: 链路本身由 core/link 负责 (指数退避 + 心跳); 这里只管主机暂时不在时重试接回
export const ATTACH_RETRY_MIN_MS = 1_000;
export const ATTACH_RETRY_MAX_MS = 15_000;
export const ATTACH_TIMEOUT_MS = 10_000;
export const ACK_EVERY_MS = 250;
// 断开超过这么久不再重试 (与探针默认的保留时长一致)
export const GIVE_UP_MS = 30 * 60_000;
// 断线时排队的输入上限, 超过就丢最早的
export const QUEUE_MAX = 64 * 1024;

export const FS_REQ_TIMEOUT_MS = 20_000;
export const SPEED_WINDOW_MS = 2_000;

export const TXT_RECONNECTING = "重连中";
export const TXT_TRUNC = "断线期间输出过多, 只补回了最近 1 MB";
export const TXT_NO_HOST = "没有开了终端的在线主机";
export const TXT_OLD_PROBE = "探针版本太旧, 不支持断线接回, 请在主机页更新探针";
