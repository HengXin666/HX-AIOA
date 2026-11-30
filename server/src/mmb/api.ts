import { MMB_PLUGIN, PATH_MMB_JOBS, PATH_MMB_REPORT, PATH_MMB_SEED, MAX_MMB_WATCH, checkMmbReport, pluginChannel, type MmbReport } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { GET, POST } from "../constants";
import { type Core, type Handler, type ReqCtx, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import type { MmbAlert, MmbService } from "./service";

const EVENTS_WRITE = "events:write";
const svcOf = (core: Core): MmbService => core.l2a.get(MMB_PLUGIN);
const ALERT_SOURCE = { id: "system:mmb", name: "慢慢买", icon: "tag" };

/** 采集器是主人部署的: 只认主人建的、带 events:write 的接入 key (清单与结果涉及所有账号)。 */
const collector = (h: Handler): Handler => (c: ReqCtx) => {
  const who = c.who;
  if (!who.owner && who.key.userId !== c.core.users.ownerId()) return fail(403, "只有主人的接入 key 能当采集器");
  return h(c);
};

/** 降价提醒发到插件群, 只给主人 (子号没有插件群); 子号在看板上看。 */
async function notify(core: Core, a: MmbAlert): Promise<void> {
  if (a.uid !== core.users.ownerId()) return;
  const head = a.target !== undefined && a.to <= a.target ? "到价" : "降价";
  const text = `${head}: ${a.title}\n${a.from ?? "-"} -> ${a.to} (${a.mall})${a.url ? `\n${a.url}` : ""}`;
  const input = messageInput({ text, title: `${head}: ${a.title}`, channel: pluginChannel(MMB_PLUGIN), priority: "need_me" });
  if (typeof input === "string") throw new Error(input);
  input.dedupeKey = `mmb:${a.id}:${a.to}`;
  await core.pipeline.fromInput(input, { source: ALERT_SOURCE, sourceInfo: null });
}

export const MMB_ROUTES: Route[] = [
  route(GET, PATH_MMB_JOBS, EVENTS_WRITE, collector((c) => json({ jobs: svcOf(c.core).jobs() }))),
  route(POST, PATH_MMB_REPORT, EVENTS_WRITE, collector(async (c) => {
    const body = await readJson(c.req);
    const err = checkMmbReport(body);
    if (err) return fail(400, err);
    const alert = svcOf(c.core).report(body as MmbReport);
    if (alert) await notify(c.core, alert).catch((e) => console.error("慢慢买提醒发送失败:", e));
    return json({ ok: true, alert: !!alert });
  })),
  route(POST, PATH_MMB_SEED, EVENTS_WRITE, collector(async (c) => {
    const body = (await readJson(c.req)) as { items?: unknown } | undefined;
    const items = Array.isArray(body?.items) ? body.items.slice(0, MAX_MMB_WATCH) : [];
    return json({ ok: true, added: svcOf(c.core).seed(c.core.users.ownerId(), items as never) });
  })),
];
