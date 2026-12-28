import { filesCompose, FILE_LEVELS, PATH_CHATS, type ContextView, type FileEntry, type FileLevel, type FileRevision, type FilesTree } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import { chats } from "../../../core/chats";
import { MOCK_ME, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import InfoPage from "./InfoPage";

// ?mock=space (#2263): 群信息 → 文件 (作用域文件为主, 聊天附件分段); 默认是成员小明: 本群层能写, 项目 / 域层只读, 工作区层空着; &as=owner 用主人
// 视图状态都在查询串, 直接拼: &slv=project 分层, &sfl=room&sfp=memory/交接.md 打开预览, &sm=edit|history|delete 弹层模式, &srv=<版> 历史里那一版, &sm=new 新建, &sv=chat 聊天附件; &theme=light 浅色
// 历史的并排对比要本机缓存过上一版: 先在编辑里存一版再进历史 (截图脚本这样走)
const CH = "100008";
const MIN = 60_000;
const now = Date.now();
const owner = new URLSearchParams(location.search).get("as") === "owner";
const me = owner ? MOCK_USERS[0]! : MOCK_USERS[1]!;
const hx = { id: MOCK_ME, name: "恒心" };
const ag = { id: "ctx:ctx_c9", name: "架构开发-经验沉淀落地" };
const SCOPE: Record<FileLevel, string> = {
  project: "project:j:hxoa",
  domain: "domain:d:dev",
  room: `room:${CH}`,
  workspace: "workspace:w:hxoa",
};

const BODY: Record<string, string> = {
  "project|skills/review/SKILL.md": "---\nname: review\ndescription: 合入前怎么审一个 PR\n---\n\n# review\n\n- 先读 issue 的验收清单\n- 只跑改动涉及的测试\n",
  "room|skills/review/SKILL.md": "---\nname: review\ndescription: 本群审 PR 的口径 (盖住项目层)\n---\n\n# review (本群)\n\n1. 先读 issue 验收清单, 逐条对截图\n2. **Cloudflare 额度** 是第一约束: 不加轮询\n3. 只跑改动涉及的测试, 全量交给 CI\n",
  "room|skills/review/checklist.md": "# 审查清单\n\n- [ ] 亮暗主题都截了\n- [ ] 键盘可达\n",
  "domain|skills/deploy/SKILL.md": "---\nname: deploy\ndescription: 服务端部署与核版本\n---\n\n# deploy\n\n合入后跑部署, 核 `version.json`。\n",
  "room|memory/交接.md": "# 交接\n\n- 作用域文件的服务端 (f1) 与 CLI (f2) 并行在做, 契约在 `protocol/src/v1/scoped-files.ts`\n- 截图在 sandbox 里起不来 chromium, 要在本机截\n\n| 谁 | 做什么 |\n| --- | --- |\n| f1 | 服务端 |\n| f3 | Web |\n",
  "project|memory/约定.md": "# 项目约定\n\n提交信息用中文 conventional, 带 issue 号。\n",
  "project|wiki/架构/作用域文件.md": "# 作用域文件\n\n层: 项目, 域, 群, 工作区; 同路径近层覆盖远层。\n\n```ts\nfilesCompose(entries)\n```\n",
  "domain|wiki/上线清单.md": "# 上线清单\n\n1. 部署\n2. 核版本\n3. 群里回一句\n",
  "domain|context/SKILL.md": "## 能做\n\n- 读仓库与群上下文\n\n## 不能做\n\n- 不推共享分支\n",
};
// 每个文件被 PUT 换下来的旧正文 (新到旧): 历史里上一版的指纹取它, 本机缓存过的就能并排对比
const PREV: Record<string, string[]> = {};
const META: Record<string, { by: typeof hx; at: number; rev: number; why?: string }> = {
  "room|skills/review/SKILL.md": { by: ag, at: 12, rev: 3 },
  "room|memory/交接.md": { by: ag, at: 4, rev: 5 },
  "room|skills/review/checklist.md": { by: hx, at: 30, rev: 1 },
};
const sha = (s: string) =>
  [...s]
    .reduce((h, c) => Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0, 2166136261)
    .toString(16)
    .padStart(8, "0");
const kindOf = (p: string) => (p.startsWith("skills/") ? "skill" : p.startsWith("memory/") ? "memory" : p.startsWith("wiki/") ? "wiki" : "context") as FileEntry["kind"];
const entryOf = (k: string): FileEntry => {
  const [level, path] = k.split("|") as [FileLevel, string];
  const m = META[k] ?? { by: hx, at: 60 * 26, rev: 1 };
  return {
    level,
    scope: SCOPE[level],
    path,
    kind: kindOf(path),
    rev: m.rev,
    sha: sha(BODY[k]!),
    size: new TextEncoder().encode(BODY[k]!).length,
    by: m.by,
    at: now - m.at * MIN,
  };
};
const canWrite = (l: FileLevel) => l === "room" || owner;
function tree(have: string | null): FilesTree {
  const entries = Object.keys(BODY).map(entryOf);
  const files = filesCompose(entries, (e) => canWrite(e.level) && e.kind !== "context");
  const s = sha(files.map((f) => `${f.path}@${f.level}.${f.rev}.${f.sha}`).join("|"));
  const layers = FILE_LEVELS.map((level) => ({
    level,
    scope: SCOPE[level],
    count: entries.filter((e) => e.level === level).length,
  }));
  return have === s ? { room: CH, sha: s, same: true, layers } : { room: CH, sha: s, files, layers };
}
const history = (level: FileLevel, path: string): FileRevision[] => {
  const e = entryOf(`${level}|${path}`);
  return Array.from({ length: e.rev }, (_, i) => ({
    level,
    scope: e.scope,
    path,
    rev: e.rev - i,
    sha: i === 0 ? e.sha : PREV[`${level}|${path}`]?.[i - 1] !== undefined ? sha(PREV[`${level}|${path}`]![i - 1]!) : sha(`old ${path} ${e.rev - i}`),
    size: e.size,
    by: i ? (i % 2 ? hx : ag) : e.by,
    reason: i ? `第 ${e.rev - i} 版: 补一条` : (META[`${level}|${path}`]?.why ?? "补明截图在本机做"),
    at: e.at - i * 90 * MIN,
    deleted: false,
  }));
};
const CTX: ContextView = {
  room: CH,
  rev: 2,
  sha: "12846e65",
  text: BODY["domain|context/SKILL.md"],
  sections: [],
  layers: [],
  history: [],
  last: null,
  impact: { agents: 2, acked: 1, behind: 1 },
  acks: [],
} as unknown as ContextView;
const file = (seq: number, name: string, size: number, mime: string, who: typeof hx, at: number) => ({
  id: `e${seq}`,
  seq,
  ts: now - at * MIN,
  kind: "event",
  channel: CH,
  priority: "happening",
  source: who,
  data: {
    title: "",
    severity: "info",
    file: { id: `f${seq}`, name, size, mime },
  },
});
const MESSAGES = [file(1, "发版回归清单.pdf", 1_204_224, "application/pdf", hx, 300), file(2, "build-258.log", 48_213, "text/plain", ag, 120)];

mockApi(me, (path, init, url) => {
  const method = init?.method ?? "GET";
  if (path === PATH_CHATS)
    return {
      chats: [
        {
          channel: CH,
          title: "需求开发总群",
          updated: now,
          role: owner ? "owner" : "member",
          members: 8,
        },
      ],
    };
  if (path.endsWith(`/chats/${CH}/space/raw`)) {
    const k = `${url.searchParams.get("level")}|${url.searchParams.get("path")}`;
    return BODY[k] === undefined
      ? Response.json({ error: "这一层没有这个文件" }, { status: 404 })
      : new Response(BODY[k], {
          headers: { "x-file-sha": sha(BODY[k]), "x-file-rev": "1" },
        });
  }
  if (path.endsWith(`/chats/${CH}/space/history`))
    return {
      history: history(url.searchParams.get("level") as FileLevel, url.searchParams.get("path")!),
    };
  if (path.endsWith(`/chats/${CH}/space`)) {
    if (method === "PUT") {
      const b = JSON.parse(String(init?.body)) as {
        level: FileLevel;
        path: string;
        text: string;
        reason: string;
      };
      const k = `${b.level}|${b.path}`;
      if (!canWrite(b.level)) return Response.json({ error: "只有主人能写这一层" }, { status: 403 });
      if (BODY[k] === b.text) return { changed: false, entry: entryOf(k), sha: tree(null).sha };
      const rev = k in BODY ? (META[k]?.rev ?? 1) + 1 : 1;
      if (k in BODY) PREV[k] = [BODY[k]!, ...(PREV[k] ?? [])];
      BODY[k] = b.text;
      META[k] = { by: { id: me.id, name: me.display ?? me.name }, at: 0, rev, why: b.reason };
      return { changed: true, entry: entryOf(k), sha: tree(null).sha };
    }
    if (method === "DELETE") {
      delete BODY[`${url.searchParams.get("level")}|${url.searchParams.get("path")}`];
      return { ok: true };
    }
    return tree(url.searchParams.get("have"));
  }
  if (path.endsWith(`/chats/${CH}/context`)) return CTX;
  if (path.includes("/messages")) return { messages: MESSAGES, head: 2 };
  if (path.endsWith("/presence")) return { online: [MOCK_ME], seen: {} };
  if (path.endsWith(`/chats/${CH}/members`))
    return {
      members: MOCK_USERS.slice(0, 3).map((u, i) => ({
        id: u.id,
        name: u.name,
        display: u.display,
        role: i ? "member" : "owner",
        joined: now,
      })),
    };
  return undefined;
});

export default function SpaceHarness() {
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      void mockSignIn().then(async () => {
        await chats.loadChats().catch(() => undefined);
        setReady(true);
      }),
    [],
  );
  return (
    <TooltipProvider>
      {ready ? (
        <div className="flex h-dvh w-full">
          <div className="flex min-w-0 flex-1 flex-col">
            <InfoPage channel={CH} page="files" />
          </div>
        </div>
      ) : null}
    </TooltipProvider>
  );
}
