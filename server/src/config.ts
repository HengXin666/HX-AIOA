import { ADVANCE_MODES, SETTING_ADVANCE_MODE, SETTING_DISPATCH_PAUSED, SETTING_STALL_AFTER, SETTING_LOCAL_LOST_AFTER, CTX_SETTING_ISSUER_PREFIX, CTX_SETTING_TTL, SETTING_CONNECT_FEATURED, SETTING_CONNECT_TEMPLATES, parseFeatured, parseTemplates, CTX_TTL_MAX_DAYS, ctxTtlValid, type DriveGrant, NOTIFY_ALL_SETTING, NEED_ME_TRIAGE_SETTING, parseNeedMeTriage, SETTING_AG_TREE_PREFIX, SETTING_HOME_TABS, parseAgTree, parseHomeTabs, parseRule, parseWindow, type Rule, type Settings } from "@hx-aioa/protocol";
import { randomId } from "./auth";

const KV_DRIVE_GRANTS = "drive_grants";
import { DEFAULT_TZ, KV_RULES, KV_SETTINGS, MAX_SETTING_BYTES, MAX_SETTING_KEYS, MAX_USER_RULES } from "./constants";
import { PromptStore } from "./prompts/store";
import { isValidTz } from "./rules/window";

// 用户规则与设置: 各存一个 KV 键, 改一次只写一行; 读多写少, 常驻内存
export class Config {
  private rulesCache: Rule[] | null = null;
  private settingsCache: Settings | null = null;

  // 提示词覆盖 (#313): 自己一个 KV 键, Hub 启动时 load
  readonly prompts: PromptStore;

  constructor(readonly storage: DurableObjectStorage) {
    this.prompts = new PromptStore(storage);
  }

  // 网盘授权 (#188): 一个 KV 键, 人数少, 整张表一起读写
  private grantsCache: DriveGrant[] | null = null;

  async driveGrants(): Promise<DriveGrant[]> {
    this.grantsCache ??= (await this.storage.get<DriveGrant[]>(KV_DRIVE_GRANTS)) ?? [];
    return this.grantsCache;
  }

  async saveDriveGrants(list: DriveGrant[]): Promise<void> {
    this.grantsCache = list;
    await this.storage.put(KV_DRIVE_GRANTS, list);
  }

  async rules(): Promise<Rule[]> {
    this.rulesCache ??= (await this.storage.get<Rule[]>(KV_RULES)) ?? [];
    return this.rulesCache;
  }

  private async saveRules(rules: Rule[]): Promise<void> {
    this.rulesCache = rules;
    await this.storage.put(KV_RULES, rules);
  }

  async addRule(raw: unknown): Promise<Rule | string> {
    const input = parseRule(raw);
    if (typeof input === "string") return input;
    const rules = await this.rules();
    if (rules.length >= MAX_USER_RULES) return `规则最多 ${MAX_USER_RULES} 条`;
    const rule: Rule = { ...input, id: randomId("r_", 4) };
    await this.saveRules([...rules, rule]);
    return rule;
  }

  async replaceRule(id: string, raw: unknown): Promise<Rule | string | null> {
    const input = parseRule(raw);
    if (typeof input === "string") return input;
    const rules = await this.rules();
    const i = rules.findIndex((r) => r.id === id);
    if (i < 0) return null;
    const rule: Rule = { ...input, id };
    await this.saveRules(rules.map((r, j) => (j === i ? rule : r)));
    return rule;
  }

  async deleteRule(id: string): Promise<boolean> {
    const rules = await this.rules();
    const next = rules.filter((r) => r.id !== id);
    if (next.length === rules.length) return false;
    await this.saveRules(next);
    return true;
  }

  async reorder(ids: string[]): Promise<Rule[] | string> {
    const rules = await this.rules();
    if (ids.length !== rules.length || !rules.every((r) => ids.includes(r.id))) return "ids 必须包含全部自定义规则 id";
    const next = ids.map((id) => rules.find((r) => r.id === id) as Rule);
    await this.saveRules(next);
    return next;
  }

  async settings(): Promise<Settings> {
    this.settingsCache ??= (await this.storage.get<Settings>(KV_SETTINGS)) ?? {};
    return this.settingsCache;
  }

  async tz(): Promise<string> {
    const tz = (await this.settings()).tz;
    return typeof tz === "string" && isValidTz(tz) ? tz : DEFAULT_TZ;
  }

