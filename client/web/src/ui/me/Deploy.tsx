import { PATH_DEPLOY_CAPS, type DeployCaps } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { KitError, KitLoading, KitRow, KitRowGroup } from "../kit";
import { errText, Group } from "./parts";

const TARGET = { cf: "Cloudflare", docker: "自托管 (docker)" } as const;
const TARGET_SUB = { cf: "wrangler deploy 到 CF, 额度与邮件路由走 CF 账号", docker: "workerd 跑同一份服务端, 数据都在容器的 /data, 即 compose 的具名卷 aioa-data, 备份按 docs/deploy/docker.md 停服务后打包这个卷" } as const;

/**
 * 部署 (#1480, 只给部署主人): 部署目标与每项能力开没开, 原因原样; 数据来自切点 deploy.caps, 插件改了这里就跟着变。
 * 切点 (#578 P4 落地时按 id 包 withPoint): ui.me.deploy (整页), ui.me.deploy.cap (一项能力的行)
 */
export default function Deploy() {
  const [caps, setCaps] = useState<DeployCaps | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    void api<DeployCaps>(PATH_DEPLOY_CAPS).then(setCaps, (e) => setErr(errText(e)));
  };
  useEffect(load, []);
  if (err) return <KitError title="部署信息没取到" reason={err} onRetry={load} />;
  if (!caps) return <KitLoading rows={6} />;
  return (
    <>
      <Group title="部署目标">
        <KitRowGroup empty={false}>
          <KitRow title={TARGET[caps.target]} sub={TARGET_SUB[caps.target]} lines={2} />
        </KitRowGroup>
      </Group>
      <Group title="能力">
        <KitRowGroup empty={false}>
          {caps.caps.map((c) => (
            <KitRow key={c.id} size="sm" title={c.name} sub={c.why} lines={2} dim={!c.on} badges={[{ text: c.on ? "开" : "关", tone: c.on ? "success" : "muted" }]} />
          ))}
        </KitRowGroup>
      </Group>
    </>
  );
}
