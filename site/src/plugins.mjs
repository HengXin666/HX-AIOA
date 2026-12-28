// 插件市场 (#2266): 分类页签带计数, 搜索 (⌘K 外的本页搜索, 按 / 聚焦), 排序, 每个插件一页 (清单里的事实: 端, 版本, 作者, 权限, 动作)
import { ic, badge, chip, esc, kbd, REPO, EXT } from "./layout.mjs";
import { clientBadges, CLIENT_LABEL } from "./home-more.mjs";

const SORTS = [["rec", "推荐"], ["updated", "最近更新"], ["name", "名称"]];

const card = (p, base) =>
  `<a class="card mk" href="${base}plugins/${p.id}/" data-item data-cats="${esc(p.category.join("|"))}" data-text="${esc([p.name, p.summary, p.id, p.author, ...p.tags].join(" ").toLowerCase())}" data-order="${p.order}" data-updated="${p.updated ?? ""}" data-name="${esc(p.name)}">
  <div class="mk-h"><span class="tile lg">${ic(p.icon || "puzzle")}</span><div class="mk-t"><h3>${esc(p.name)}</h3><span class="muted sm">${esc(p.author)} · <span class="mono">v${esc(p.version)}</span></span></div>${ic("arrow-up-right", "i go")}</div>
  <p>${esc(p.summary)}</p>
  <div class="mk-f">${clientBadges(p.clients)}${p.server ? badge("secondary", "服务端") : ""}${p.agent ? badge("secondary", "带 Agent") : ""}<span class="mk-u muted mono">${p.updated ? p.updated : ""}</span></div>
</a>`;

export function market(base, c) {
  const cats = [...new Set(c.plugins.flatMap((p) => p.category))];
  const tab = (k, t, n) => chip("soft", `role="tab" data-cat="${esc(k)}" aria-selected="${k === ""}"`, `${t}<span class="n">${n}</span>`);
  return `<div class="mk-top"><div class="wrap">
  <div class="page-h"><h1>插件市场</h1><p class="lead">邮件, GitHub, 网盘, 待办都是插件。官方源的 ${c.plugins.length} 个插件, 在 App 的 插件 页一键启用; 也能挂私有源或第三方源。</p>
    <label class="search mk-search">${ic("search")}<input type="search" placeholder="搜插件名, 说明, 标签" data-mk-search aria-label="搜索插件">${kbd("/")}</label></div>
  <div class="mk-bar">
    <div class="chips utabs" role="tablist" aria-label="分类">${tab("", "全部", c.plugins.length)}${cats.map((k) => tab(k, esc(k), c.plugins.filter((p) => p.category.includes(k)).length)).join("")}</div>
    <div class="seg" role="group" aria-label="排序">${SORTS.map(([k, t], i) => `<button type="button" data-sort="${k}" aria-pressed="${i === 0}">${t}</button>`).join("")}</div>
  </div>
</div></div>
<div class="wrap">
  <div class="grid g3 mk-grid" data-mk-grid>${c.plugins.map((p) => card(p, base)).join("")}</div>
  <div class="empty" data-mk-empty hidden>没有找到匹配的插件<br><button type="button" class="btn outline sm" data-mk-clear><span>清除筛选</span></button></div>
  <div class="grid g3 mk-make">
    <a class="card mk-link" href="${base}docs/plugins/">${ic("puzzle")}<span><b>写一个插件</b><span class="muted sm">清单格式, 扩展点与视图插槽</span></span>${ic("chevron-right", "i")}</a>
    <a class="card mk-link" href="${REPO}/tree/main/templates/plugin-index"${EXT}>${ic("git-fork")}<span><b>开自己的插件源</b><span class="muted sm">第三方源模板, 复制到你的仓库</span></span>${ic("arrow-up-right", "i")}</a>
    <a class="card mk-link" href="${base}docs/api/plugins/">${ic("code-xml")}<span><b>插件接口</b><span class="muted sm">安装, 启用, 服务端插件与数据</span></span>${ic("chevron-right", "i")}</a>
  </div>
</div>`;
}

