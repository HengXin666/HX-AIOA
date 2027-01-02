import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import Plugins from "../Plugins";
import { pluginsRoute } from "./plugins-mock";

// ?mock=plugins: 插件页 (W6 左列表右详情) 截图自检, 主人 + 管理员视角, 清单与主题取仓库 plugins/ 的真文件 (plugins-mock.ts);
// &open=<插件 id> 进来就选中它 (窄屏直接是详情); &empty=1 市场为空, &err=1 市场源报错, &fail=1 整个列表取不到, &none=1 筛选无结果
const q = new URLSearchParams(location.search);

mockApi(MOCK_USERS[0]!, (path, init, url) => pluginsRoute(path, init, new URLSearchParams([...q, ...url.searchParams])));

const SEARCH_MS = 900;
// 筛选无结果: 等列表画出来后在搜索框里打一个搜不到的词
function typeMiss() {
  const el = document.querySelector<HTMLInputElement>("input[placeholder^=搜索]");
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "不存在的插件");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export default function PluginsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  useEffect(() => {
    if (!ready || !q.has("none")) return;
    const t = setTimeout(typeMiss, SEARCH_MS);
    return () => clearTimeout(t);
  }, [ready]);
  return <div className="min-h-screen w-full bg-background">{ready && <div className="flex w-full flex-col gap-4 p-4 pb-6 lg:p-6">{<Plugins arg={q.get("open") ?? undefined} />}</div>}</div>;
}
