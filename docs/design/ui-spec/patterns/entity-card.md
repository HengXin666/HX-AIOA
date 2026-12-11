# 实体资料页与卡片 (entity-card, #535 #536)

账号, 工作区, 项目, 群, 发送者 / 成员, Agent 的 "这是谁" 一律同一个头, 同一种资料页排法。

## 一条规则

一个对象一个资料入口: 资料卡 (弹层 / 抽屉) 与资料页 (群信息, 个人信息, Agent 详情) 的顶部只用 `KitEntityHead`; 点任何地方的这个对象 (消息头像, 成员宫格, 会话页头), 打开的是同一张资料卡 / 同一个资料页, 内容与操作处处一样。

## 一个件

| 端 | 名字 | 文件 |
| --- | --- | --- |
| Web | `KitEntityHead` + `KIT_ENTITY_FACE` | `client/web/src/ui/kit/entity.tsx` |
| 安卓 | `KitEntityHead` + `KitEntitySize` | `client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/KitEntity.kt` |

参数 (两端同义):

- `avatar`: 头像插槽。人用 `PersonAvatar` / `PersonFace` / `SelfAvatar`, 群与工作区 / 项目用 `KitAvatar` (`place` / `chat`), Agent 用 `AgentFace`; 大小取 `KIT_ENTITY_FACE[size]` / `KitEntitySize.X.face`。能换头像时套上头像件自己的更换控件 (见 `image.md`), 这个件不做换头像。
- `name`: 名字, 单行截断。
- `sub`: 次行, 一行: 账号 `@用户名`, 群 `群号 · 位置`, Agent 版本或所在群。
- `tags` (可选): 身份 / 类型 / 状态小标签 (`SoftTag` / `Badge`), 至多 3 个。
- `action` (Web) / `end` (安卓) (可选): 右侧一个件, 如身份徽标。
- `size`: `card` (弹层, 抽屉顶部, 不带底) | `page` (资料页最上面, 自带一张卡底)。
- `onOpen` (可选): 整块可点, 打开资料页 (资料卡里 "查看资料" 用它)。

## 资料页排法

1. 顶部 `KitEntityHead size=page`。
2. 下面是分组行 (`SettingsGroup` / `KitBlock`): 只显示当前值, 点行开弹层改 (同 `ui-spec` 设置页规则)。
3. 主操作 (发消息, @TA, Agent 设置) 在资料卡底部一排按钮, 资料页里放在最近的分组行。
4. 危险操作 (移出群, 退出, 解散) 在底部一行, 二次确认。

## 主流 IM 怎么做

- 微信 / 飞书: 点头像出资料卡 (头像 + 名字 + 一行身份), 底部 发消息 / 音视频; 资料卡与 "详细资料" 页同一个头。
- Telegram: 资料页顶部大头像 + 名字 + 在线状态, 下面是分组行; 群与人, 机器人同一种排法。
- Slack: 点名字或头像都出同一张 profile 卡, "View full profile" 进同一个资料页。

我们取: 头一律左头像右名字 (电脑宽度与手机都是), 次行只放一行最关键的信息, 细节进分组行, 不在头里堆计数。

## 不要这样

- 页面里自己拼 "头像 + 加粗名字 + 灰次行" (`check:kit` 的资料头核对会报, `tools/check-entity-card.ts`)。
- 同一种对象在两个页面画成两种头 (大小, 字号, 标签位置不同)。
- 在头里放人数, 消息数等计数 (人数在群成员段)。

## 迁移状态

已迁:

- [x] Web 发送者资料卡 (消息头像 Popover) `ui/chat/SenderCard.tsx`
- [x] Web 群信息页顶部 `ui/chat/info/InfoPage.tsx` (头像更换仍是 `GroupAvatar`)
- [x] Web 单聊右栏对方 `ui/Inspector.tsx`
- [x] Web 个人信息页 `ui/me/Profile.tsx`
- [x] Web 云 Agent 账号悬停卡 `ui/cloudagent/AccountMenu.tsx`
- [x] 安卓 真人资料卡 / Agent 资料卡 `ui/ChatProfile.kt`
- [x] 安卓 群信息顶部 `ui/groupinfo/GroupHead.kt` (头像更换仍是 `UploadingAvatar`)
- [x] 安卓 Agent 详情页 `ui/people/AgentDetail.kt`
- [x] 安卓 截图复刻 `AppPagesInner.kt` 群信息, 画廊 `ProfileDemo.kt` `GroupInfoDemo.kt`

- [x] Web 我 → 账号资料 `ui/me/Account.tsx` (昵称就地改, 头像 `PersonAvatarEdit`)
- [x] Web 发送者 名字与头像 对话框 `ui/chat/SenderEdit.tsx` (名字就地改, 头像 `KitAvatarEdit`)
- [x] Web 云 Agent 账号详情 `ui/cloudagent/AccountInfo.tsx` (头像插槽里是看板娘选择)
- [x] 安卓 发送者 名字与头像 抽屉 `ui/chat/Senders.kt` (名字行就地改)
- [x] 安卓 云 Agent 账号详情 `ui/cloudagent/CaAccountInfo.kt` (头像插槽里是看板娘选择)

守卫 ALLOW 只剩不是资料头的 `MessageBanner.kt`。

迁移中 (守卫没登记, 同头像更换件一起迁):

- [ ] 安卓 我 → 账号 `ui/settings/AccountPage.kt`

还没统一的入口 (#536):

- [ ] Web 群信息成员宫格, 成员子页的行点了打开同一张资料卡 (现在宫格不可点)
- [ ] 安卓 群成员横排点人打开资料卡 (现在进成员页)
- [ ] 两端资料卡加 "查看资料" (`onOpen`) 进个人信息页 (`#/me/profile/<账号>`; 安卓还没有个人信息页)
- [ ] 工作区 / 项目设置页顶部换成 `KitEntityHead size=page` (现在名字在第一组标题上)
