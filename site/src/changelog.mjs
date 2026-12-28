// 更新日志 (#2266): 与 App 更新页同源 (合入 PR 的 ## 更新说明, 一天一版); 左侧版本轨道吸附跟随, 按端与功能区筛选 (查询串), 每版锚点
import { ic, badge, chip, esc, zhDate, REPO, EXT } from "./layout.mjs";

const KIND = { feat: ["新增", "ok"], fix: ["修复", "warn"], perf: ["优化", "info"], other: ["改进", "secondary"] };
const CLIENTS = [["", "全部"], ["android", "安卓"], ["web", "Web"]];
const FOLD = 12;
const CLIENT_TAG = { android: "安卓", web: "Web" };

const item = (x, extra) => {
  const [k, cls] = KIND[x.kind] ?? KIND.other;
  const kindBadge = cls === "secondary" ? badge("secondary", k) : badge("ghost", k, cls);
  return `<li class="cl-i${extra ? " x" : ""}" data-item data-area="${esc(x.area)}" data-client="${x.client ?? ""}">${kindBadge}<span class="cl-t">${esc(x.text)}${x.client ? ` <span class="cl-c">${CLIENT_TAG[x.client]}</span>` : ""}</span>${x.pr ? `<a class="cl-pr mono" href="${REPO}/pull/${x.pr}"${EXT}>#${x.pr}</a>` : ""}</li>`;
};

function version(v, i, areas) {
  const groups = areas.map((a) => [a, v.items.filter((x) => x.area === a)]).filter(([, l]) => l.length);
  let n = 0;
  const body = groups.map(([a, list]) => `<div class="cl-g${n >= FOLD ? " gx" : ""}" data-group><div class="cl-a">${esc(a)}<span class="mono" data-gcount>${list.length}</span></div><ul>${list.map((x) => item(x, n++ >= FOLD)).join("")}</ul></div>`).join("");
  return `<article class="cl-v reveal" id="v${v.version}" data-version>
  <header class="cl-vh"><a class="cl-ver" href="#v${v.version}"><h2>v${v.version}</h2></a>${i === 0 ? badge("ghost", "最新", "warn") : ""}<span class="muted sm">${zhDate(v.date)} · <span data-vcount>${v.items.length}</span> 条</span></header>
  <p class="cl-sum">${esc(v.summary)}</p>
  <div class="cl-body${v.items.length > FOLD ? " folded" : ""}" data-body>${body}</div>
  ${v.items.length > FOLD ? `<button type="button" class="btn ghost sm cl-more" data-unfold>${ic("chevron-down")}<span>展开其余 ${v.items.length - FOLD} 条</span></button>` : ""}
</article>`;
}

function rail(list) {
  const months = [];
  for (const v of list) {
    const m = v.date.slice(0, 7);
    if (!months.length || months.at(-1)[0] !== m) months.push([m, []]);
    months.at(-1)[1].push(v);
  }
  return months.map(([m, vs]) => `<div class="rail-m">${Number(m.slice(0, 4))}年${Number(m.slice(5))}月</div>${vs.map((v) => `<a class="rail-i" href="#v${v.version}" data-rail="v${v.version}"><span class="mono">v${v.version}</span><span class="mono muted">${v.date.slice(5)}</span></a>`).join("")}`).join("");
}

export function changelog(base, c) {
  const list = c.releases;
  const SRC = { prs: "取自合入 PR 的更新说明, 与 App 里的更新页同一份", git: "暂时读不到 PR 的更新说明, 这里列的是提交标题", none: "" };
  if (!list.length) {
    return `<div class="wrap"><div class="page-h"><h1>更新日志</h1><p class="lead">安卓与 Web 每一版改了什么, 最新的在最前面。</p></div><div class="empty">这次构建没读到更新记录 (需要 GitHub 访问或完整的 git 历史), 去 <a class="u" href="${REPO}/pulls?q=is%3Amerged"${EXT}>GitHub 看合入的 PR</a></div></div>`;
  }
  const all = list.flatMap((v) => v.items);
  const areas = [...new Set(c.areas)].filter((a) => all.some((x) => x.area === a));
  const nClient = (k) => (k ? all.filter((x) => !x.client || x.client === k).length : all.length);
  const latest = list[0];
  return `<div class="cl-top"><div class="wrap">
  <div class="page-h"><h1>更新日志</h1><p class="lead">安卓与 Web 每一版改了什么, 合入当天 (北京时间) 一版, 最新的在最前面。${SRC[c.releasesSource]}。</p></div>
  <div class="cl-f" data-cl-filter>
    <div class="chips seg" role="group" aria-label="按端筛选">${CLIENTS.map(([k, t]) => chip("soft", `data-client-chip="${k}" aria-pressed="${k === ""}"`, `${t}<span class="n" data-n>${nClient(k)}</span>`)).join("")}</div>
    <div class="chips areas" role="group" aria-label="按功能区筛选">${chip("outline", 'data-area-chip="" aria-pressed="true"', "全部功能区")}${areas.map((a) => chip("outline", `data-area-chip="${esc(a)}" aria-pressed="false"`, `${esc(a)}<span class="n" data-n>${all.filter((x) => x.area === a).length}</span>`)).join("")}</div>
  </div>
</div></div>
<div class="wrap cl">
  <nav class="rail" aria-label="全部版本"><div class="rail-h">全部版本 <span class="mono muted">${list.length}</span></div><div class="rail-l" data-rail-list>${rail(list)}</div></nav>
  <div class="cl-main">
    <div class="cl-hero reveal"><div><span class="eyebrow">${ic("sparkles")}最新一版</span><h2>v${latest.version}</h2><p class="muted">${zhDate(latest.date)} · ${esc(latest.summary)}</p></div><a class="btn secondary" href="#v${latest.version}"><span>看这一版</span>${ic("arrow-down")}</a></div>
    ${list.map((v, i) => version(v, i, [...new Set(c.areas)])).join("")}
    <div class="empty" data-cl-empty hidden>这样筛没有更新<br><button type="button" class="btn outline sm" data-cl-clear><span>清除筛选</span></button></div>
  </div>
</div>`;
}
