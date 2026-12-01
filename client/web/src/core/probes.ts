import { PATH_PROBES } from "@hx-aioa/protocol";
import { api } from "./auth";

// 添加主机 / 补权限 (服务端 api-probes.ts); key 只出现在这一次的回包里
export type NewProbe = { id: string; subject: string; shell: boolean; agent: boolean; key: string; command: string; windows?: string };
export type ScopeResult = { ok: boolean; key?: string; command?: string };

const AGENT_UA = "hx-aioa-agent/1";
const INSTALL_PATH = "/install.sh";
const INSTALL_PS_PATH = "/install.ps1";
export const SCOPE_AGENT = "probe:agent";

export function createProbe(name: string, opts: { shell: boolean; agent: boolean }): Promise<NewProbe> {
  return api<NewProbe>(PATH_PROBES, { method: "POST", body: JSON.stringify({ name, shell: opts.shell, agent: opts.agent }) });
}

// 已有主机补 scope; 服务端换了新 key 时回 key, 需要用新 key 重装
export function addProbeScope(id: string, add: string[]): Promise<ScopeResult> {
  return api<ScopeResult>(`${PATH_PROBES}/${encodeURIComponent(id)}/scope`, { method: "POST", body: JSON.stringify({ add }) });
}

// 与服务端 createProbe 拼的同一行安装命令
export function installCommand(name: string, key: string, opts: { shell?: boolean; agent?: boolean }): string {
  const origin = location.origin;
  const flags = [`--server ${origin}`, `--key ${key}`, `--name ${name}`, ...(opts.shell ? ["--shell"] : []), ...(opts.agent ? ["--agent"] : [])].join(" ");
  return `curl -fsSL -A ${AGENT_UA} ${origin}${INSTALL_PATH} | sh -s -- ${flags}`;
}

// Windows (#126): 与服务端 createProbe 的 windows 字段同一行; PowerShell 按 UTF-8 下载 install.ps1 带参数运行, 不带参数即沿用已装配置原地更新
export function installCommandWin(name: string, key: string, opts: { shell?: boolean; agent?: boolean }): string {
  const origin = location.origin;
  const flags = [`-Server ${origin}`, ...(key ? [`-Key ${key}`, `-Name ${name}`] : []), ...(opts.shell ? ["-Shell"] : []), ...(opts.agent ? ["-Agent"] : [])].join(" ");
  return `$w = New-Object Net.WebClient; $w.Headers['User-Agent'] = '${AGENT_UA}'; $w.Encoding = [Text.Encoding]::UTF8; & ([scriptblock]::Create($w.DownloadString('${origin}${INSTALL_PS_PATH}'))) ${flags}`;
}

const probePath = (subject: string) => `${PATH_PROBES}/${encodeURIComponent(subject)}`;

// 删除主机 (#184): 吊销 key, 断开探针, 清掉卡片
export function deleteProbe(subject: string): Promise<unknown> {
  return api(probePath(subject), { method: "DELETE" });
}

// 让在线探针重新下载自己并重启
export function updateProbe(subject: string): Promise<unknown> {
  return api(`${probePath(subject)}/update`, { method: "POST" });
}

// 探针自动更新开关: 开着的主机版本落后时, 上线就自动远程更新; sent = 这次当场发了几台
export function setProbeAuto(subject: string, on: boolean): Promise<{ ok: boolean; auto: boolean; sent: number }> {
  return api(`${probePath(subject)}/auto`, { method: "POST", body: JSON.stringify({ on }) });
}

// 已装主机原地更新: 不带参数时 install.sh 沿用已装配置, 只重新下载探针文件
export function reinstallCommand(): string {
  return `curl -fsSL -A ${AGENT_UA} ${location.origin}${INSTALL_PATH} | sh`;
}
