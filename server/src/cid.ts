import type { Envelope } from "@hx-aioa/protocol";
import { CID_DEDUPE_MS } from "./constants";
import type { Core } from "./core";
import { groupOf } from "./store";

/** 超时重发同一个 cid (#321): 同一来源同一群近期已落库的那条; 按 cid 索引查一次, DO 休眠后也认得 (#330)。人发的 send 帧与外接回帖共用 (#332)。 */
export async function resent(core: Core, grp: string, src: string, cid: string): Promise<Envelope | undefined> {
  return (await core.store.byCid(cid, Date.now() - CID_DEDUPE_MS)).find((ev) => ev.source.id === src && (groupOf(ev) ?? "") === grp);
}
