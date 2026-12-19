// 自动更新时机自测 (#760, 切点 web.update.gate): node --import tsx src/core/version.check.ts (在 client/web 下, 不进应用包)
import { IDLE_MS, updateGate, type GateInput } from "./version";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const base: GateInput = { hidden: false, idleMs: IDLE_MS, editing: false, dialog: false, pending: false, tried: false };
const at = (p: Partial<GateInput>) => updateGate({ ...base, ...p });

ok(at({}) === "now", "前台空闲够久, 不在输入, 没有弹窗, 发件箱空: 马上换");
ok(at({ idleMs: IDLE_MS - 1 }) === "wait", "前台刚操作过: 等");
ok(at({ editing: true }) === "wait", "焦点在输入框: 等, 不打断打字");
ok(at({ dialog: true }) === "wait", "开着弹窗: 等, 不丢表单");
ok(at({ hidden: true, idleMs: 0, editing: true, dialog: true }) === "now", "后台标签页: 不管空闲与焦点, 马上换");
ok(at({ hidden: true, pending: true }) === "wait", "发件箱有没发完的: 后台也等, 只在内存的消息不能丢");
ok(at({ pending: true }) === "wait", "前台发件箱没清空: 等");
ok(at({ tried: true }) === "manual", "同一版本自动换过仍没生效: 不再自动换, 防死循环");
ok(at({ tried: true, hidden: true }) === "manual", "换过一次的版本后台也不再自动换");

console.log(`version.check: ${n} 条通过`);
