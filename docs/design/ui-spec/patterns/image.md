# 模式: 头像, 图标, 图片 (#535 #536)

什么时候读: 显示或更换任何对象的头像 / 图标, 选图, 裁剪, 上传, 发图片消息, 换壁纸, 看大图。总原则见 [README.md](README.md)。

## 1. 交互 (两端一样)

一个对象, 一个入口, 一种操作。账号, 工作区, 项目, 域, 群, 发送者 / 成员的头像只用 `KitAvatarEdit` 画, 在哪一页都一样:

| 手势 | 能改 | 不能改 |
| --- | --- | --- |
| 点头像 | 打开 `KitImageViewer` 看大图, 底部动作 "更换" | 打开 `KitImageViewer` 看大图; 没有图时不响应 |
| 点头像 (还没设图) | 直接更换 | 不响应 |
| 长按头像 (Web: 按住 500ms) | 直接更换 | 同点头像 |

- 更换 = `KitImagePicker` 选图并裁成 1:1 圆形 → 本地预览立刻换上 (乐观显示, 带上传进度圈) → 上传 → 改对象资料。失败退回原图, toast "没换成: <原因>"。
- 页头, 资料页, 资料卡, 设置页的 "头像" 项, 切换器里当前对象的头像, 都直接放 `KitAvatarEdit`, 不再做 "进设置 → 图标行 → 弹层" 的第二条路。设置页的头像项就是同一个件。
- 列表行里的小头像 (行高内) 不单独响应手势, 整行的点按与长按归列表行 (`list-row.md`) 与长按 / 右键 (`context-menu.md`) 模式; 行的长按菜单若有 "更换头像", 调的是下面的 `saveFace`, 与 `KitAvatarEdit` 同一条管线, 不另做弹层。
- 谁能改只看服务端给的权限 (`manage`, `canEditProfile`, 本人), 客户端不自己推断。
- 没图时的兜底仍按 `KitAvatar`: 认不出品牌的 Agent 画按种子选的内置二次元头像 (#757, `AnimeFace`, 协议 `animeAvatarIndex`, 切点 `ui.avatar.fallback`; 种子是 Agent 生成的种子或来源 id), 系统发送者, 推送来源, 邮件与 "系统通知" 群画琉璃圆 + 按来源的单色图形 (#859, 切点 `ui.sender.face` 的 `core:sender-look`, 认不出的 Agent 仍走上面 `ui.avatar.fallback`), 真人与认不出的非账号来源画人形 `FACE_GLYPH`, 群与工作区 / 项目 / 域画 `PLACE_GLYPH`; 不写首字。接入的 Agent 第一次接入时服务端经切点 `agent.face.generate` 给它生成一张 (存种子), 用户设的图优先。

## 2. 选图管线 (唯一一条)

选图 → 本地裁剪 (只在内存里, 不上传原图) → 压缩 → 交给调用方上传 → 乐观显示, 失败回滚并 toast。

| 用途 | `crop` | 裁剪 | 输出 |
| --- | --- | --- | --- |
| 头像 / 图标 | `avatar` | 必裁, 1:1 圆形取景, 可拖动缩放 | 256x256, Web JPEG 0.9, 安卓 WebP 90 |
| 动图头像 (#2129) | `avatar` | 同上; 多帧 GIF 时弹窗出 "保留动画" 开关 (默认开, 关掉只取第一帧) | Web: 逐帧裁成 256 方形 GIF (切点 `ui.avatar.crop`, 协议 `gifCrop`, 在 Worker 里跑), 超过 512KB 先降到 192 / 128 再隔帧合并延时; 安卓暂仍转静态; 显示: 列表, 消息, 成员行的 `KitAvatar` 只画首帧, 正下方 "GIF" 小标 (24px 以下不画标), 资料卡, 设置, 群资料等 `KitAvatarEdit` 入口与大图里在动 |
| 壁纸 | `screen` | 必裁, 按当前屏幕宽高比 | 长边 2160 以内, 质量 0.85 |
| 消息图片 | `optional` | 默认不裁, 预览里可点 "裁剪"; 可多选 | 长边 2048 以内, 质量 0.85; GIF 原样 |
| 原样 | `none` | 不裁 | 只压到长边 2048 |

- 拖进来或粘贴的图片 (Web 聊天) 走同一个压缩, 调 `prepare`, 不另写。
- 选文件 (非图片, 网盘, 终端上传) 不归本模式, 照常用文件选择。

## 3. Kit 件 (契约)

登记在 `protocol/src/v1/ui-kit.ts`, 两端都已实现 (Web #543, 安卓 #535 第 2 期), check:kit 核对两端。名字两端相同。

### KitImagePicker

根上挂一次, 页面用钩子取。

- Web: `client/web/src/ui/kit/image-picker.tsx`, 从 `kit/index.ts` 导出。
  - `<KitImagePicker>{app}</KitImagePicker>`: 持有隐藏的文件输入与裁剪对话框 (HX-UI `ImageCropper`)。固定比例 (头像, 壁纸) 的取景容器与框同比例, 框不能拉, 拖动与方向键挪的是图片, 下方缩放滑块与滚轮 / 双指同步, 保存的是框里看到的那块 (#860); 消息图片自由裁剪照旧拖边角。规则在 `image-pick-model.ts` 的 `cropBehavior`。
  - `useKitImagePicker(): { pick(o: KitPickOptions): Promise<KitPicked[]>; prepare(files: File[], o: KitPickOptions): Promise<KitPicked[]> }`, 取消时给 `[]`。
- 安卓: kit 包 (HX-UI-KT 仓的 `KitImagePicker.kt`, 裁剪页 `KitImageCrop.kt`, 规格表 `KitImageModel.kt`, #1107) 放裁剪界面与接口, 系统选图与 WebP / JPEG 编码在 App 的 `ui/ImagePickerHost.kt` (kit 是 commonMain, 碰不到 ActivityResult), 根上 `ImagePickerRoot` 挂一次。消息图片的 "裁剪" 没有拖边角, 用比例键换 原比例 / 1:1 / 4:3 / 3:4 / 16:9 再拖动缩放。
  - `@Composable fun KitImagePicker(host: KitImageSource, content: @Composable () -> Unit)`: 提供 `LocalKitImagePicker`; App 根上传 `ImagePickerHost` 的实现, 画廊传假实现。
  - `@Composable fun rememberKitImagePicker(): suspend (KitPickOptions) -> List<KitPicked>`, 取消时给空表。
- 共用的形:
  - `KitPickOptions = { crop: "avatar" | "screen" | "optional" | "none"; multiple?: boolean }` (安卓 `KitCrop` 枚举同名小驼峰: `Avatar` `Screen` `Optional` `None`); `multiple` 只对 `optional` / `none` 生效。
  - `KitPicked = { blob / bytes, mime, width, height, preview }`: Web `blob: Blob` 与 `preview` (object URL, 用完 revoke); 安卓 `bytes: ByteArray` 与 `preview: ImageBitmap`。

### KitAvatarEdit

- Web: `<KitAvatarEdit face={Face} name="名字" label="群头像" size={KitAvatarSize?} src={大图 url?} onSave={(img: KitPicked) => Promise<void>} badge? />`, 不给 `onSave` 就是只读。
- 安卓: `KitAvatarEdit(face: Face, size: Dp, label: String, src: ImageBitmap? = null, onSave: (suspend (KitPicked) -> Unit)?, modifier, seed, progress: Float? = null, badge: Boolean = false)`; 安卓的图都是位图, 大图不给就用 `face.photo`; `progress` 给后台续传 (`AvatarUploads`) 的进度, 离开页面再回来也有进度圈。
- 件内管: 点 / 长按手势, 打开 `KitImageViewer`, 调 `KitImagePicker` (`crop = avatar`), 乐观预览与进度圈, 失败回滚与 toast。头像本身仍由 `KitAvatar` 画。

### KitImageViewer

- Web: `<KitImageViewer images={[{ src, alt }]} index={0} open onClose actions={[{ label, icon, onSelect }]} />`。
- 安卓: `KitImageViewer(images: List<KitImage>, index: Int, onClose: () -> Unit, actions: List<KitViewerAction>, menu: (Int) -> List<KitMenuItem>)`, `KitImage(bitmap: ImageBitmap?, alt, failed, file)` (`file` 是本机原文件路径, 有就分享原文件); 截图与画廊画 `KitImageViewerBody`。
- 缩放, 拖动, 双击放大 / 复位, 多张时左右翻页 (安卓没放大时横滑也翻); 返回键 / Esc / 点空白关闭; 主要动作放底部 (更换, 保存, 发到群), 分享一类放右上 ⋯ 次级菜单, 点图本身只看图 (#1090)。头像, 群聊消息图片 (文件卡), 云 Agent 图片, 网盘图片 (同一文件夹左右翻), 群相册, 回合卡宫格, 插件界面与信息流详情里的图片 (`KitMedia` 件内点开, 右下角 "看大图" 标, #666) 都用它; 安卓任何图片都不再点了就交给外部应用。
- 切点 (#578): 整个查看器包在 `Point("ui.image.viewer")`; 右上 ⋯ 的项是切点 `ui.image.menu`, 切面 `KitImageMenuAdvice = (image, next) -> 项` 经 `LocalKitImageMenu` 一层层包 (后挂的在外层, 最里层是调用方的 `menu`), App 根上 (`ImagePickerRoot`) 挂默认切面 `core:image-share` (`ui/ImageShare.kt`): "分享" 与 "用其他应用打开", 有原文件交原文件, 没有就把看到的图存成 PNG。来源不同的入口不写 "交给系统还是 App 内看" 的分支。Web 端的 ⋯ 菜单是跟进 (#1090)。

### KitMedia

- Web: `<KitMedia url alt? height? onOpen? />` (插件界面 `image` 节点); 安卓同名。
- 一律固定比例框 (#2625, 比例与宽取 `client/web/src/ui/kit/layout.ts` 的 `KIT_RATIO` / `KIT_W`), 圆角与边框同海报: 取到原图后按宽高分三种框, 高比宽大 15% 以上是竖框 2:3 宽 12rem (`object-cover`), 宽比高大 15% 以上是横框 16:9 占满但最宽 40rem (`object-contain` 放在 muted 底上, 截图不被裁), 否则方框 12rem; 取到前按竖框画同尺寸骨架 (muted 底 + `animate-pulse`), 取到后换成对应的框。
- 给了 `height` (协议字段) 时高按它, 宽按框比例; 右下角 "看大图" 标, 点开 `KitImageViewer`; 取不到退回 "图片: 说明" 链接行。
- 段 (`section`) 的第一个节点是图且后面还有内容时 (番剧详情, 声优页的 [图, 资料, 简介]), 渲染器排成左图右文 (`pview/MediaLead.tsx`, 图列宽 12rem, 图文间距 20px), 容器窄于 36rem 时上下排; 只有一张图的段照常。

### KitAlbum

- Web: `<KitAlbum tiles={[{ key, src, alt, caption?, wait?, note? }]} cols? max? onOpen={(i) => ...} />` (`src` 是 undefined 还在取, null 取不到); 安卓: `KitAlbum(tiles: List<KitAlbumTile>, modifier, cols, max, onOpen)`, `KitAlbumTile(key, bitmap, alt, caption, wait, note)`。
- 方形格, 裁切铺满; 给了 `max` 只画前几格, 最后一格盖 "+N"; 说明一行写在格下; 占位 (还在取转圈, 取不到写原因) 也是一格, 不另起一行。点一格交给调用方开 `KitImageViewer`, 左右翻这一组。
- 群相册 (一行四格) 与消息里连着的图 (`KIT_ALBUM_MAX` = 4, `kitAlbumCols`: 2 张并排, 3 到 4 张 2x2) 都用它; 与文字穿插的单张图仍按原样缩略图画。

### saveFace (App 层, 不是 Kit 件)

管 "上传 + 改对象资料"; Web 的 `KitAvatarEdit` 的 `onSave` 与行菜单的 "更换头像" 都调它:

- Web `client/web/src/core/face-save.ts`: `saveFace(target: FaceTarget, img: KitPicked): Promise<void>`。
- 安卓现状: 没有 `saveFace` / `FaceTarget`, 账号与群头像由页面直接调 `ui/chat/AvatarUploads.kt` 的 `AvatarUploads.start` 后台续传 (离开页面不中断, 失败可重试)。
- `FaceTarget`: `account` | `workspace(id)` | `project(id)` | `domain(project, id)` | `group(channel)` | `sender(sid)` | `bot(channel, id)` (接入人给自己接入的 Agent 换头像, #711)。

## 4. 对象 x 操作

上传一律 `PUT /api/v1/avatars` (协议 `PATH_AVATARS`, 正文是压好的图) 得到 id, 再改对象。服务端都已支持, 不用新加接口。

| 对象 | 显示 / 更换 | 看大图 | 改资料 (saveFace 内部) | 谁能改 |
| --- | --- | --- | --- | --- |
| 账号 (本人) | KitAvatarEdit | KitImageViewer | `PATCH /api/v1/me` `{ avatar: id }` | 本人 |
| 工作区 | KitAvatarEdit | KitImageViewer | `PATCH /api/v1/workspaces/{id}` `{ icon: "img:" + id }` | `manage` |
| 项目 | KitAvatarEdit | KitImageViewer | `PATCH /api/v1/projects/{id}` `{ icon: "img:" + id }` | `manage` |
| 域 | KitAvatarEdit | KitImageViewer | `PATCH /api/v1/projects/{project}/domains/{domain}` `{ icon: "img:" + id }` | 项目 `manage` |
| 群 | KitAvatarEdit | KitImageViewer | `PATCH /api/v1/chats/{channel}` `{ avatar: id }` (ChatPatch) | `canEditProfile` |
| 发送者 / 成员 | KitAvatarEdit | KitImageViewer | `PATCH /api/v1/senders/{sid}` `{ avatar: id }` (SenderPatch) | 主人; 真人看自己的资料卡 |
| 消息图片 | KitImagePicker (`optional`) | KitImageViewer | 照旧发文件消息 | 群成员 |
| 壁纸 (安卓) | KitImagePicker (`screen`) | 设置页缩略图 | 只存本机 | 本人 |

`icon` 也收图标名与 `svg:` (空间 / 导航图标的图标库), 头像场景只写 `img:`。清掉头像传 `null`。

## 5. 改之前的清单

1. 在 `protocol/src/v1/ui-kit.ts` 找对应的件 (`KitAvatarEdit` / `KitImagePicker` / `KitImageViewer`), 用它; 没有合适的先登记再两端同名实现, 不在页面里写第二份。
2. 改到的页面里有旧写法 (下表), 同一个 PR 迁到 Kit 件, 删掉旧文件或旧函数, 再删 `tools/check-pickers.ts` 的 `LEGACY` 对应行。
3. 两端一起改; 只改一端在 issue 里写明另一端的跟进。
4. `pnpm run check:kit` 通过 (含选图守卫: 选图与裁剪只能出现在 Kit 选图件里, 存量只减不增)。

## 6. 存量 (2026-12-09 盘点; 选图入口两端已迁完, `tools/check-pickers.ts` 的 `LEGACY` 已清空)

逐行 file:line 的清点见 #535 的 "全量清点" 评论; 这里只列要迁的入口。

| 对象 | 端 | 盘点时的位置 | 盘点时怎么换 | 裁剪 |
| --- | --- | --- | --- | --- |
| 账号 | Web | `ui/me/Account.tsx` | 只在设置 > 账号, 点头像选图, 原图上传 | 否 |
| 账号 | 安卓 | `ui/settings/AccountPage.kt` → `ui/chat/AvatarCropper.kt` | 只在设置 > 账号, 点头像 | 是 |
| 工作区 | Web | `ui/shell/ProjectTree.tsx` 右键 "换图标" → `ui/shell/PlaceFace.tsx` → `ui/shell/IconPicker.tsx` | 右键菜单 → 弹窗, 原图上传或选仓库头像 | 否 |
| 工作区 | 安卓 | `ui/bus/ProjectSwitch.kt` ⋯ / 长按菜单, `ui/settings/WorkspaceSettings.kt` 图标行 → `ui/bus/WorkspaceIcon.kt` | 菜单或设置 → 弹层, 原图上传 (OpenDocument) | 否 |
| 项目 | Web | `ProjectTree.tsx` 右键, `ui/project/ProjectSettings.tsx` 头像行 → `IconPicker.tsx` | 同工作区 | 否 |
| 项目 | 安卓 | `ui/bus/ProjectSettings.kt` 图标行 → `WorkspaceIcon.kt` `ProjectIconSheet` | 只在项目设置 | 否 |
| 域 | Web | `ProjectSettings.tsx` 域菜单, `ui/chat-list/rows.tsx` "换头像" → `chat-list/dialogs.tsx` → `IconPicker.tsx` | 菜单 → 弹窗 | 否 |
| 域 | 安卓 | `ui/bus/ProjectDomains.kt`, `ui/ChatListSheets.kt` → `DomainIconSheet` | 菜单 → 弹层 | 否 |
| 群 | Web | `ui/chat/info/InfoPage.tsx` → `ui/chat/info/avatar.tsx` | 只在群资料页点头像 | 是 |
| 群 | 安卓 | `ui/groupinfo/GroupHead.kt`, `ui/GroupSettingsPage.kt` → `AvatarCropper.kt` | 群资料页点头像 | 是 |
| 发送者 | Web | `ui/chat/SenderEdit.tsx` → `ui/chat/AvatarEdit.tsx` | 只在发送者编辑页 | 是 |
| 发送者 | 安卓 | `ui/chat/Senders.kt` → `AvatarCropper.kt` | 点消息头像出弹层, 再点头像或 "换头像" | 是 |
| 云 Agent 账号 | Web | `ui/cloudagent/AccountInfo.tsx`, `AccountMenu.tsx` | 只能选看板娘 / 随机, 不能传图 | - |
| 导航 / 空间图标 | Web | `ui/shell/Sidebar.tsx` 右键 → `IconPicker.tsx` | 图标库或原图上传 | 否 |
| 导航 / 空间图标 | 安卓 | `ui/SpaceManage.kt` 点行首 → `ui/SpaceIconSheet.kt` | 图标库或原图上传 | 否 |
| 消息图片 | Web | `ui/chat/Attach.tsx` (Dropzone, 拖放, 粘贴) | 原图发送 | 否 |
| 消息图片 | 安卓 | `ui/chat/GroupRoomPage.kt` (GetContent) | 原图发送 | 否 |
| 壁纸 | 安卓 | `ui/settings/Wallpapers.kt` (PickVisualMedia) | 设置 > 外观 | 否 |
| 云 Agent 账号 | 安卓 | `ui/cloudagent/CaAccountInfo.kt`, `CaAvatar.kt` | 只能选看板娘, 存本机 | - |
| 看大图 | Web | 已迁完: `ui/cloudagent/ImageViewer.tsx` 已删, 消息, 云 Agent 与网盘 `ui/drive/Preview.tsx` 都进 `KitImageViewer` | 一种 | - |
| 看大图 | 安卓 | 已迁完 (#1090): 文件卡, 云 Agent, 网盘图片都进 `KitImageViewer`, `CaImageViewer.kt` 与网盘 `ZoomImage` 已删 | 一种 | - |

路径相对 `client/web/src` 与 `client/android/app/src/main/java/com/hengxin/aioa`。导航 / 空间图标可以是图标库的图标, 归选择器 (`picker.md`) 模式; 其中的 "上传图片" 照样走 `KitImagePicker` (`avatar`)。
