import { HUB_NAME } from "./constants";
import { agentsViaWorker, type HubStub } from "./ctx/agents-route";
import { workspacesViaWorker } from "./ctx/workspaces";

export type HubNs = { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): HubStub };

export function hubStub(ns: HubNs): HubStub {
  return ns.get(ns.idFromName(HUB_NAME));
}

/** Worker 把请求交给主 Hub: 人员池 (#1569) 与列工作区 (#1590) 分两拍代取, 其余原样转。 */
export async function toHub(ns: HubNs, req: Request, url: URL, headers: Headers, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const hub = hubStub(ns);
  return (await agentsViaWorker(hub, req, url, headers, waitUntil)) ?? (await workspacesViaWorker(hub, req, url, headers)) ?? hub.fetch(new Request(req, { headers }));
}
