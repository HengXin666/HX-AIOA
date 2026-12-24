// 资源子项走注册表 (#1359): node --import tsx client/web/src/core/res-nav.check.ts (不进应用包)
import { Cloud, Container, HardDrive, Monitor, SquareTerminal } from "lucide-react";
import drive from "../../../../plugins/hengxin666.drive/plugin.json";
import github from "../../../../plugins/hengxin666.github/plugin.json";
import hosts from "../../../../plugins/hengxin666.hosts/plugin.json";
import { GithubIcon } from "../ui/kit/agent-icon";
import { resSub } from "../ui/shell/host-icons";
import { resNav } from "./res-nav";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
type M = Parameters<typeof resNav>[0][number];
const mountsOf = (...ms: { contributes: { mounts: unknown[] } }[]) => ms.flatMap((m) => m.contributes.mounts as M[]);
const ALL = mountsOf(hosts, github, drive);
const shape = (owner: boolean, ms: M[] = ALL) => resNav(ms, owner).map(resSub).map((s) => [s.id, s.label, s.path.join("/"), s.icon, !!s.owner]);

// 改前 nav.tsx 写死的资源子项 (id, 名字, 路由段, 图标, 只给主人), 顺序也一样
const BEFORE = [
  ["#hosts", "主机", "hosts", Monitor, false],
  ["#cf", "CF 额度", "cf", Cloud, true],
  ["#github", "GitHub", "gh", GithubIcon, false],
  ["#drive", "网盘", "drive", HardDrive, false],
  ["#term", "终端", "term", SquareTerminal, true],
  ["#docker", "Docker", "docker", Container, true],
];
const same = (a: unknown[][], b: unknown[][]) => a.length === b.length && a.every((r, i) => r.every((v, j) => v === b[i]![j]));
ok(same(shape(true), BEFORE), "三个插件都启用, 主人看到的子项与改前一模一样");
ok(same(shape(false), BEFORE.filter((r) => !r[4])), "成员看不到 CF 额度, 终端, Docker");
ok(!shape(true, mountsOf(hosts, drive)).some((r) => r[0] === "#github"), "停用 GitHub 插件 (没有它的挂载) 就没有 GitHub");
ok(!shape(true, mountsOf(hosts, github)).some((r) => r[0] === "#drive"), "停用网盘插件就没有网盘");
ok(same(shape(true, []), [BEFORE[1]!]), "没有任何挂载时只剩宿主的 CF 额度");
ok(shape(false, []).length === 0, "成员没有挂载时什么都没有");
const dup = [...ALL, { slot: "res.nav", host: "res.gh", title: "我的 GitHub", order: 99 } as M];
ok(shape(true, dup).filter((r) => r[0] === "#github").length === 1 && shape(true, dup).find((r) => r[0] === "#github")![1] === "GitHub", "两个插件声明同一原生页只留排前的一个");
ok(!shape(true, [{ slot: "res.nav", host: "res.cf", title: "假 CF", order: 1 } as M]).some((r) => r[1] === "假 CF"), "插件声明宿主 core 条目不生效");
ok(resNav([{ slot: "res.nav", host: "res.gh", title: "GitHub", order: 30, icon: "star" } as M], true).find((e) => e.host === "res.gh")?.icon === "star", "插件写了 icon 才换图标");
console.log(`res-nav: ${n} 项通过`);
