import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import { DETAIL_TABS, type DetailTab } from "./detail-model";
import { Detail } from "./Detail";
import { pluginsRoute } from "./plugins-mock";

// ?mock=plugindetail: 插件详情单独一页截图自检 (#925 第二片, W6 页签), 主人 + 管理员视角, 清单取仓库 plugins/ 的真文件;
// &id=<插件 id> (默认 hengxin666.todo, 已安装的 Agent 插件; hengxin666.metro 有开关与设置, hengxin666.theme-nord 主题色板, hengxin666.codereview 待放行, hengxin666.keys 开发中)
// &tab=overview|mounts|perms|settings 起始页签; &fail=1 详情取不到
const q = new URLSearchParams(location.search);
const ID = q.get("id") ?? "hengxin666.todo";
const tab = q.get("tab");
const TAB = tab && Object.hasOwn(DETAIL_TABS, tab) ? (tab as DetailTab) : undefined;

mockApi(MOCK_USERS[0]!, (path, init, url) => (q.has("fail") && path.startsWith("/api/v1/plugins/") ? Response.json({ error: "市场源超时: raw.githubusercontent.com 10 秒没有回应" }, { status: 502 }) : pluginsRoute(path, init, url.searchParams)));

export default function PluginDetailHarness() {
  const [ready, setReady] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => void mockSignIn().then(setReady), []);
  return <div className="min-h-screen w-full bg-background">{ready && <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 pb-6 lg:p-6"><Detail id={ID} tab={TAB} rev={rev} onBack={() => undefined} onChanged={() => setRev((n) => n + 1)} /></div>}</div>;
}
