import { MAIL_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { mailPlugin } from "../src/mail/plugin";
import type { MailService } from "../src/mail/service";
import { AllowStore } from "../src/plugins/allow-store";
import { builtinRow } from "../src/plugins/builtins";
import { PluginKernel } from "../src/plugins/kernel";
import { PluginHost } from "../src/plugins/sdk/host";
import manifest from "../../plugins/hengxin666.mail/plugin.json";
import { fakeD1 } from "./d1-fake";
import { memSql } from "./sql";

/** 给测试的 Core 挂上只有邮件插件的宿主 (主人启用, 白名单另一个库, 不进 Hub 的写计数); d1 为 null 是没绑 D1。 */
export function attachMail(core: Core, hubSql: SqlStorage, uid: string, d1: D1Database | null = fakeD1().d1, on = true) {
  const kernel = new PluginKernel(new AllowStore(memSql()));
  kernel.put(builtinRow(manifest, 1));
  if (on) kernel.setEnabled(uid, MAIL_PLUGIN, true);
  const timers = { set: async () => undefined, clear: async () => undefined } as never;
  const env = { ...(core.env ?? {}), ...(d1 ? { TEMP_MAIL_DB: d1 } : {}) } as never;
  const host = new PluginHost({ [MAIL_PLUGIN]: mailPlugin }, env, hubSql, {} as never, () => core, timers);
  Object.assign(core, { kernel, l2a: host, env });
  return { host, kernel, svc: () => host.get(MAIL_PLUGIN) as MailService };
}
