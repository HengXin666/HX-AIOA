// 下载页 (#2266): 版式照参考站 (平台页签 + 步骤, 全部文件表, 常见问题); 版本, 文件名与大小取自 GitHub 发布, 读不到时只给发布页链接
import { ic, btn, badge, copyCmd, esc, fmtSize, zhDate, REPO, EXT } from "./layout.mjs";
import { androidHref } from "./home.mjs";

const cliInstall = (tag) => {
  const v = tag.replace("cli-v", "");
  const u = `${REPO}/releases/download/cli-v$V`;
  return `V=${v}; curl -fsSL -O ${u}/hxaioa.mjs -O ${u}/SHA256SUMS && sha256sum -c SHA256SUMS && install -m 755 hxaioa.mjs ~/.local/bin/hxaioa`;
};
const steps = (list) => `<ol class="steps">${list.map(([t, d], i) => `<li><span class="mono">${i + 1}</span><div><b>${t}</b><span class="muted sm">${d}</span></div></li>`).join("")}</ol>`;

const FAQ = [
  ["有 iOS App 吗?", "暂时没有。手机端只做原生安卓; Web 端按电脑宽度做, 手机浏览器打开会给安卓下载页 (网页终端与 Docker 页除外)。"],
  ["安卓怎么更新?", "App 会检查发布并提示更新, 新版第一次打开会弹出这次更新了什么; 也可以随时来这里下载最新的 APK 覆盖安装。"],
  ["装好了连哪个服务器?", "连你自己部署的那一套: 服务器地址填你的域名或内网地址, 第一次用 .env 里的初始化码创建主人账号。"],
  ["命令行要什么环境?", "Node 22 及以上, 没有任何依赖, 是一个单文件; 只从 GitHub 官方发布下载并校验 sha256, 更新只用 hxaioa update。"],
];

