import { KIT_PLUGIN, KIT_VIEW } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.kit/plugin.json";
import { defineServerPlugin } from "../plugins/sdk/types";
import { actGallery, GALLERY_CALLS, renderGallery } from "./gallery";

/** 组件库 (#219): 没有数据也没有服务, 只给一页 plugin-view, 挂 app.page; 也是一份最小的服务端插件写法样例。 */
export const kitPlugin = defineServerPlugin({
  id: KIT_PLUGIN,
  manifest,
  create: () => null,
  views: {
    [KIT_VIEW]: {
      render: () => renderGallery(),
      act: (_svc, _uid, call, args) => actGallery(call, args),
      calls: GALLERY_CALLS,
    },
  },
});
