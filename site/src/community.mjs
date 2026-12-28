// 社区页与贡献者页 (#2266): 只列真实渠道 (GitHub issue 模板, 讨论区仅在仓库开着时), 贡献者按人合并, GitHub 头像或 Agent 品牌标志
import { ic, fn, avatar, personHref, chip, esc, kbd, REPO, ISSUE_NEW, EXT, blob, head } from "./layout.mjs";

const PAGE = 24;
const anchor = (p) => p.key.replace(":", "-");
const span = (p) => (p.first && p.last ? `${p.first} — ${p.last}` : p.kind === "agent" ? "Agent" : p.login ? `@${p.login}` : "");
const counts = (p) => `<b class="mono">${p.commits.toLocaleString("en-US")}</b><span>次提交${p.prs ? ` · ${p.prs} 个 PR` : ""}</span>`;

function stats(c) {
  const people = c.contributors;
  const agents = people.filter((p) => p.kind === "agent").length;
  const prs = people.every((p) => p.prs == null) ? null : people.reduce((s, p) => s + (p.prs ?? 0), 0);
  const list = [[people.length, "位贡献者"], [agents, "个 Agent"], prs != null ? [prs, "个合入的 PR"] : [people.reduce((s, p) => s + p.commits, 0), "次提交"], [c.releases.length, "个版本"]];
  return list.filter(([n]) => n).map(([n, t]) => `<div class="st"><b class="mono">${n.toLocaleString("en-US")}</b><span>${t}</span></div>`).join("");
}

export function community(base, c) {
  const top = c.contributors.slice(0, 12);
  const ch = (href, icon, t, d, tag = "") => `<a class="card chn" href="${href}"${EXT}><span class="tile lg">${icon}</span><span class="chn-b"><b>${t}${tag}</b><span class="muted sm">${d}</span></span>${ic("arrow-up-right", "i")}</a>`;
  return `<div class="cl-top cm-top"><div class="wrap">
  <div class="page-h cm-h"><h1>社区</h1><p class="lead">HX-AIOA 在 GitHub 上开源, 反馈, 讨论和代码都在那里; 被采纳的 issue 和合入的 PR 一样算贡献。</p></div>
</div></div>
<div class="wrap">
  <div class="grid g3 chns joined reveal">
    ${ch(`${REPO}/issues/new?template=bug.yml`, ic("bug"), "报告缺陷", "错误或异常行为, 附截图, 录屏和日志定位更快")}
    ${ch(`${REPO}/issues/new?template=feature.yml`, ic("lightbulb"), "提功能需求", "写清为什么需要, 怎样才算完成")}
    ${ch(c.repo.discussions ? `${REPO}/discussions` : `${REPO}/issues/new?template=question.yml`, ic("message-circle"), c.repo.discussions ? "讨论区" : "提问与讨论", c.repo.discussions ? "使用上的疑问与设计讨论" : "使用上的疑问, 设计讨论或想法")}
    ${ch(REPO, fn("github"), "GitHub 仓库", "Star, Watch 新版本, 读开发规范", c.repo.stars != null ? ` <span class="muted mono sm">${c.repo.stars.toLocaleString("en-US")} star</span>` : "")}
    ${ch(`${REPO}/releases.atom`, ic("rss"), "发布订阅", "安卓与命令行每次发布的 Atom 订阅")}
    ${ch(`${REPO}/pulls?q=is%3Apr+is%3Amerged`, ic("git-pull-request"), "合入的 PR", "每个 PR 写着为什么改和更新说明")}
  </div>
  <section class="cm-s" id="authors">
    ${head("", "参与进来", "仓库全部由 Agent 开发, 人也一样能参与: 提需求, 报缺陷, 写插件, 都按同一套规范走。")}
    <div class="grid g3">
      <a class="card how reveal" href="${base}docs/plugins/"><span class="how-n mono">01</span><b>写一个插件</b><span class="muted sm">插件与内核走同一套切面和视图插槽, 上架官方源或挂自己的源</span></a>
      <a class="card how reveal d1" href="${blob("AGENTS.md")}"${EXT}><span class="how-n mono">02</span><b>读开发规范</b><span class="muted sm">万物皆插件, CF 额度红线, 更新说明, 每个 PR 都按它审</span></a>
      <a class="card how reveal d2" href="${ISSUE_NEW}"${EXT}><span class="how-n mono">03</span><b>开一个 issue</b><span class="muted sm">现状, 为什么要改, 方案, 验收; 没上下文的人也能接手</span></a>
    </div>
  </section>
  ${top.length ? `<section class="cm-s" id="wall">
    <div class="sec-h row reveal"><div><h2>贡献者</h2><p class="lead">按人合并, 用 GitHub 头像; Agent 用品牌标志。</p></div><a class="more" href="${base}contributors/">全部 ${c.contributors.length} 位${ic("arrow-right", "i")}</a></div>
    <div class="grid g4 wall reveal">${top.map((p) => `<a class="card who" href="${base}contributors/#${anchor(p)}">${avatar(p, 40)}<span><b>${esc(p.name)}</b><span class="muted sm">${counts(p).replace(/<[^>]+>/g, " ").trim()}</span></span></a>`).join("")}</div>
  </section>` : ""}
</div>`;
}

