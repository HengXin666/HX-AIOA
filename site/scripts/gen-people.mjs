// 贡献者 (#2220): noreply 邮箱带 GitHub id, 同 id / 同名 / 同邮箱并成一人用 GitHub 头像; 名字认得出 Agent 品牌的按品牌并成一个
// 每人: 提交数, 合入 PR 数 (squash 提交标题带 (#N) 的), 第一次与最近一次提交; 认不出 GitHub 账号又不是 Agent 的不上墙 (不画首字母圆)
import { BRANDS } from "../src/icons.gen.mjs";

const NOREPLY_RE = /^(\d+)\+([^@]+)@users\.noreply\.github\.com$/i;
const PR_RE = /\(#\d+\)\s*$/;
const WALL_MAX = 120;

const brandOf = (name) => {
  const n = name.toLowerCase();
  const hit = Object.entries(BRANDS).find(([k, b]) => new RegExp(`(^|[^a-z])(${k}|${b.title.toLowerCase().replace(/[^a-z0-9 ]/g, "")})([^a-z]|$)`).test(n));
  return hit?.[0] ?? null;
};

function union() {
  const parent = new Map();
  const find = (k) => {
    if (!parent.has(k)) parent.set(k, k);
    const p = parent.get(k);
    return p === k ? k : find(p);
  };
  const join = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  return { find, join, keys: () => [...parent.keys()] };
}

const bump = (acc, r) => {
  acc.commits += 1;
  if (PR_RE.test(r.subject)) acc.prs += 1;
  if (!acc.first || r.date < acc.first) acc.first = r.date;
  if (!acc.last || r.date > acc.last) acc.last = r.date;
};

export function contributors(git, gh) {
  const rows = [];
  for (const line of git(["log", "--format=%an%x09%ae%x09%cs%x09%s", "HEAD"]).split("\n")) {
    const [name, email, date, subject = ""] = line.split("\t");
    if (name && date) rows.push({ name, email, date, subject });
  }
  // 没有 git 历史 (本地只拷了文件) 时只用 contributors 接口的人与提交数
  if (!rows.length) {
    const list = gh.map((u) => ({ key: `gh:${u.id}`, name: u.login, login: u.login, avatar: `https://avatars.githubusercontent.com/u/${u.id}`, kind: "human", brand: null, commits: u.commits, prs: null, first: null, last: null }));
    return { list: list.slice(0, WALL_MAX), hidden: 0, source: "api" };
  }
  const u = union();
  const login = new Map(gh.map((x) => [x.id, x.login]));
  for (const x of gh) u.join(`n:${x.login.toLowerCase()}`, `id:${x.id}`);
  const agents = new Map();
  const humans = [];
  for (const r of rows) {
    const nr = NOREPLY_RE.exec(r.email);
    const brand = nr ? null : brandOf(r.name);
    if (brand) {
      const a = agents.get(brand) ?? { key: `agent:${brand}`, name: BRANDS[brand].title, login: "", avatar: "", kind: "agent", brand, commits: 0, prs: 0, first: "", last: "" };
      bump(a, r);
      agents.set(brand, a);
      continue;
    }
    r.key = `n:${r.name.toLowerCase()}`;
    u.join(`e:${r.email.toLowerCase()}`, r.key);
    if (nr) {
      u.join(r.key, `id:${nr[1]}`);
      u.join(`n:${nr[2].toLowerCase()}`, `id:${nr[1]}`);
      if (!login.has(Number(nr[1]))) login.set(Number(nr[1]), nr[2]);
    }
    humans.push(r);
  }
  const idOf = new Map(u.keys().filter((k) => k.startsWith("id:")).map((k) => [u.find(k), Number(k.slice(3))]));
  const people = new Map();
  const hiddenKeys = new Set();
  for (const r of humans) {
    const id = idOf.get(u.find(r.key));
    if (!id) {
      hiddenKeys.add(u.find(r.key));
      continue;
    }
    const p = people.get(id) ?? { names: new Map(), commits: 0, prs: 0, first: "", last: "" };
    bump(p, r);
    p.names.set(r.name, (p.names.get(r.name) ?? 0) + 1);
    people.set(id, p);
  }
  const list = [...people].map(([id, p]) => ({
    key: `gh:${id}`,
    name: [...p.names].sort((a, b) => b[1] - a[1])[0][0],
    login: login.get(id) ?? "",
    avatar: `https://avatars.githubusercontent.com/u/${id}`,
    kind: "human",
    brand: null,
    commits: p.commits,
    prs: p.prs,
    first: p.first,
    last: p.last,
  }));
  const all = [...list, ...agents.values()].sort((a, b) => b.commits - a.commits);
  return { list: all.slice(0, WALL_MAX), hidden: hiddenKeys.size, source: "git" };
}
