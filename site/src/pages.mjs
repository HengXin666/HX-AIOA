// 二级页: 能力, 插件市场, 文档, 更新日志, 社区, 下载; 数据来自 .gen/content.json (构建时生成)
import { icon, REPO, blob } from "./layout.mjs";

const head = (eyebrow, title, lead) => `<div class="wrap page-head"><div class="eyebrow">${eyebrow}</div><h1 style="font-size:44px">${title}</h1><p class="lead">${lead}</p></div>`;
const ext = (href, text, cls = "btn") => `<a class="${cls}" href="${href}" target="_blank" rel="noopener">${text}</a>`;
const block = (id, ic, title, text, links = "") => `<div class="card" id="${id}"><div class="ic">${icon(ic)}</div><h3>${title}</h3><p>${text}</p>${links ? `<div class="cta" style="margin:16px 0 0">${links}</div>` : ""}</div>`;

export const features = () => `${head("能力", "消息总线 + Agent, 万物皆插件", "四件事撑起 HX-AIOA: 一条总线收齐消息, Agent 在群里动手, 一切行为都能被插件改写, 全部跑在你自己的账号里。")}
<div class="wrap grid g2" style="padding-bottom:88px">
  ${block("bus", "bus", "消息总线", "群聊, @, 合并转发; 邮件, CI, 服务器告警作为插件接进同一条总线, 汇成同一份上下文。推送 ≤ 3 秒到手机, 后台近零耗电。")}
  ${block("agent", "bot", "群里的 Agent", "本地或云端 Agent 进群, 和人一样收发消息; 能读写授权的工作区, 修 bug, 开 PR, 汇报进度。Web 里有 Agent GUI 看计划与改动。")}
  ${block("plugins", "plug", "万物皆插件 = 处处可切面", "提示词, 操作, 权限, 推送, @ 处理, 定时, UI 渲染都是具名切点; 插件和内核用同一套 around 切面叠加改写, 内核不点名任何插件。", ext(blob("docs/design/aop.md"), "切点设计"))}
  ${block("deploy", "cloud", "全私有部署", "服务端跑在你自己的 Cloudflare 账号免费额度里 (红线 ≤ 10%), 计算能放 VPS 的放 VPS; 也可以 docker compose 自己起。", ext(blob("docs/deploy/cloudflare.md"), "部署到 Cloudflare"))}
</div>`;

export function plugins(c) {
  const cards = c.plugins.map((p) => `<div class="card plugin"><div class="top"><div class="av bot">${p.name.slice(0, 1)}</div><div><h3 style="margin:0">${p.name}</h3><span class="muted mono" style="font-size:12px">${p.id} · v${p.version}</span></div></div><p>${p.summary}</p><div class="tags">${[...p.category, ...p.tags].slice(0, 4).map((t) => `<span>${t}</span>`).join("")}${p.clients.map((t) => `<span>${t === "android" ? "安卓" : t === "web" ? "Web" : t}</span>`).join("")}</div></div>`).join("");
  return `${head("插件市场", `官方源 · ${c.plugins.length} 个插件`, "清单由构建时从仓库 plugins/ 生成, 随 main 更新。第三方源与私有源在 App 里添加。")}
<div class="wrap" style="padding-bottom:88px"><div class="grid g3">${cards}</div>
<div class="cta" style="margin-top:28px">${ext(blob("plugins/README.md"), "写一个插件")}</div></div>`;
}

export const docs = () => `${head("文档", "从这里开始", "文档的真源在仓库里, 这里按场景挑出最常用的几篇。")}
<div class="wrap grid g2" style="padding-bottom:88px">
  ${block("start", "rocket", "快速开始", "它是什么, 架构长什么样, 本地怎么跑起来和检查。", ext(blob("README.md"), "阅读 README"))}
  ${block("deploy", "cloud", "自托管部署", "部署到自己的 Cloudflare 账号, 或用 docker compose; 所有环境变量都有文档。", ext(blob("docs/deploy/cloudflare.md"), "Cloudflare") + ext(blob("docs/deploy/docker.md"), "Docker") + ext(blob("docs/deploy/env.md"), "环境变量"))}
  ${block("plugin", "plug", "写插件", "清单, 服务端切面, 视图插槽, 上架官方源或私有源。", ext(blob("plugins/README.md"), "插件指南") + ext(blob("docs/design/ui-kit.md"), "AIOA Kit"))}
  ${block("agent", "term", "Agent 接入", "hxaioa 命令行, 外接令牌, 网关与工作区。", ext(blob("docs/agent-guide.md"), "Agent 指南") + ext(blob("docs/client/cli.md"), "命令行"))}
</div>`;

