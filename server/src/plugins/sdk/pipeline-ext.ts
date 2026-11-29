import type { Envelope, RouteInfo } from "@hx-aioa/protocol";
import type { Core } from "../../core";
import type { PipelineExt } from "../../pipeline";

/** 把服务端插件接进消息流水线; 消息归主人, 按主人的启用与改选裁决。 */
export function pipelineExt(core: () => Core): PipelineExt {
  const owner = () => core().users.ownerId();
  return {
    before: (ev) => core().l2a.pipe("message.beforeSend", owner(), ev as unknown as Record<string, unknown>) as unknown as Envelope | null,
    route: (ev) => {
      if (!ev.route) return undefined;
      // event 只读, 供插件按消息内容决定; 只有 action / channels / reason 能改
      const out = core().l2a.pipe("push.route", owner(), { ...ev.route, event: ev } as Record<string, unknown>);
      if (!out) return { ...ev.route, action: "drop", reason: "插件丢弃" };
      const { event: _e, ...route } = out;
      return route as unknown as RouteInfo;
    },
    saved: (ev) => {
      core().l2a.publish(owner(), "core.message", { id: ev.id, seq: ev.seq, kind: ev.kind, source: ev.source.id, ...(ev.channel ? { channel: ev.channel } : {}), ...(ev.subject ? { subject: ev.subject } : {}) });
    },
    transport: (job) => core().l2a.transport(owner(), job),
    hasTransport: () => core().l2a.hasTransport(owner()),
  };
}
