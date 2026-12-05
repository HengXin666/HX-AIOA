// 铃铛数据道 (#426) 自测: node --import tsx src/core/data-strip.check.ts (不进应用包)
import { stripRows } from "./data-strip";
import { cfDraft, githubDraft, viewFigs } from "./data-strip-derive";
import { mockStripInput } from "./data-strip-mock";
import { NOT_REPORTED, staleWarn, stripBadge } from "./data-strip-model";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const NOW = Date.now();
let n = 0;
const t = (cond: unknown, what: string) => (ok(cond, what), n++);

const quiet = stripRows(mockStripInput(true), NOW);
const ids = quiet.map((r) => r.id);
t(same(ids, ["host:nas-01", "host:vps", "metric:router", "cf", "github", "space:servers", "page:hengxin666.mmb:board", "page:hengxin666.metro:metro", "space:widgets:hengxin666.cloud-agent", "page:hengxin666.hxoa:hxoa"]), `没有告警也每个来源一行, 未上报的排在后面: ${ids.join(", ")}`);
t(quiet.every((r) => r.level === "ok" || r.level === "idle") && stripBadge(quiet) === 0, "没有告警时没有行是警告, 标签不出数");
const ca = quiet.find((r) => r.id === "space:widgets:hengxin666.cloud-agent")!;
t(!ca.reported && ca.figs.length === 0 && ca.seen !== undefined, "只有可视化没有数据的空间也有行, 未上报 + 最近一次看到");
t(quiet.find((r) => r.id.startsWith("page:hengxin666.hxoa"))?.note === NOT_REPORTED, "界面里挑不出数字的页面写未上报");
t(same(quiet.find((r) => r.id === "space:servers")?.figs.map((f) => f.label), ["CPU", "磁盘"]), "空间声明了 kpi 就只取声明的组件, 按声明顺序");
t(same(quiet.find((r) => r.id === "github")?.figs.map((f) => f.value), ["6", "3", "12 天"]) && quiet.find((r) => r.id === "github")?.spark?.length === 14, "GitHub: 今天提交, 开着的 PR, 连续天数, 两周走势");
t(same(quiet.find((r) => r.id === "host:nas-01")?.figs.map((f) => f.value), ["12%", "63%", "82%"]), "主机: CPU, 内存, 磁盘");

const loud = stripRows(mockStripInput(false), NOW);
const rank = { danger: 0, warning: 1, ok: 2, idle: 3 } as const;
t(loud.every((r, i) => i === 0 || rank[loud[i - 1]!.level] <= rank[r.level]), "有告警的行置顶, 严重在警告前");
const nas = loud.find((r) => r.id === "host:nas-01")!;
t(nas.level === "danger" && nas.alerts.length === 1 && nas.alerts[0]!.group === "Uptime Kuma", "推送的 critical 按 subject 挂到主机行");
const vps = loud.find((r) => r.id === "host:vps")!;
t(vps.level === "danger" && vps.warns.some((w) => w.text === "离线" && !w.derived) && vps.alerts.length === 1, "离线主机是严重, Beszel 的磁盘告警挂在它下面");
const cf = loud.find((r) => r.id === "cf")!;
t(cf.level === "warning" && cf.warns[0]?.derived && cf.figs[0]?.label === "DO 写入", "CF 额度用到八成推断为警告, 最紧的一项排第一");
const gh = loud.find((r) => r.id === "github")!;
t(gh.alerts.length === 1 && gh.events.length === 2, "GitHub 事件挂到 GitHub 行, 只有 warning 算告警");
const sv = loud.find((r) => r.id === "space:servers")!;
t(sv.warns.some((w) => w.derived && w.text.includes("没更新")) && sv.warns.some((w) => w.text.startsWith("磁盘 88")), "空间: 过了组件的 warn 线, 超过刷新间隔两倍没新值, 都是推断");
const price = loud.find((r) => r.id.startsWith("page:hengxin666.mmb"))!;
t(price.warns.some((w) => !w.derived && w.text.includes("登录失效")) && price.figs.length === 3, "界面的警告提示条是来源自己说的告警, stats 给重点数字");
t(loud.some((r) => r.id === "source:daily" && r.kind === "source"), "认不出归属的推送来源单独成行");
t(stripBadge(loud) === loud.filter((r) => r.level === "danger" || r.level === "warning").length && stripBadge(loud) >= 5, "标签数是有告警的来源行数");

const metro = viewFigs(mockStripInput(true).pages[1]!.view.data!);
t(metro.declared && same(metro.figs.map((f) => f.label), ["下一班", "拥挤"]) && metro.figs[0]!.delta?.text === "准点", "界面写了 kpi 就用它, 不再从 stats 里挑");
t(staleWarn(NOW - 2 * 60_000, 60_000, NOW) === null && staleWarn(NOW - 3 * 60_000, 60_000, NOW)?.derived === true, "超过间隔两倍才推断没更新");
t(cfDraft({ status: 403 }) === null && githubDraft({ status: 404 }) === null && githubDraft({ status: 403 }) === null, "看不到的接口 (不是主人, 没启用插件) 不出行");
t(cfDraft({ busy: true })?.loading === true, "还在取时是加载中, 不算告警");
console.log(`data-strip ${n} 项通过`);