const TYPE = { feat: "新功能", fix: "修复", perf: "性能", refactor: "重构" };
export function changelog(c) {
  const items = c.changelog.length
    ? c.changelog.map((x) => `<div class="tl"><div class="d mono">${x.date} · <span class="badge">${TYPE[x.type]}${x.scope ? ` · ${x.scope}` : ""}</span></div><div>${x.pr ? `<a href="${REPO}/pull/${x.pr}" target="_blank" rel="noopener">${x.text} <span class="muted">#${x.pr}</span></a>` : x.text}</div></div>`).join("")
    : `<p class="muted">本次构建没有拿到提交历史, 更新日志在 CI 构建时生成。</p>`;
  return `${head("更新日志", "最近合入 main 的变化", "每次合入 main 后自动重建, 取自合入的提交标题; 版本更新说明见各 PR 的「更新说明」。")}
<div class="wrap" style="padding-bottom:88px"><div class="timeline" style="max-width:860px">${items}</div>
<div class="cta">${ext(`${REPO}/releases`, "发布页")}${ext(`${REPO}/pulls?q=is%3Amerged`, "全部合入的 PR")}</div></div>`;
}

export function community(c) {
  const wall = c.contributors.length
    ? c.contributors.map((p) => `<div class="card person"><div class="av${p.agent ? " bot" : ""}">${p.name.slice(0, 1)}</div><div><b>${p.name}</b><span class="muted" style="font-size:12px">${p.commits} 次提交${p.agent ? " · Agent" : ""}</span></div></div>`).join("")
    : `<p class="muted">贡献墙在 CI 构建时从提交历史生成。</p>`;
  return `${head("社区", "一起聊, 一起建", "报问题, 提想法, 写插件, 或者只是来看看 Agent 是怎么开发一个项目的。")}
<div class="wrap" style="padding-bottom:40px"><div class="grid g3">
  ${block("chat", "chat", "社区汇总", "QQ 群筹备中; 现在请到 GitHub 提 issue 或讨论, 应用内也有公开群。", ext(`${REPO}/issues`, "GitHub Issues"))}
  ${block("authors", "code", "插件作者", "写插件, 上架官方源, 私有源或第三方源。", ext(blob("plugins/README.md"), "插件指南"))}
  ${block("oops", "flame", "翻车实录", "踩过的坑, 和因此立下的规矩: 开发规范里的每一条门禁都有来历。", ext(blob("AGENTS.md"), "开发规范"))}
  ${block("roadmap", "map", "路线图", "正在做什么, 下一步做什么, 都在 issue 里。", ext(`${REPO}/issues`, "看 issue"))}
  ${block("sponsor", "coffee", "赞助", "请杯咖啡, 帮忙分担一台服务器。方式待定。")}
  ${block("flow", "book", "开发流程", "这个仓库全部由 Agent 开发: issue, 分支, 验证, PR, 门禁, 独立评审, 合入。", ext(REPO, "看仓库"))}
</div></div>
<section id="wall"><div class="wrap"><div class="eyebrow">贡献墙</div><h2>每一位让 HX-AIOA 变好的人和 Agent</h2><p class="lead">按提交数排序, 每次构建从 git 历史重算。</p><div class="wall" style="margin-top:28px">${wall}</div></div></section>`;
}

export const download = (c) => `${head("下载", "选一个开始", "安卓 App, Web, 或者部署一套你自己的。")}
<div class="wrap grid g3" style="padding-bottom:88px">
  ${block("android", "dl", "安卓 APK", "从 GitHub 发布页下载最新 APK。", ext(`${REPO}/releases`, "发布页", "btn primary"))}
  ${block("web", "globe", "Web 直接打开", "部署好后, 用浏览器打开你自己的服务地址并登录, 不用安装。", ext(`${REPO}/tree/main/docs/deploy/web`, "Web 端说明"))}
  ${block("self", "cloud", "自己部署", `Cloudflare 免费额度或 docker compose。${c.latestCli ? ` 命令行最新 ${c.latestCli}。` : ""}`, ext(blob("docs/deploy/cloudflare.md"), "部署文档"))}
</div>`;
