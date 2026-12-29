# 作用域文件 (#2263)

跟着 项目 / 域 / 群 / 工作区 走的一棵文件树, 放 Agent 之间交接要用的东西: skill, 记忆, wiki 文档, 约束规章。契约 `protocol/src/v1/scoped-files.ts`, 服务端 `server/src/space/`。

## 层与路径

- 层从远到近: 项目 (`project:<id>`), 域 (`domain:<id>`), 群 (`room:<群>`), 工作区 (`workspace:<id>`); 群的位置按项目归属解析 (同共享上下文), 不在项目里的群只有群层。工作区层暂空: 一个群经映射可绑多个工作区, 还没有群到单个工作区的映射
- 路径首段定种类: `skills/<名>/<文件>` (一个 skill 一个目录), `memory/*.md`, `wiki/**`, `context/SKILL.md`; 段里只许字母数字中文 `. _ -`, 不许 `..` 与空段 (`normFilePath`)
- 同路径近层覆盖远层 (`filesCompose`), 被盖住的远层记在 `shadowed`; 树指纹 `filesSha` 只由 (路径, 层, 版本, 正文指纹) 定
- `context/SKILL.md` 就是共享上下文那一层的正文 (`ctx_rev` 最新一版, 不另存一份): 经本接口读, 写, 删, 看历史都转给共享上下文, 与 `/context` 接口同一份; 清空的规章不列
- 上限: 一个文件 `FILE_TEXT_MAX` 字节, 一层 `FILE_COUNT_MAX` 个文件, 规章另受 `CONTEXT_TEXT_MAX`

## 接口

账号走 `/api/v1/chats/{channel}/space`, 外接令牌走 `/api/v1/ctx/space` (群在 `?room=`, PUT 在请求体 `room`), 两扇门同一份处理。

- `GET /api/v1/chats/{channel}/space?have=<上次的 sha>` / `GET /api/v1/ctx/space?room=<群>&have=`: 合成树 `FilesTree {room, sha, same?, files?, layers}`; `have` 等于当前指纹时 `same: true` 且不带 `files` (0 字节正文, 不读存储); `files` 每项带 `editable` (看的人能不能改生效那层的这个文件)
- `GET .../space/raw?level=&path=`: 一层的一个文件的正文 (纯文本), 头 `X-File-Sha` `X-File-Rev`; 没有或已删 404
- `GET .../space/history?level=&path=`: `FileHistoryReply {history}`, 新的在前, 最多 `FILE_HISTORY_MAX` 条; 删也是一版 (`deleted: true`)
- `PUT .../space {level, path, text, reason}`: 写一层的一个文件, 回 `FilePutReply {changed, entry, sha}`; 正文指纹没变不写 (`changed: false`, 0 行); 改规章要写理由
- `DELETE .../space?level=&path=&reason=`: 删一个文件, 留一版修订, 正文不删; 本来就没有的 `changed: false`

外接令牌写要 `send` 权限, 角色按颁发人; 写或删群层 `skills/` 另要 `skills` (写共享 skill) 权限 (#2313, 默认不勾, 子令牌不继承), 没有时 403 并写明去 群信息 → 群里的 Agent → 这个 Agent 的 管理 → 权限 勾上。Agent 能力: `read.space` `read.space-raw` `read.space-history` `msg.space-put` `msg.space-delete`。

## 判权: 切点 `files.write.allow`

入参 `{room, level, scope, path, kind, actor, role, owner, via, perms?}` (`perms` 是外接令牌的权限, 账号门没有), 结果 `{allow, reason?}`。`core:` (`server/src/space/points.ts`): `context/SKILL.md` 沿用 `context.write.allow`; 群层群里的人能写, 外接令牌在群层只写 `memory/` 与 `wiki/`, 令牌有 `skills` 权限时再加 `skills/`; 项目, 域, 工作区层只有主账号。插件在同名切点上包切面收紧或放宽。

## 存储与额度

- 正文按主人的存储路由进 R2 或网盘 (FileStore, 同共享上下文); DO 只有两张小表: `space_file` 每层每个路径一行当前版 (主键 `(scope, path)`), `space_rev` 每次写或删一行 (主键 `(scope, path, rev)`)
- 一次真写: 索引 1 行 + 修订 1 行 + 文件表登记; 重放 0 行
- 各层索引行在同一次唤醒里第一次读后留内存, 只由本 store 写, 写时就地改

## 触发包与转发里的戳

群里有作用域文件 (含规章) 时, 触发包 `CtxTriggerPacket` 多带 `files: {sha}`, `format=text` 在 `shared=` 行之后多一行 `files=<sha> 本群有作用域文件 (skill, 记忆, 文档, 规章), 动手前同步: hxaioa ctx space <群>` (协议 `ctxFilesLine`); 网关转发与做 #N 派活的正文在 `shared=` 行后带同一行。戳只由索引行与共享上下文表头合成, 不读正文; 没有文件时只多一次按主键前缀的查询 (0 行)。

定时巡群的 `GET /api/v1/chat-agent/next` 回应总带 `files: {sha}` (没有文件为 `""`), CLI 与本地清单一样就不发请求; 冷唤醒最多多读各层共享上下文表头与一次索引查询, 之后同一次唤醒 0 读。
