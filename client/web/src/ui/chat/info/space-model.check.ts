// 作用域文件页的纯逻辑自测: node --import tsx client/web/src/ui/chat/info/space-model.check.ts (不进应用包)
import { filesCompose, type FileEntry, type FileLevel } from "@hx-aioa/protocol";
import { langOf, newFilePath, parseSpaceUrl, revDiff, rowEditable, rowsOf, shadowText, spaceDirIds, spaceNodes, spaceSearch, writableLevels } from "./space-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const by = { id: "u", name: "恒心" };
const e = (level: FileLevel, path: string, kind: FileEntry["kind"]): FileEntry => ({
  level,
  scope: `${level}:x`,
  path,
  kind,
  rev: 1,
  sha: `${level}-${path}`,
  size: 10,
  by,
  at: 1,
});
const entries = [e("project", "skills/review/SKILL.md", "skill"), e("room", "skills/review/SKILL.md", "skill"), e("project", "wiki/规范.md", "wiki"), e("room", "memory/交接.md", "memory"), e("domain", "context/SKILL.md", "context")];
const files = filesCompose(entries, (x) => x.level === "room");
const layers = [
  { level: "project" as const, scope: "project:p", count: 2 },
  { level: "domain" as const, scope: "domain:d", count: 1 },
  { level: "room" as const, scope: "room:1", count: 2 },
  { level: "workspace" as const, scope: "workspace:w", count: 0 },
];

const all = rowsOf(files, "all");
ok(all.length === 4, "合成: 同路径只留一份");
const skill = all.find((r) => r.path.startsWith("skills/"))!;
ok(skill.level === "room" && shadowText(skill) === "盖住 项目层", "本群的 skill 盖住项目层");
const nodes = spaceNodes(all, true);
ok(nodes.map((n) => n.path).join() === "skills/,memory/,wiki/,context/", "顶层按种类排: skills/ memory/ wiki/ context/");
ok(nodes[0]!.children![0]!.path === "skills/review/" && nodes[0]!.children![0]!.children![0]!.row === skill, "skill 一个名字一个目录");
ok(spaceDirIds(nodes).length === 5 && nodes[0]!.count === 1, "目录 id 全部可展开, 目录计数是下面的文件数");
const noCtx = spaceNodes(rowsOf(files, "room"), true);
ok(noCtx.at(-1)!.path === "context/" && noCtx.at(-1)!.children![0]!.ctx === true && !noCtx.at(-1)!.children![0]!.row, "这层没有规章时常在一个占位叶子");
ok(
  spaceNodes(rowsOf(files, "room"), false).every((n) => n.kind !== "context"),
  "分层没有规章时不出规章目录",
);
const deep = spaceNodes(
  [
    { ...skill, path: "wiki/架构/b.md", kind: "wiki" },
    { ...skill, path: "wiki/a.md", kind: "wiki" },
  ],
  false,
);
ok(deep[0]!.children!.map((n) => n.name).join() === "架构,a.md", "目录里先目录后文件");

ok(langOf("memory/交接.md") === "markdown" && langOf("a/b.JSON") === "json" && langOf("x/README") === "plaintext", "编辑器语言按扩展名");
const hist = [
  { sha: "c", deleted: false },
  { sha: "b", deleted: false },
  { sha: "a", deleted: false },
];
const body: Record<string, string> = { c: "v3", b: "v2" };
const got = (i: number) => revDiff(hist, i, (s) => body[s]);
ok(got(0).value === "v3" && got(0).original === "v2", "最新一版对上一版");
ok(got(1).value === "v2" && got(1).original === undefined, "上一版正文取不到时是 undefined");
ok(got(2).value === undefined && got(2).original === "", "第一版的上一版是空");
ok(revDiff([{ sha: "c", deleted: true }, ...hist.slice(1)], 0, (s) => body[s]).value === "", "删除的一版是空");

const proj = rowsOf(files, "project");
ok(proj.length === 2, "项目层: 自己生效的一份加被盖住的一份");
const covered = proj.find((r) => r.coveredBy)!;
ok(covered.path === "skills/review/SKILL.md" && shadowText(covered) === "被 本群层 盖住" && !covered.entry, "被盖住的远层只知道路径");
ok(rowsOf(files, "workspace").length === 0, "空层没有行");

ok(writableLevels({ layers, files }, false).join() === "room", "成员只能写本群层");
ok(writableLevels({ layers, files }, true).join() === "project,domain,room,workspace", "主人能写本群所在的每层");
ok(!rowEditable(covered, ["room"]) && rowEditable(covered, ["project", "room"]), "被盖住的远层按我能不能写那层");
ok(
  !rowEditable(
    all.find((r) => r.kind === "context")!,
    ["domain"],
  ),
  "规章走共享上下文子页, 不在这里改",
);

ok(newFilePath("memory", "交接 记录") === null, "名字带空格不合法");
ok(newFilePath("memory", "交接") === "memory/交接.md", "记忆补 .md");
ok(newFilePath("skill", "review") === "skills/review/SKILL.md", "skill 一个目录一个 SKILL.md");
ok(newFilePath("skill", "a/b") === null, "skill 名不带斜杠");
ok(newFilePath("wiki", "设计/接口") === "wiki/设计/接口.md", "文档可带子目录");
ok(newFilePath("wiki", "../x") === null, "不许 ..");

const s = parseSpaceUrl("?slv=project&sfl=room&sfp=memory%2F%E4%BA%A4%E6%8E%A5.md&sm=edit&x=1");
ok(s.tab === "project" && s.open?.path === "memory/交接.md" && s.mode === "edit" && s.view === "space" && s.rev === null, "地址读回视图状态");
ok(parseSpaceUrl("?sm=history&srv=3").rev === 3 && parseSpaceUrl("?srv=0").rev === null && parseSpaceUrl("?srv=x").rev === null, "历史看哪一版");
ok(parseSpaceUrl("?slv=bad&sm=zz").tab === "all" && parseSpaceUrl("?sm=zz").mode === null, "认不得的值回默认");
ok(
  spaceSearch("?x=1&sv=chat", {
    view: "space",
    tab: "all",
    open: null,
    mode: null,
    rev: null,
  }) === "?x=1",
  "默认值不写进地址, 别的参数留着",
);

console.log(`space-model: ${n} 项通过`);
