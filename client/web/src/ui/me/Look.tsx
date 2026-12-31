import { Button } from "@hx/ui/ui/button";
import { RotateCcw } from "lucide-react";
import { appearance } from "../../core/appearance";
import { UI_SETTINGS_APPEARANCE } from "../../core/theme-look";
import { kitToast } from "../kit";
import { Chat } from "./look/Chat";
import { Custom } from "./look/Custom";
import { Material } from "./look/Material";
import { Themes } from "./look/Themes";
import { Type } from "./look/Type";

// 外观 (方案 v5 W2, 对照 v4 原型与安卓 AppearancePage): 主题 -> 自定义三色与对比度 -> 材质 -> 文字 -> 聊天;
// 全部存本机外观, 主题与微调经切点 ui.theme.resolve (tweak 入参) 合成, ThemeHost 经 ui.theme.apply 写根元素; 整块是 ui.settings.appearance
export default function Look() {
  const reset = () => {
    const prev = appearance.get();
    appearance.reset();
    kitToast.success("已恢复默认外观", { undo: () => appearance.set(prev) });
  };
  return (
    <div className="flex flex-col gap-4" data-point={UI_SETTINGS_APPEARANCE}>
      <Themes />
      <Custom />
      <Material />
      <Type />
      <Chat />
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>设置保存在这台设备的浏览器里。</span>
        <Button variant="outline" size="sm" onClick={reset}>
          <RotateCcw />
          恢复默认
        </Button>
      </div>
    </div>
  );
}
