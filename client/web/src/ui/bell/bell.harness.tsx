import { DM_PROJECT_ID, PATH_SETTINGS } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { bellModel, dataLane } from "../../core/bell-model";
import { MOCK_BELL, NOISE_BELL } from "../../core/bell-mock";
import { link } from "../../core/link";
import { MOCK_HOSTS, overviewRoute, pinMockCard } from "../../core/overview-mock";
import { MOCK_USERS } from "../../core/projects-mock";
import { resources } from "../../core/resources";
import { mockApi, mockSignIn } from "../dev/harness";
import { BellView } from "./Bell";
import { setBellTab, useBellTab } from "./use-bell";

// ?mock=bell&bell=collab|data: 顶栏右上的铃铛弹层 (#270), 假数据照需求例子; &quiet 一条告警都没有, &project 在项目里 (只列本项目告警, 这里是空态), &cards 勾上示例插件卡片, &noise 换成 #1149 的噪音假数据
const params = new URLSearchParams(location.search);
const QUIET = params.has("quiet");
const BASE = params.has("noise") ? NOISE_BELL : MOCK_BELL;
const MODEL = bellModel(QUIET ? { ...BASE, items: [] } : BASE);
const LANE = dataLane(MODEL.events, params.has("project") ? "j:product" : DM_PROJECT_ID, () => DM_PROJECT_ID);
if (params.has("cards")) pinMockCard();

mockApi(MOCK_USERS[0]!, (path, _init, url) => (path === PATH_SETTINGS ? { settings: {} } : overviewRoute(path, url.searchParams.get("only"))));

async function boot(): Promise<void> {
  await mockSignIn();
  resources.attach();
  link.frames.emit({ t: "hosts", hosts: MOCK_HOSTS });
  link.frames.emit({ t: "probes", subjects: MOCK_HOSTS.map((h) => h.subject) });
}

export default function BellHarness() {
  const tab = useBellTab();
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  if (!ready) return null;
  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <h1 className="flex-1 text-sm font-medium">消息</h1>
        <BellView model={MODEL} lane={LANE} tab={tab} onTab={setBellTab} />
      </header>
    </div>
  );
}
