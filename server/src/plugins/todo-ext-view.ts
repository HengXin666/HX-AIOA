import { TODO_PLUGIN, pluginChannel, type ExtKeyCreated, type ExtKeyInfo, type PluginView, type ViewNode, type ViewReply, type ViewRow } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { ApiFail } from "../http";
import { extKeysOf, issueExtKey, revokeExtKey } from "./ext";
import type { PluginContext, ViewArgs, ViewClient } from "./sdk/types";
import { ui } from "./sdk/view";

// 外部接入界面 (#1362): 原来安卓插件详情里按插件 id 手写的外部接入段, 现在由待办插件出, 挂插槽 plugin.detail;
// 接口 todos-ext 照旧给 CLI 与旧客户端; 密钥只在新建的那次回包里出现, 不进 render
export const EXT_CALL = { create: "create", copy: "copy", revoke: "revoke" } as const;
const FORM = "ext";
const HOUR_OPTS: [number, string][] = [
  [1, "1 小时"],
  [24, "24 小时"],
  [24 * 7, "7 天"],
  [0, "不过期"],
];
const DEFAULT_HOURS = "24";
const DEFAULT_NAME = "Hark";

const bad = (msg: string) => new ApiFail(400, CODE_BAD_REQUEST, msg);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const on = (v: unknown) => v === true || v === "true";
const ownerOf = (ctx: PluginContext, uid: string) => ctx.core().users.ownerId() === uid;
const channel = () => pluginChannel(TODO_PLUGIN);

function keyRow(k: ExtKeyInfo): ViewRow {
  const write = k.access === "write";
  return {
    id: k.id,
    title: k.name,
    badges: [ui.badge(write ? "读写" : "只读", write ? "warning" : "default")],
    facts: [k.expires ? { label: "到期", time: ui.time(k.expires, "datetime") } : ui.cell("到期", "不过期"), k.used ? { label: "用过", time: ui.time(k.used, "ago") } : ui.cell("用过", "没用过")],
    pin: true,
    actions: [ui.action(EXT_CALL.revoke, "吊销", { tone: "danger", icon: "trash-2", args: { id: k.id }, confirm: `吊销 ${k.name}? 用这把密钥的 AI 马上不能再读写待办。` })],
  };
}

/** 新建后那一次: MCP 地址与请求头, 两种复制; 刷新或离开就没了。 */
function madeNodes(m: ExtKeyCreated): ViewNode[] {
  const head = `Authorization: Bearer ${m.key}`;
  return [
    ui.section("新密钥 (只显示这一次)", [
      ui.text("支持 MCP 的客户端填地址和请求头; 不支持的给它 Markdown 链接。", { tone: "muted", size: "s" }),
      ui.kv([ui.cell("MCP 地址", m.mcp), ui.cell("请求头", head)]),
      ui.actions([
        ui.action(EXT_CALL.copy, "复制 MCP 配置", { tone: "primary", icon: "key-round", args: { text: `MCP 地址: ${m.mcp}\n请求头: ${head}` } }),
        ui.action(EXT_CALL.copy, "复制 Markdown 链接", { icon: "link", args: { text: m.md } }),
      ]),
    ]),
  ];
}

/** 外部接入: 新建表单 (名称, 能不能改, 有效期) 与已发出的密钥; 只有主人能发 (接口同样只给主人)。 */
export function renderExt(ctx: PluginContext, uid: string, made?: ExtKeyCreated): PluginView {
  if (!ownerOf(ctx, uid)) return ui.view([ui.empty("外部接入密钥只有主人能发")]);
  const keys = extKeysOf(ctx.core(), channel());
  const form = ui.form(
    FORM,
    [
      { name: "name", label: "名称", type: "text", value: DEFAULT_NAME, placeholder: "比如 Hark" },
      { name: "write", label: "允许修改", type: "switch", value: false, hint: "关掉只能读; 打开可加待办, 改状态。" },
      { name: "hours", label: "有效期", type: "select", value: DEFAULT_HOURS, options: HOUR_OPTS.map(([h, label]) => ({ value: String(h), label })) },
    ],
    [ui.action(EXT_CALL.create, "新建接入密钥", { tone: "primary", icon: "key-round" })],
  );
  return ui.view([
    ...(made ? madeNodes(made) : []),
    ui.section("外部接入", [ui.text("让 Hark, Claude, Cursor 等直接读写这个群的待办, 不用进群。", { tone: "muted", size: "s" }), form]),
    ...(keys.length ? [ui.section(`已发出的密钥 · ${keys.length}`, [ui.list(keys.map(keyRow))])] : []),
  ]);
}

/** 新建, 复制, 吊销; 新建的回包带一次性密钥, 吊销后重画。 */
export async function actExt(ctx: PluginContext, uid: string, call: string, args: ViewArgs, client?: ViewClient): Promise<ViewReply> {
  if (!ownerOf(ctx, uid)) throw new ApiFail(403, CODE_FORBIDDEN, "外部接入密钥只有主人能发");
  if (call === EXT_CALL.copy) return { copy: str(args.text) };
  if (call === EXT_CALL.revoke) {
    if (!revokeExtKey(ctx.core(), channel(), str(args.id))) throw bad("这把接入密钥已经不在了");
    return { view: renderExt(ctx, uid), toast: "已吊销" };
  }
  if (call !== EXT_CALL.create) throw bad(`不认识的动作: ${call}`);
  if (!client?.base) throw bad("没拿到服务端地址, 刷新后再试");
  const made = await issueExtKey(ctx.core(), channel(), { name: str(args.name).trim() || undefined, access: on(args.write) ? "write" : "read", hours: Number(str(args.hours) || DEFAULT_HOURS) }, client.base);
  if (typeof made === "string") throw bad(made);
  return { view: renderExt(ctx, uid, made), toast: "已新建, 密钥只显示这一次" };
}
