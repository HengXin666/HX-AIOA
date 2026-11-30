import {
  PATH_PLUGIN_SOURCE,
  PATH_PLUGIN_SOURCES,
  PATH_PLUGIN_SOURCES_REFRESH,
  type MarketSource,
  type MarketSourceList,
} from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { ArrowLeft, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, fill } from "../../../core/auth";
import { setSourceTrust } from "../../../core/plugins";
import { LOCALE } from "../../../core/constants";
import { errText, Group } from "../parts";

const JSON_HEAD = { "content-type": "application/json" };

// 市场源 (#167, 对照安卓 MarketSourcesPage, 管理员): 官方源固定在最前, 加别的 GitHub 仓库, 移除, 手动刷新
export function Sources({ onBack }: { onBack: () => void }) {
  const [list, setList] = useState<MarketSource[] | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () =>
    void api<MarketSourceList>(PATH_PLUGIN_SOURCES).then(
      (r) => setList(r.sources),
      (e) => toast.error(errText(e)),
    );
  useEffect(load, []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      load();
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="ghost" className="self-start" onClick={onBack}>
        <ArrowLeft />
        插件
      </Button>
      <p className="px-1 text-sm text-muted-foreground">
        填 GitHub 仓库首页或目录链接 (仓库根目录或 plugins/ 下有
        index.json)。私有仓库由主人添加, 用主人的 GitHub 授权读取;
        里面的插件主人放行后, 每个账号自己启用, 自己配置, 数据归自己。索引每 30 分钟最多拉一次。第三方插件同样要逐个放行,
        不能用官方命名空间, 不能带服务端代码。
      </p>
      <Group title="添加">
        <div className="flex gap-2">
          <Input
            placeholder="https://github.com/用户/仓库"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <Button
            disabled={busy || !link.trim()}
            onClick={() =>
              void run(() =>
                api(PATH_PLUGIN_SOURCES, {
                  method: "POST",
                  body: JSON.stringify({ link: link.trim() }),
                  headers: JSON_HEAD,
                }).then(() => setLink("")),
              )
            }
          >
            <Plus />
            添加
          </Button>
        </div>
      </Group>
      {list?.map((s) => (
        <Group key={s.id} title={s.name}>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {s.link}
            </span>
            {s.official && <Badge variant="secondary">官方</Badge>}
            {s.private && <Badge variant="secondary">私有</Badge>}
          </div>
          <p className={`text-xs ${s.error ? "text-destructive" : ""}`}>
            {s.error
              ? `拉取失败: ${s.error}`
              : s.at
                ? `${s.count ?? 0} 个插件, ${new Date(s.at).toLocaleString(LOCALE)} 拉取`
                : "还没拉取"}
          </p>
          {s.skipped?.length ? (
            <p className="text-xs text-muted-foreground">
              跳过: {s.skipped.join("; ")}
            </p>
          ) : null}
          {s.private && (
            <SourceTrust
              s={s}
              busy={busy}
              onSet={(on, major) =>
                void run(async () => {
                  const r = await setSourceTrust(s.id, on, major);
                  const n = r?.results.filter((e) => e.result === "allowed").length ?? 0;
                  if (n) toast(`已自动放行 ${n} 个插件的新版`);
                })
              }
            />
          )}
          {!s.official && (
            <ConfirmDialog
              trigger={
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start text-destructive"
                  disabled={busy}
                >
                  <Trash2 />
                  移除
                </Button>
              }
              title={`移除市场源 ${s.name}?`}
              description="它的插件从市场里消失; 已放行的保留放行时的快照, 可以撤销或卸载。"
              tone="destructive"
              confirmLabel="移除"
              onConfirm={() =>
                run(() =>
                  api(fill(PATH_PLUGIN_SOURCE, s.id), { method: "DELETE" }),
                )
              }
            />
          )}
        </Group>
      ))}
      <Button
        variant="outline"
        className="self-start"
        disabled={busy}
        onClick={() =>
          void run(() =>
            api(PATH_PLUGIN_SOURCES_REFRESH, {
              method: "POST",
              body: "{}",
              headers: JSON_HEAD,
            }),
          )
        }
      >
        <RefreshCw />
        立即刷新全部
      </Button>
    </>
  );
}

// 整源信任 (#203, 只有主人, 只给私有源): 该源已放行的插件都按始终信任处理, 护栏与单个插件完全一样
function SourceTrust({ s, busy, onSet }: { s: MarketSource; busy: boolean; onSet: (on: boolean, major: boolean) => void }) {
  const on = Boolean(s.trust);
  const major = Boolean(s.trust?.major);
  return (
    <>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          信任此源全部插件
          <span className="block text-xs text-muted-foreground">
            这个源里已放行的插件出新版时自动放行, 不用逐个开 "始终信任"。新版要新权限, 新依赖服务, 新监听事件, 新接管扩展点, 或新带服务端代码 / Agent 时照样拦下, 发通知等你手动看; 新上架的插件第一次仍要手动放行。
          </span>
        </span>
        <Switch checked={on} disabled={busy} onCheckedChange={(v) => onSet(v, major)} />
      </label>
      {on && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            含大版本
            <span className="block text-xs text-muted-foreground">主版本号变了也自动放行。</span>
          </span>
          <Switch checked={major} disabled={busy} onCheckedChange={(v) => onSet(true, v)} />
        </label>
      )}
    </>
  );
}