const row = (k, v) => (v ? `<div class="kv"><dt>${k}</dt><dd>${v}</dd></div>` : "");

export function pluginPage(base, c, p) {
  const i = c.plugins.indexOf(p);
  const prev = c.plugins[i - 1];
  const next = c.plugins[i + 1];
  const eng = Object.entries(p.engines).map(([k, v]) => `<span class="mono">${esc(k === "aioa" ? "协议" : CLIENT_LABEL[k] ?? k)} ${esc(v)}</span>`).join("<br>");
  const perms = p.permissions.length ? p.permissions.map((x) => `<code>${esc(x)}</code>`).join(" ") : "";
  const actions = p.actions.length
    ? `<h2 class="pd-h2" id="actions">Agent 与脚本能调的动作 <span class="muted mono">${p.actions.length}</span></h2><div class="pd-acts">${p.actions.map((a) => `<div class="pd-act"><code>${esc(a.id)}</code><b>${esc(a.title)}</b><span class="muted sm">${esc(a.summary)}</span></div>`).join("")}</div>`
    : "";
  return `<div class="wrap pd">
  <nav class="crumb" aria-label="路径"><a href="${base}plugins/">插件市场</a>${ic("chevron-right", "i")}<span>${esc(p.name)}</span></nav>
  <header class="pd-top">
    <span class="tile xl">${ic(p.icon || "puzzle")}</span>
    <div class="pd-t"><h1>${esc(p.name)}</h1><p class="lead">${esc(p.summary)}</p><div class="pd-b">${clientBadges(p.clients)}${p.category.map((x) => badge("secondary", esc(x))).join("")}${p.tags.map((x) => badge("ghost", `#${esc(x)}`)).join("")}</div></div>
    <div class="pd-cta"><a class="btn default" href="${p.source}"${EXT}>${ic("github")}<span>看源码</span></a><a class="btn outline" href="${base}docs/plugins/"><span>怎么启用</span></a></div>
  </header>
  <div class="pd-grid">
    <article class="pd-main prose">${p.readme || `<p class="muted">这个插件还没有说明文档。</p>`}${actions}</article>
    <aside class="pd-side">
      <dl class="card kvs">
        ${row("版本", `<span class="mono">v${esc(p.version)}</span>`)}
        ${row("作者", `<a class="u" href="https://github.com/${esc(p.author)}"${EXT}>${esc(p.author)}</a>`)}
        ${row("最近更新", p.updated ? `<span class="mono">${p.updated}</span>` : "")}
        ${row("插件 id", `<code>${esc(p.id)}</code>`)}
        ${row("端", p.clients.map((k) => CLIENT_LABEL[k] ?? k).join(", "))}
        ${row("最低版本", eng)}
        ${row("权限", perms)}
        ${row("服务端代码", p.server ? "有, 随服务端部署" : "")}
        ${row("自带 Agent", p.agent ? `${esc(p.agent.name)}<br><span class="muted sm">${esc(p.agent.schedule)}</span>` : "")}
        ${row("数据集合", p.collections ? `${p.collections} 个` : "")}
        ${row("监听事件", p.listens.length ? p.listens.map((x) => `<code>${esc(x)}</code>`).join(" ") : "")}
      </dl>
      <a class="card mk-link" href="${REPO}/blob/main/plugins/${p.id}/plugin.json"${EXT}>${ic("code-xml")}<span><b>plugin.json</b><span class="muted sm">完整清单</span></span>${ic("arrow-up-right", "i")}</a>
    </aside>
  </div>
  <nav class="pn">${prev ? `<a class="card" href="${base}plugins/${prev.id}/"><span class="muted sm">上一个</span><b>${esc(prev.name)}</b></a>` : "<span></span>"}${next ? `<a class="card r" href="${base}plugins/${next.id}/"><span class="muted sm">下一个</span><b>${esc(next.name)}</b></a>` : ""}</nav>
</div>`;
}
