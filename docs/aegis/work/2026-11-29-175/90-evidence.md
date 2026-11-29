# #175 证据

- `qq-card.png`: 点 Agent 头像出资料卡。
- `qq-avatar-menu.png`: 右键头像只出头像菜单 (@イデア, 复制名字, Agent 设置), 不是消息菜单。
- `qq-msg-menu.png`: 右键消息, 菜单出在鼠标处。
- `qq-mail-menu.png`: 邮件右键菜单。
- `qq-recent-menu.png`: 侧栏最近会话右键菜单。
- 最近会话左键: 本地打桩与线上 (aioa.woa.qzz.io, 主人登录) 都用鼠标点第二个会话, hash 切到对应群, 无页面错误。
- `npx tsc --noEmit -p client/web` 通过, `npm run build -w client/web` 通过。

## 补充 (私聊与悬停快捷条)
- `qq-hover.png`: 悬停消息出快捷条 (回复, 复制, 转发, 收藏, 更多)。
- `qq-card-user.png`: 群成员资料卡带 "私聊" (`POST /api/v1/dms`, 与安卓同一个接口); 群资料成员列表悬停也有私聊按钮。