export function contributorsPage(base, c) {
  const people = c.contributors;
  const orbit = people.slice(0, 18).map((p, i, a) => `<a class="orb" href="#${anchor(p)}" style="--a:${Math.round((360 / a.length) * i)}deg" title="${esc(p.name)}">${avatar(p, 44)}</a>`).join("");
  const humans = people.filter((p) => p.kind === "human").length;
  const card = (p, i) => `<a class="card rk${i >= PAGE ? " more-x" : ""}" id="${anchor(p)}" href="${personHref(p)}"${EXT} data-item data-kind="${p.kind}" data-text="${esc(`${p.name} ${p.login} ${p.brand ?? ""}`.toLowerCase())}"><span class="rk-n mono">${String(i + 1).padStart(2, "0")}</span>${avatar(p, 40)}<span class="rk-b"><b>${esc(p.name)}</b><span class="muted sm">${esc(span(p))}</span></span><span class="rk-c">${counts(p)}</span></a>`;
  return `<div class="cb-hero"><div class="wrap cb-in">
  <div class="cb-c"><h1>每一位让 HX-AIOA<br>变好的人和 Agent</h1><p class="lead">合入的提交都算, 从第一次提交数到现在。同一个人的多个署名并成一人; 认不出 GitHub 账号又不是 Agent 的署名不上墙${c.contributorsHidden ? ` (这次有 ${c.contributorsHidden} 个)` : ""}。</p><div class="sts">${stats(c)}</div></div>
  <div class="orbit" aria-hidden="true"><div class="orbit-r">${orbit}</div></div>
</div></div>
<div class="wrap">
  ${people.length ? `<div class="cb-bar">
    <div class="chips" role="tablist" aria-label="按身份">${chip("soft", 'role="tab" data-kind-tab="" aria-selected="true"', `全部<span class="n">${people.length}</span>`)}${chip("soft", 'role="tab" data-kind-tab="human" aria-selected="false"', `人<span class="n">${humans}</span>`)}${chip("soft", 'role="tab" data-kind-tab="agent" aria-selected="false"', `Agent<span class="n">${people.length - humans}</span>`)}</div>
    <label class="search">${ic("search")}<input type="search" placeholder="名字或 GitHub 账号" data-cb-search aria-label="搜索贡献者">${kbd("/")}</label>
  </div>
  <div class="grid g3 ranks" data-cb-grid>${people.map(card).join("")}</div>
  <div class="empty" data-cb-empty hidden>没有找到这个人<br><button type="button" class="btn outline sm" data-cb-clear><span>清除筛选</span></button></div>
  ${people.length > PAGE ? `<div class="cb-more"><button type="button" class="btn secondary" data-cb-more><span>显示全部 ${people.length} 位</span>${ic("chevron-down")}</button></div>` : ""}` : `<div class="empty">这次构建没读到贡献者 (需要 git 历史或 GitHub 访问), 去 <a class="u" href="${REPO}/graphs/contributors"${EXT}>GitHub 贡献者页</a></div>`}
  <div class="grid g3 cb-x">
    <a class="card how" href="${REPO}/pulls"${EXT}>${ic("git-pull-request")}<b>提一个 PR</b><span class="muted sm">合入主线就会出现在这里</span></a>
    <a class="card how" href="${ISSUE_NEW}"${EXT}>${ic("bug")}<b>报一个问题</b><span class="muted sm">被采纳的 issue 一样是贡献</span></a>
    <div class="card how">${ic("users")}<b>名字怎么来的</b><span class="muted sm">提交邮箱里带 GitHub 账号的按账号合并, 同名同邮箱也并; Agent 按名字认品牌; 构建时生成, 不收集别的信息</span></div>
  </div>
</div>`;
}