  // 逐键合并, null 删除; 只校验服务端识别的键
  async patchSettings(raw: unknown): Promise<Settings | string> {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "设置必须是对象";
    const next: Settings = { ...(await this.settings()) };
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === null) {
        delete next[k];
        continue;
      }
      if (JSON.stringify(v).length > MAX_SETTING_BYTES) return `${k} 过大`;
      if (k === "tz" && !(typeof v === "string" && isValidTz(v))) return "tz 必须是 IANA 时区";
      if (k === "quiet") {
        const w = parseWindow(v);
        if (typeof w === "string") return `quiet: ${w}`;
      }
      if (k === "wxpusherUid" && typeof v !== "string") return "wxpusherUid 必须是字符串";
      if (k === CTX_SETTING_ISSUER_PREFIX && typeof v !== "boolean") return `${CTX_SETTING_ISSUER_PREFIX} 必须是 true 或 false`;
      if (k === CTX_SETTING_TTL && !ctxTtlValid(v)) return `${CTX_SETTING_TTL} 必须是 1 到 ${CTX_TTL_MAX_DAYS} 的整数`;
      // 接入弹窗单独展示的产品 (#589): 只存规整后的值
      if (k === SETTING_CONNECT_FEATURED) {
        const f = parseFeatured(v);
        if (typeof f === "string") return `${SETTING_CONNECT_FEATURED}: ${f}`;
        next[k] = f;
        continue;
      }
      // 接入弹窗的任务模板 (#705): 整份覆盖仓库自带的, 只存规整后的值
      if (k === SETTING_CONNECT_TEMPLATES) {
        const t = parseTemplates(v);
        if (typeof t === "string") return `${SETTING_CONNECT_TEMPLATES}: ${t}`;
        next[k] = t;
        continue;
      }
      // 推进器与急停 (#2424)
      if (k === SETTING_DISPATCH_PAUSED && typeof v !== "boolean") return `${SETTING_DISPATCH_PAUSED} 必须是 true 或 false`;
      if (k === SETTING_ADVANCE_MODE && !(ADVANCE_MODES as readonly unknown[]).includes(v)) return `${SETTING_ADVANCE_MODE} 只能是 ${ADVANCE_MODES.join(" / ")}`;
      if (k === SETTING_STALL_AFTER && !(Number.isInteger(v) && (v as number) > 1)) return `${SETTING_STALL_AFTER} 必须是大于 1 的整数`;
      if (k === SETTING_LOCAL_LOST_AFTER && !(Number.isInteger(v) && (v as number) > 0)) return `${SETTING_LOCAL_LOST_AFTER} 必须是正整数 (毫秒)`; // 本地 Agent 失联阈值, 没配是影子
      if (k === NOTIFY_ALL_SETTING && typeof v !== "boolean") return `${NOTIFY_ALL_SETTING} 必须是 true 或 false`;
      // 需要我的分诊 (#2426): 一端处理掉, 经 settings 帧另一端同步消失; 只存规整后的值
      if (k === NEED_ME_TRIAGE_SETTING) {
        const t = parseNeedMeTriage(v);
        if (!t.ok) return `${NEED_ME_TRIAGE_SETTING}: ${t.error}`;
        next[k] = t.value;
        continue;
      }
      // 首页标签的顺序与置顶 (#139): 只存规整后的值
      if (k === SETTING_HOME_TABS) {
        const h = parseHomeTabs(v);
        if (typeof h === "string") return `homeTabs: ${h}`;
        next[k] = h;
        continue;
      }
      // Agent GUI 左栏文件夹树 (#126): 每台主机一个键, 只存规整后的值
      if (k.startsWith(SETTING_AG_TREE_PREFIX)) {
        const t = k.length > SETTING_AG_TREE_PREFIX.length ? parseAgTree(v) : "缺主机名";
        if (typeof t === "string") return `${k}: ${t}`;
        next[k] = t;
        continue;
      }
      next[k] = v;
    }
    if (Object.keys(next).length > MAX_SETTING_KEYS) return `设置最多 ${MAX_SETTING_KEYS} 个键`;
    this.settingsCache = next;
    await this.storage.put(KV_SETTINGS, next);
    return next;
  }

  /** 群 id 迁移 (#201): 规则的 when.channels 与设置里存群列表的键 (域, 标签) 换成新 id; to 返回 undefined 的不动。 */
  async mapChannels(to: (ch: string) => string | undefined, keys: string[]): Promise<void> {
    const swap = (v: unknown): unknown => (typeof v === "string" ? (to(v) ?? v) : Array.isArray(v) ? v.map(swap) : v);
    // 群列表是字符串数组 (域的 groups, 标签的值); 域名, 标签名这些单个字符串不动
    const list = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
    const deep = (v: unknown): unknown => (Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, list(x) ? swap(x) : deep(x)])) : v);
    const rules = (await this.rules()).map((r) => (r.when.channels ? { ...r, when: { ...r.when, channels: r.when.channels.map((c) => to(c) ?? c) } } : r));
    await this.saveRules(rules);
    const s = await this.settings();
    const next: Settings = { ...s };
    for (const k of keys) if (next[k] !== undefined) next[k] = deep(next[k]);
    this.settingsCache = next;
    await this.storage.put(KV_SETTINGS, next);
  }
}
