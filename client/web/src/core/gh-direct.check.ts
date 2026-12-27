const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
const { ghRead } = await import("./gh-direct");
const { GITHUB_DIRECT_MISS_MS, githubDirectPath } = await import("@hx-aioa/protocol");

// #1354: GitHub 只读数据先直连 hxoad, 404 记下几小时不试, 连不上读 Hub 快照, 写操作与历史不直连
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
same(githubDirectPath("/api/v1/github/trend?tz=Asia%2FShanghai&repo=a%2Fb"), "/v1/github/trend?tz=Asia%2FShanghai&repo=a%2Fb", "走势直连");
same(githubDirectPath("/api/v1/github/repos/a/b"), "/v1/github/repos/a/b", "仓库详情直连");
same(githubDirectPath("/api/v1/github/repos/a/b/history"), null, "历史不直连");
same(githubDirectPath("/api/v1/github/sync"), null, "同步不直连");
same(githubDirectPath("/api/v1/github/quota"), null, "额度不直连");

const NOW = Date.parse("Fri 2026-12-25 4:00 AM UTC (UTC+00:00)");
const tok = { token: "hxov1.x.y", exp: NOW + 86_400_000, hosts: [{ conn: "vps", name: "vps", base: "https://vps" }] };
let hubCalls = 0;
const hub = async <T>(p: string) => ((hubCalls += 1), { from: "hub", p } as T);
const urls: string[] = [];
const deps = (status: number | "down", now = NOW) => ({
  now,
  hub,
  token: async () => tok,
  fetch: async (u: string) => {
    urls.push(u);
    if (status === "down") throw new Error("连不上");
    return new Response(status === 200 ? JSON.stringify({ from: "vps" }) : "", { status });
  },
});

const a = await ghRead("/api/v1/github/daily?days=14", deps(200));
same([a.via, a.data, hubCalls], ["direct", { from: "vps" }, 0], "直连有数据: 不请求 Hub");
same(urls.at(-1), "https://vps/v1/github/daily?days=14", "路径换成 hxoad 的");

// #2074: 走势 (总览与单仓库) 也先直连, 不再只读 Hub 的低频快照
const t = await ghRead("/api/v1/github/trend?tz=Asia%2FShanghai", deps(200));
same([t.via, urls.at(-1), hubCalls], ["direct", "https://vps/v1/github/trend?tz=Asia%2FShanghai", 0], "走势直连优先");
// 模块名放变量里: web 的 tsconfig 没有 node 类型
const FS: string = "node:fs";
const { readFileSync } = (await import(FS)) as { readFileSync: (u: URL, enc: "utf8") => string };
for (const f of ["src/ui/overview/Dev.tsx", "src/ui/resources/Github.tsx"]) {
  const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
  same([/ghApi<GithubTrendResult>/.test(src), /\bapi<GithubTrendResult>/.test(src)], [true, false], `${f} 的走势走 ghApi`);
}

const b = await ghRead("/api/v1/github/trend?tz=UTC", deps("down"));
same([b.via, hubCalls], ["hub", 1], "连不上: 读 Hub 快照, 页面不空");

const c = await ghRead("/api/v1/github/repos", deps(404));
same([c.via, hubCalls], ["hub", 2], "hxoad 还没这组接口: 读快照");
const n = urls.length;
const d = await ghRead("/api/v1/github/repos", deps(200, NOW + 60_000));
same([d.via, urls.length - n], ["hub", 0], "404 之后几小时内不再试直连");
const e = await ghRead("/api/v1/github/repos", deps(200, NOW + GITHUB_DIRECT_MISS_MS + 1));
same(e.via, "direct", "过了时限再试直连");

const f = await ghRead("/api/v1/github/sync", deps(200));
same(f.via, "hub", "写操作照旧走 Hub");
console.log("gh-direct.check: 通过");
export {};
