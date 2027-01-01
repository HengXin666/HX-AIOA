// 交接量化十四天报告 (#2540, 数据底座 #2420): 读外接令牌接口 GET /api/v1/ctx/dispatch/handoff-quant, 写 handoff-report.md 与 .json; 工作流 handoff-report.yml 每天跑一次传成产物
// 用法 (server 目录): node --import tsx scripts/handoff-report.ts [--days 14] [--out <目录>]; 令牌取环境变量 AIOA_CTX_SERVER / AIOA_CTX_TOKEN (要 read)
import { HANDOFF_KEEP_DAYS, HANDOFF_QUANT_DAYS, HANDOFF_REPORT_FILE, PATH_CTX_HANDOFF_QUANT, handoffReportMd, handoffSuggest, type HandoffQuant, type HandoffSuggest } from "@hx-aioa/protocol";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export type ReportOpt = { days: number; out: string };
export type Report = { at: string; days: number; quant?: HandoffQuant; suggest?: HandoffSuggest; error?: string };
type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export function reportArgs(argv: readonly string[]): ReportOpt {
  const o: ReportOpt = { days: HANDOFF_QUANT_DAYS, out: "handoff-report" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--days" && v) o.days = Number(v);
    else if (a === "--out" && v) o.out = v;
    else throw new Error(`不认识的参数 ${a}`);
    i++;
  }
  if (!Number.isInteger(o.days) || o.days < 1 || o.days > HANDOFF_KEEP_DAYS) throw new Error(`--days 要是 1 到 ${HANDOFF_KEEP_DAYS}`);
  return o;
}

/** 回包正文解析成交接量化; 不是 JSON 或缺 days / missing (如回了文本) 给 null, 不当空表。 */
export function quantOf(body: string): HandoffQuant | null {
  try {
    const q = JSON.parse(body) as Partial<HandoffQuant> | null;
    return q && Array.isArray(q.days) && Array.isArray(q.missing) ? (q as HandoffQuant) : null;
  } catch {
    return null;
  }
}

/** 读接口出报告; 没配令牌或读失败写进 error, 不抛 (产物里写明缺什么)。 */
export async function buildReport(o: ReportOpt, env: Record<string, string | undefined>, f: Fetch, now = new Date()): Promise<Report> {
  const at = now.toISOString();
  const server = (env.AIOA_CTX_SERVER ?? "").replace(/\/+$/, "");
  const token = env.AIOA_CTX_TOKEN ?? "";
  if (!server || !token) return { at, days: o.days, error: "没配外接令牌: 仓库 secret AIOA_CTX_SERVER 与 AIOA_CTX_TOKEN (要 read 权限) 配好后下一次运行才有数" };
  const r = await f(`${server}${PATH_CTX_HANDOFF_QUANT}?days=${o.days}&format=json`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  const body = await r.text();
  if (!r.ok) return { at, days: o.days, error: `读交接量化失败: HTTP ${r.status} ${body.slice(0, 200)}` };
  const quant = quantOf(body);
  if (!quant) return { at, days: o.days, error: `读交接量化失败: 接口回的不是交接量化 JSON (缺 days / missing), 不当 0 出报告: ${body.slice(0, 200)}` };
  return { at, days: o.days, quant, suggest: handoffSuggest(quant) };
}

export function reportMd(r: Report): string {
  if (!r.quant || !r.suggest) return `# 交接量化报告\n\n生成: ${r.at}\n\n没生成: ${r.error ?? "未知原因"}\n`;
  return handoffReportMd(r.quant, r.suggest, r.at);
}

export function writeReport(r: Report, out: string): string[] {
  mkdirSync(out, { recursive: true });
  const files = [join(out, `${HANDOFF_REPORT_FILE}.md`), join(out, `${HANDOFF_REPORT_FILE}.json`)];
  writeFileSync(files[0]!, reportMd(r));
  writeFileSync(files[1]!, `${JSON.stringify(r, null, 2)}\n`);
  return files;
}

async function main() {
  const o = reportArgs(process.argv.slice(2));
  const r = await buildReport(o, process.env, fetch as unknown as Fetch);
  const files = writeReport(r, o.out);
  const s = r.suggest;
  console.log(r.error ? `::warning::${r.error}` : `有数 ${s!.have}/${s!.need} 天${s!.ready ? ", 已给阈值建议" : s!.readyOn ? `, 约 ${s!.readyOn} 满` : ", 还没有样本 (原因见报告 无样本原因)"}; 写了 ${files.join(", ")}`);
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, reportMd(r), { flag: "a" });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
