import { CAP_AGENT_GATEWAY, CTX_SCOPE_KIND_LABEL, agentFace, parseHolder, type AvatarHolder, type AvatarHolderRow, type CtxGrant } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { agentKinds } from "../ctx/mention";
import { capOn } from "../plugins/caps";
import { isSystemSender } from "../senders";
import { GATEWAY_ASK_MS, SETTING_AVATAR_CONFLICTS } from "./constants";
import { acctLook, grantLook, lookShown, srcLook, type AvatarCtx, type Look } from "./points";

// 设置页 "谁在用" (#2123): 本 Hub 所有接入 Agent 令牌, 网关账号, 定时巡群与系统发送者各一行; 主人看全部, 成员只看自己接入的与自己的网关账号

type Base = Omit<AvatarHolderRow, "ref" | "shown" | "from"> & { look: Look };
type GatewayHub = { of(uid: string): { list(): Promise<{ id: string; name: string }[]>; workspace(id: string): Promise<{ accounts: { id: string; name: string; handle?: string }[] }> } };

const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("超时")), GATEWAY_ASK_MS))]);
const roomTitle = (core: Core, ch: string) => core.chats.chat(ch)?.title || ch;
const whereOf = (core: Core, g: CtxGrant) => (g.scope.kind === "room" ? roomTitle(core, g.scope.channel) : CTX_SCOPE_KIND_LABEL[g.scope.kind]);

async function grantRows(core: Core, uid: string, owner: boolean): Promise<Base[]> {
  const out: Base[] = [];
  const kinds = new Map<string, Awaited<ReturnType<typeof agentKinds>>>();
  for (const g of core.ctx.store.live().filter((x) => owner || x.uid === uid)) {
    const k = kinds.get(g.uid) ?? (await agentKinds(core, g.uid, g.scope.kind === "room" ? g.scope.channel : ""));
    kinds.set(g.uid, k);
    const brand = !!agentFace({ family: k.kinds[g.kind].family, featured: k.featured, ...(g.product ? { product: g.product } : {}) }).product;
    const look = grantLook(g, brand);
    out.push({ holder: look.holder, kind: "agent", name: g.name, where: whereOf(core, g), ...(look.follows ? { follows: look.follows } : {}), look });
  }
  return out;
}

function sourceRows(core: Core): Base[] {
  const out: Base[] = [];
  for (const ch of core.chats.chats()) {
    for (const a of ch.agents ?? []) {
      const look = srcLook(a.sourceId, true, a.target);
      out.push({ holder: look.holder, kind: "agent", name: a.name, where: ch.title || ch.channel, ...(look.follows ? { follows: look.follows } : {}), look });
    }
  }
  for (const m of core.pipeline.senders?.list() ?? []) if (isSystemSender(m.sid)) out.push({ holder: srcLook(m.sid, false).holder, kind: "sender", name: m.alias || m.name, look: srcLook(m.sid, false) });
  return out;
}

/** 网关账号: 问各网关的账号列表 (超时当离线); 问不到的账号 (有行或被令牌跟着的) 也列出, 名字退回账号 id。 */
async function accountRows(core: Core, uid: string, known: Iterable<string>): Promise<Base[]> {
  const out = new Map<string, Base>();
  const hub = capOn<GatewayHub>(core, CAP_AGENT_GATEWAY, uid);
  const svc = hub?.of(uid);
  const gws = svc ? await within(svc.list()).catch(() => []) : [];
  await Promise.all(
    gws.map(async (gw) => {
      const ws = await within(svc!.workspace(gw.id)).catch(() => null);
      for (const a of ws?.accounts ?? []) {
        const look = acctLook(gw.id, a.id);
        out.set(look.holder, { holder: look.holder, kind: "gateway", name: a.name || a.handle || a.id, where: gw.name, look });
      }
    }),
  );
  for (const h of known) {
    if (out.has(h) || !parseHolder(h)?.startsWith("acct:")) continue;
    const [gw, id] = [h.slice(5, h.indexOf("/")), h.slice(h.indexOf("/") + 1)];
    out.set(h, { holder: h as AvatarHolder, kind: "gateway", name: id, where: gws.find((g) => g.id === gw)?.name ?? gw, look: acctLook(gw, id) });
  }
  return [...out.values()];
}

export async function avatarHolders(core: Core, uid: string, owner: boolean, c: AvatarCtx): Promise<{ holders: AvatarHolderRow[]; conflicts: AvatarHolder[] }> {
  const s = core.avatars!;
  const mine = [...(await grantRows(core, uid, owner)), ...(owner ? sourceRows(core) : [])];
  const known = new Set([...mine.flatMap((b) => (b.follows ? [b.follows] : [])), ...(owner ? [...s.all().keys()] : [])]);
  const all = [...mine, ...(await accountRows(core, uid, known))];
  const holders: AvatarHolderRow[] = [];
  for (const { look, ...b } of all) {
    const r = (await lookShown(core, look, c))!;
    holders.push({ ...b, ...(r.ref ? { ref: r.ref } : {}), shown: r.shown, from: r.from });
  }
  const raw = owner ? (await core.config?.settings?.())?.[SETTING_AVATAR_CONFLICTS] : undefined;
  // 账号后来有了自己那行 (一键统一过) 就不再算冲突
  const conflicts = (Array.isArray(raw) ? raw : []).filter((h): h is AvatarHolder => typeof h === "string" && !!parseHolder(h) && !s.get(h));
  return { holders, conflicts };
}
