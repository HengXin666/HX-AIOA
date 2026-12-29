// 跳转目标 (#214): 通知, 推送, 消息里的 "点开去哪", 两端同一形状; Web 用 navHref 得到站内 hash, 安卓按 to 分派
export type NavTarget =
  | { to: "chat"; channel: string; seq?: number }
  | { to: "plugin"; plugin: string; path?: string[] }
  | { to: "agent-gui"; host: string; session: string }
  // 资源页 (#/res/<段...>, 如主机详情 hosts/<探针名>/disk)
  | { to: "res"; path: string[] }
  | { to: "url"; url: string };

export const NAV_MAX_SEGS = 8;
export const NAV_SEG_MAX = 256;
export const NAV_URL_MAX = 2048;
const HASH = "/#/";
const PLUGINS = "plugins";
const GUI = ["agent", "gui"];
const CHAT = "c";
const RES = "res";
const PLUGIN_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const seg = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= NAV_SEG_MAX;
const httpsUrl = (v: unknown): v is string => {
  if (typeof v !== "string" || v.length > NAV_URL_MAX) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

/** 校验并规整一个跳转目标; 不合法返回 null (多余字段丢掉)。 */
export function parseNavTarget(raw: unknown): NavTarget | null {
  if (!isObj(raw)) return null;
  switch (raw.to) {
    case "chat": {
      if (!seg(raw.channel)) return null;
      if (raw.seq === undefined) return { to: "chat", channel: raw.channel };
      return typeof raw.seq === "number" && Number.isSafeInteger(raw.seq) && raw.seq >= 0 ? { to: "chat", channel: raw.channel, seq: raw.seq } : null;
    }
    case "plugin": {
      if (typeof raw.plugin !== "string" || !PLUGIN_ID.test(raw.plugin)) return null;
      if (raw.path === undefined) return { to: "plugin", plugin: raw.plugin };
      if (!Array.isArray(raw.path) || raw.path.length > NAV_MAX_SEGS || !raw.path.every(seg)) return null;
      return raw.path.length ? { to: "plugin", plugin: raw.plugin, path: [...raw.path] } : { to: "plugin", plugin: raw.plugin };
    }
    case "agent-gui":
      return seg(raw.host) && seg(raw.session) ? { to: "agent-gui", host: raw.host, session: raw.session } : null;
    case RES:
      return Array.isArray(raw.path) && raw.path.length > 0 && raw.path.length <= NAV_MAX_SEGS && raw.path.every(seg) ? { to: RES, path: [...raw.path] } : null;
    case "url":
      return httpsUrl(raw.url) ? { to: "url", url: raw.url } : null;
    default:
      return null;
  }
}

/** 目标 -> Web 地址: 站内是 "/#/..." (段都编码), url 原样; 不合法返回 ""。 */
export function navHref(t: NavTarget): string {
  const ok = parseNavTarget(t);
  if (!ok) return "";
  switch (ok.to) {
    case "chat":
      return `${HASH}${CHAT}/${enc(ok.channel)}${ok.seq !== undefined ? `/${ok.seq}` : ""}`;
    case "plugin":
      return `${HASH}${PLUGINS}/${[ok.plugin, ...(ok.path ?? [])].map(enc).join("/")}`;
    case "agent-gui":
      return `${HASH}${GUI.join("/")}/${enc(ok.host)}/${enc(ok.session)}`;
    case RES:
      return `${HASH}${[RES, ...ok.path].map(enc).join("/")}`;
    case "url":
      return ok.url;
  }
}

/** navHref 的反解: 认 "/#/..." "#/..." 与 https 地址; 认不出返回 null。 */
export function parseNavHref(href: string): NavTarget | null {
  if (/^https:/i.test(href)) return parseNavTarget({ to: "url", url: href });
  const m = /^\/?#\/(.*)$/.exec(href);
  if (!m) return null;
  let segs: string[];
  try {
    segs = m[1]!.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [head, ...rest] = segs;
  if (head === CHAT && rest.length >= 1 && rest.length <= 2) {
    const seq = rest[1] !== undefined ? Number(rest[1]) : undefined;
    return parseNavTarget(seq === undefined ? { to: "chat", channel: rest[0] } : { to: "chat", channel: rest[0], seq });
  }
  if (head === PLUGINS && rest.length >= 1) return parseNavTarget({ to: "plugin", plugin: rest[0], ...(rest.length > 1 ? { path: rest.slice(1) } : {}) });
  if (head === RES && rest.length >= 1) return parseNavTarget({ to: RES, path: rest });
  if (head === GUI[0] && rest[0] === GUI[1] && rest.length === 3) return parseNavTarget({ to: "agent-gui", host: rest[1], session: rest[2] });
  return null;
}
