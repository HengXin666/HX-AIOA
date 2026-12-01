import { pluginViewDiagPath, type ViewDiag } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { KitFold, KitText } from "../kit";

// 插件界面诊断 (#214): 宿主最近一次校验错误与手搓告警 (服务端只在内存记), 给插件作者看; 干净时不显示
export function ViewDiagFold({ plugin }: { plugin: string }) {
  const [d, setD] = useState<ViewDiag | null>(null);
  useEffect(() => {
    let live = true;
    api<ViewDiag>(pluginViewDiagPath(plugin))
      .then((v) => live && setD(v))
      .catch(() => live && setD(null));
    return () => {
      live = false;
    };
  }, [plugin]);
  const items = d?.items ?? [];
  if (!items.length) return null;
  const errs = items.reduce((n, i) => n + i.errors.length, 0);
  const lint = items.reduce((n, i) => n + i.lint.length, 0);
  return (
    <KitFold title="界面诊断" summary={`${errs} 处错误, ${lint} 处写法告警 (见 docs/api/plugin-ui.md)`}>
      <div className="flex flex-col gap-2">
        {items.map((i) => (
          <div key={i.view} className="flex flex-col gap-0.5">
            <KitText size="s">{i.view}</KitText>
            {i.errors.map((e, k) => (
              <KitText key={`e${k}`} size="s" tone="danger">
                {e}
              </KitText>
            ))}
            {i.lint.map((e, k) => (
              <KitText key={`l${k}`} size="s" tone="muted">
                {e}
              </KitText>
            ))}
          </div>
        ))}
      </div>
    </KitFold>
  );
}
