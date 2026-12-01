import { HXOA_PLUGIN } from "@hx-aioa/protocol";
import type { Env } from "../env";
import { defineServerPlugin } from "../plugins/sdk/types";
import { HXOA_ROUTES } from "./api";
import { HxoaService, setupHxoa } from "./service";
import { HXOA_MOUNT, HXOA_VIEW, renderHxoa } from "./view";
import { actHxoa } from "./view-act";

/** 每个账号一份 HxoaService (#200), 第一次用到才建; 建表与迁移只跑一次。 */
export class HxoaHub {
  private readonly accts = new Map<string, HxoaService>();

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    owner: string,
    private readonly net?: typeof fetch,
  ) {
    setupHxoa(sql, owner);
  }

  of(uid: string): HxoaService {
    let s = this.accts.get(uid);
    if (!s) this.accts.set(uid, (s = new HxoaService(this.env, this.sql, uid, this.net)));
    return s;
  }
}

/** hxoa 接入: 远程工作区的管理令牌只存服务端, 每个账号经这里转发自己的管理接口 (#200 起按账号独享)。清单在私有源, 不随部署打包。 */
export const hxoaPlugin = defineServerPlugin({
  id: HXOA_PLUGIN,
  // 清单在私有源, 不随部署打包; 代码要连账号自己配置的任意 hxoa 地址, 随代码一起声明出网权限
  manifest: { permissions: ["net:*"], contributes: { views: [{ id: HXOA_VIEW }], mounts: [{ id: HXOA_MOUNT }] } },
  create: (ctx) => new HxoaHub(ctx.env, ctx.sql, ctx.core().users.ownerId(), ctx.fetch),
  routes: () => HXOA_ROUTES,
  // 管理界面 (#216): 服务端拼 plugin-view, 挂 app.page; 两端不再手写 hxoa 分组
  views: {
    [HXOA_VIEW]: {
      render: (hub, uid) => renderHxoa(hub.of(uid)),
      act: (hub, uid, call, args) => actHxoa(hub.of(uid), call, args),
    },
  },
  purge: (hub, uid) => hub.of(uid).purge(),
});