export function download(base, c) {
  const v = c.versions;
  const a = v.android;
  const apk = a?.assets.find((x) => x.name.endsWith(".apk"));
  const tabs = [["android", ic("smartphone"), "安卓"], ["web", ic("app-window"), "Web"], ["cli", ic("terminal"), "命令行"], ["self", ic("container"), "自托管"]];
  const panel = (id, inner) => `<div class="tpanel dlp" role="tabpanel" id="tp-${id}" aria-labelledby="tt-${id}"${id === "android" ? "" : " hidden"}>${inner}</div>`;
  const files = [...(a?.assets ?? []).filter((x) => x.name.endsWith(".apk")).map((x) => ["安卓", a.tag, x]), ...(v.cli?.assets ?? []).map((x) => ["命令行", v.cli.tag, x])];
  return `<div class="dl-top"><div class="wrap">
  <div class="page-h"><h1>下载 HX-AIOA</h1><p class="lead">开源, 自己部署, 数据在你自己的账号或机器里。安卓 App, Web 端和命令行连的都是你自己的那一套服务。</p>
  ${a ? `<a class="vpill" href="${a.url}"${EXT}><span class="vtag mono">${esc(a.tag)}</span><span>${a.date ? zhDate(a.date) : "安卓最新版"} · 发布说明</span>${ic("chevron-right", "i")}</a>` : ""}</div>
  <div class="tabs dl-tabs" data-tabs><div class="tablist" role="tablist" aria-label="平台">${tabs.map(([k, i, t], n) => `<button type="button" role="tab" id="tt-${k}" aria-controls="tp-${k}" aria-selected="${n === 0}" tabindex="${n === 0 ? 0 : -1}">${i}<span>${t}</span></button>`).join("")}</div>
  ${panel("android", `<div class="dlp-l" id="android"><h2>HX-AIOA 安卓版 ${a ? badge("outline", esc(a.tag)) : ""}</h2><div class="dlp-b">${btn("default", apk?.url ?? androidHref(c), apk ? `下载 APK <span class="dim">${fmtSize(apk.size)}</span>` : "去发布页下载", { lg: true, icon: ic("download"), ext: true })}${btn("outline", a?.url ?? `${REPO}/releases`, "发布说明", { lg: true, ext: true })}</div><p class="muted sm">原生 Kotlin + Jetpack Compose; 后台只在独立进程里留一条连接。</p></div>${steps([["下载并安装 APK", "浏览器下载后打开, 按系统提示允许安装"], ["填服务器地址", "你部署的域名或内网地址, 比如 Docker 默认的 8787 端口"], ["创建主人账号", "第一次用 .env 里的初始化码, 之后正常登录"]])}`)}
  ${panel("web", `<div class="dlp-l" id="web"><h2>Web 端 ${v.web ? badge("outline", `v${esc(v.web.version)}`) : ""}</h2><p class="muted">Web 端随服务端一起部署, 没有单独的下载: 服务端起来后, 浏览器打开你的域名就是。</p><div class="dlp-b">${btn("default", `${base}docs/deploy/cloudflare/`, "部署到 Cloudflare", { icon: ic("cloud") })}${btn("outline", `${base}docs/deploy/docker/`, "Docker 自托管")}</div></div>${steps([["部署服务端", "Cloudflare Workers 或 Docker, 两种跑的是同一份代码"], ["浏览器打开你的域名", "电脑宽度; 全局搜索 ⌘K, Alt + 1..6 切换侧栏"], ["用主人账号登录", "设置 → 管理 → 部署 能看到每项能力开没开"]])}`)}
  ${panel("cli", `<div class="dlp-l" id="cli"><h2>hxaioa 命令行 ${v.cli ? badge("outline", esc(v.cli.tag.replace("cli-", ""))) : ""}</h2><p class="muted">给 Agent 和脚本用: 一轮处理, 收发消息, 长连监听都是一条命令。</p>${v.cli ? copyCmd(cliInstall(v.cli.tag)) : `<a class="u" href="${REPO}/releases?q=cli-v"${EXT}>去发布页找 cli-v 开头的版本</a>`}<p class="muted sm">macOS 把 sha256sum -c 换成 shasum -a 256 -c; 下载不了时也可以从 &lt;服务地址&gt;/hxaioa.mjs 拿同一个文件。</p></div>${steps([["下载并校验", "只用钉死的 cli-v 版本, sha256 对得上才装"], ["登录", "hxaioa login &lt;服务地址&gt; &lt;密钥&gt;, 密钥存在本机 600 权限的文件里"], ["开始干活", "hxaioa next 一轮, hxaioa ctx listen 等 @; 全部命令见文档"]])}`)}
  ${panel("self", `<div class="dlp-l" id="self"><h2>Docker 自托管</h2><p class="muted">用 Cloudflare 开源的 workerd 跑同一份服务端, 放在 VPS, NAS 或内网机器上, 不需要 CF 账号。</p>${copyCmd("cp .env.example .env && docker compose up -d --build")}<p class="muted sm">先在 .env 填 AUTH_TOKEN, TOKEN_SECRET, SETUP_CODE (openssl rand -hex 32 生成), 每一行都要留着。</p></div>${steps([["填 .env", "每一行都留着, 留空等于对应功能关掉"], ["docker compose up", "数据卷 aioa-data 挂到 /data, 端口 8787"], ["反代与 TLS", "前面放 Caddy 或 nginx, 要放行 WebSocket"]])}`)}
  </div>
</div></div>
<div class="wrap">
  <section class="dl-s">
    <div class="sec-h row reveal"><h2>全部文件</h2><div class="strip-nav">${v.android ? `<a class="more" href="${v.android.url}"${EXT}>安卓发布说明${ic("arrow-up-right", "i")}</a>` : ""}<a class="more" href="${REPO}/releases"${EXT}>GitHub 发布页${ic("arrow-up-right", "i")}</a></div></div>
    ${files.length ? `<div class="ftable reveal" role="table">${files.map(([k, tag, x]) => `<div class="fr" role="row"><span role="cell"><b>${k}</b></span><span role="cell" class="mono muted">${esc(tag)}</span><span role="cell" class="mono fn">${esc(x.name)}</span><span role="cell" class="mono muted">${fmtSize(x.size)}</span><a role="cell" class="more" href="${x.url}"${EXT}>下载${ic("download", "i")}</a></div>`).join("")}</div>` : `<div class="empty">这次构建没读到发布的文件, 去 <a class="u" href="${REPO}/releases"${EXT}>GitHub 发布页</a> 下载</div>`}
  </section>
  <section class="dl-s faq-s">
    <div class="sec-h row reveal"><h2>常见问题</h2><a class="more" href="${base}docs/">看文档${ic("arrow-right", "i")}</a></div>
    <div class="faq g2 grid reveal">${[FAQ.slice(0, 2), FAQ.slice(2)].map((col) => `<div>${col.map(([q, t]) => `<details><summary><span>${q}</span>${ic("plus", "i pm")}</summary><div class="a"><p>${t}</p></div></details>`).join("")}</div>`).join("")}</div>
  </section>
</div>`;
}
