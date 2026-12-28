import { MAIL_EDGE_KEY, MAIL_FWD_HEADER, categoryOf, domainOf, parseMailRules, rulesHit, vendorOf, type MailInfo, type MailInput, type MailRule } from "@hx-aioa/protocol";
import { CONF_T, FWD_T } from "./d1";

// Worker 收信时按规则把原信转到已验证的邮箱 (#2284): 在 Hub 之前, 没有 core, 不经切点; 规则快照由邮件插件写在 D1 设置的 edge 键
// forward() 在 postal-mime 读完 message.raw 之后仍可用 (CF 文档示例与实测), 所以解析在前, 转发在后
const TTL_MS = 60_000;
const DEDUPE_PREFIX = "edge:";
let cache: { at: number; rules: MailRule[] } | null = null;

export const resetEdgeCache = (): void => void (cache = null);

async function edgeRules(db: D1Database, now: number): Promise<MailRule[]> {
  if (cache && now - cache.at < TTL_MS) return cache.rules;
  let rules: MailRule[] = [];
  try {
    const v = await db.prepare(`SELECT v FROM ${CONF_T} WHERE k = ?`).bind(MAIL_EDGE_KEY).first<string>("v");
    const p = v ? parseMailRules(JSON.parse(v)) : [];
    rules = typeof p === "string" ? [] : p;
  } catch (e) {
    console.warn("读邮件转发规则失败:", String(e));
  }
  cache = { at: now, rules };
  return rules;
}

// CF 重投同一封信时不再转: 按收件地址 + Message-ID 占一行
async function claim(db: D1Database, key: string, now: number): Promise<boolean> {
  const r = await db.prepare(`INSERT OR IGNORE INTO ${FWD_T} (dedupe, ts) VALUES (?, ?)`).bind(key, now).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** 收信时转邮箱, 返回转出的封数; 冒充的, 已转过的 (带防环头), 目标在本路由域名上的都不转; 出错只记日志, 不抛 (抛了 CF 会重投)。 */
export async function forwardEdge(db: D1Database | undefined, msg: ForwardableEmailMessage, input: MailInput, now = Date.now()): Promise<number> {
  try {
    if (!db || input.spoof || msg.headers.has(MAIL_FWD_HEADER)) return 0;
    const rules = await edgeRules(db, now);
    if (!rules.length) return 0;
    const from = input.from.trim().toLowerCase();
    const rcpt = (input.rcpt ?? msg.to).trim().toLowerCase();
    const mail: MailInfo = { from, to: input.to, rcpt, vendor: vendorOf(from), category: categoryOf(from), via: "cf" };
    const own = domainOf(msg.to.toLowerCase());
    const hits = rulesHit(rules, mail, input.subject ?? "").flatMap((r) => ("email" in r.target ? [r.target.email] : []));
    const addrs = [...new Set(hits)].filter((a) => domainOf(a) !== own && a !== mail.to && a !== rcpt);
    if (!addrs.length) return 0;
    if (input.messageId && !(await claim(db, `${DEDUPE_PREFIX}${rcpt}:${input.messageId}`, now))) return 0;
    let n = 0;
    for (const a of addrs) {
      await msg.forward(a, new Headers({ [MAIL_FWD_HEADER]: "1" })).then(
        () => n++,
        (e: unknown) => console.warn("邮件转发失败:", a, String(e)),
      );
    }
    return n;
  } catch (e) {
    console.warn("邮件转发出错:", String(e));
    return 0;
  }
}
