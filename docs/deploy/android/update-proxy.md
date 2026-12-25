# 安卓: 自动更新与订阅代理

## 自动更新

- CI 每次发布 `android-<编号>`, 附带完整 APK, 最近 3 个版本到新版本的增量补丁, 以及 `update.json`。
- app 读取 `releases/latest/download/update.json`: 本机 APK 的 sha256 命中某个补丁起点就下增量补丁, 否则下完整包; 合成后再校验一次 sha256。
- 与订阅刷新合并为一次 "维护", 不单独设闹钟: 搭看门狗闹钟, 亮屏, 网络变化这些已有的唤醒, 距上次超过 6 小时才检查; 设置页也能手动检查。
- `update.json` 的 `notes` 为每行一条 "- 标题", `changes` 为 `[{ "title", "sha", "pr"? }]`, 由 CI 用 `tools/release_notes.py` 从上一个发布标签以来的提交 / PR 标题生成。新版本首次启动弹一次 "更新内容" 底部抽屉, 我 → 更新 → 更新动态 可看全部历史 (见 [release-notes.md](../../features/release-notes.md)), 检查更新时设置页也显示待安装版本的说明。
- 打开 App (回到前台) 时: 设置 → 更新 里 "打开时自动检查更新" (默认开) 打开且距上次检查超过 6 小时, 直接查 GitHub API `releases/latest` (带 ETag, 304 不计入未认证 60 次/小时限额, 不经过我们的服务端), 标签 `android-N` 的 N 即 versionCode; 有新版且满足 "自动下载" (仅 Wi-Fi / 任意网络 / 关) 就后台下载到私有目录 (`.part` 续传, 校验大小和 sha256 后改名), 下好后弹 "新版本已就绪"。后台维护的检查同样受这两个开关约束。
- 安装统一走 PackageInstaller 会话, Android 12+ 请求 `USER_ACTION_NOT_REQUIRED`。上一次是本 app 自己装的 (本 app 是安装来源) 才能免确认; 第一次 (从浏览器装的) 需要确认一次, MIUI 也可能强制确认。系统要确认时 App 在前台直接拉起确认界面, 否则发通知; 成功 / 失败 / 取消都有提示, 会话建不起来才退回系统安装界面。
- 补丁格式 HXPATCH1: bsdiff 的三段数据改用 zlib 压缩, 手机端只依赖 `java.util.zip`。生成与自检见 `tools/release.py`。

## 订阅代理

- 内置 mihomo (Clash Meta) 内核, CI 下载固定版本放到 `jniLibs/arm64-v8a/libmihomo.so`, 由 `:link` 进程以子进程拉起。
- 订阅解析交给内核: Clash YAML, base64 分享链接等常见格式都支持。
- 本机只监听 `127.0.0.1`: 17890 为 SOCKS/HTTP 混合端口, 17891 为控制接口 (带随机密钥)。
- 生命周期: 打开 "消息长连接也走代理" 时内核常驻; 关闭时按需启动 (`ProxyDemand.ensure`: 更新检查直连失败重试, 下载安装包, 打开设置页), 空闲 5 分钟且没有活动连接就停掉。
- 优选: 不再定时测速。内核启动时测一次, 长连接断开时 (10 秒防抖) 测, 内核持续运行超过 6 小时后的下一次按需使用时再测。只测当前节点 (`providers/proxies/sub/{节点}/healthcheck`), 不通才逐个换, 先试 hysteria2 / tuic (一条 QUIC 承载全部流量), 第一个通的就用 (#258)。不用 `group/delay`: 它让每个节点同时建一次上游会话, 机场按碰过的节点汇总在线数, 会顶过在线上限被踢。选择由内核 `store-selected` 落盘, 重启直接沿用。
- 单实例: 重启内核先等旧进程退出; 上次 `:link` 被杀后残留的内核按 pid 结束再起新的, 不用热重载 (`PUT /configs` 不关旧的上游会话, 实测一分钟后仍占着)。`node tools/proxy-upstream-check.mjs` 用真 mihomo 数上游连接。
- 所有对外请求 (长连接, 更新下载) 统一从 `Net` 取客户端; 内核没起来时自动退回直连, 不丢消息。
- 内置浏览器也走这个内核, 见 [内置浏览器](../../client/android/browser.md)。

## 代价

- 长连接走代理时内核常驻约几十 MB 内存; 不走代理时按需启动, 平时不占内存。耗电测量方法见 [耗电测量](../../client/android/battery.md)。
- 长连接多一跳, 延迟取决于节点。设置里可以关闭 "消息长连接也走代理", 只让更新等其他请求走代理。
