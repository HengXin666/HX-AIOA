import type { CSSProperties } from "react";
import { AvatarImage } from "../cloudagent/Avatar";
import { KitBlock } from ".";

// ?mock=working-ring: 工作中环 (#581) 各尺寸与四种状态; &theme=light 看浅色; 截图时模拟减弱动效看静止环。
// 最后一块把三个令牌换成别的色, 演示主题插件改令牌后环跟着变 (页面里不写颜色)
const SIZES = [24, 32, 40, 56];
const OTHER_THEME = { "--sem-info": "#22c55e", "--sem-chart-4": "#eab308", "--sem-chart-3": "#ef4444" } as CSSProperties;

export default function WorkingRingHarness() {
  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-6" data-ring-harness="">
      <KitBlock title="工作中, 各尺寸 (36px 及以上带跳点)">
        <div className="flex items-end gap-6 p-2" data-ring-shot="">
          {SIZES.map((s, i) => (
            <AvatarImage key={s} index={i} mood="working" size={s} />
          ))}
        </div>
      </KitBlock>
      <KitBlock title="四种状态: 空闲, 工作中, 出错, 离线">
        <div className="flex items-end gap-6 p-2">
          {(["idle", "working", "error", "offline"] as const).map((m, i) => (
            <AvatarImage key={m} index={i + 4} mood={m} size={48} />
          ))}
        </div>
      </KitBlock>
      <KitBlock title="主题令牌换色后 (info / chart-4 / chart-3)">
        <div className="flex items-end gap-6 p-2" style={OTHER_THEME}>
          <AvatarImage index={8} mood="working" size={48} />
          <AvatarImage index={9} mood="working" size={32} />
        </div>
      </KitBlock>
    </div>
  );
}
