// 主机负载 (照 t3code SidebarHostPressureWarning / ThreadDetailsMachineLoad): CPU 占用 (两次调用之间), 1 分钟负载, 内存
import os from "node:os";

let last = null;

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

/** hx host/load: cpu 是 0..1 (第一次调用没有基准, 用 1 分钟负载 / 核数估), mem 是已用比例 */
export function hostLoad() {
  const now = cpuTimes();
  const cpus = os.cpus().length || 1;
  const load1 = os.loadavg()[0];
  let cpu = null;
  if (last && now.total > last.total) cpu = 1 - (now.idle - last.idle) / (now.total - last.total);
  last = now;
  if (cpu === null) cpu = process.platform === "win32" ? 0 : Math.min(1, load1 / cpus);
  const total = os.totalmem();
  const free = os.freemem();
  return { cpu: Math.max(0, Math.min(1, cpu)), load1, cpus, mem: total ? (total - free) / total : 0, memTotal: total };
}
