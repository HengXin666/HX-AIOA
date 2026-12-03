# #230 UI 布局参考方案 (仅设计参考, 不合入 main)

- `A-list.webp` 方案 A · 清单 / `B-channel.webp` 方案 B · 频道 / `C-section-card.webp` 方案 C · 分区卡
  每张拼图上排亮色、下排暗色, 四页: 总线根 (可折叠分组树) / 资源站 / 我 / 群聊页头
- `proto-src/`: 出图用的 Compose 原型。放进 `client/android/ui/src/desktopTest/.../kit/`,
  跑 `:ui:desktopTest --tests '*ProtoShotsTest*'`, 输出在 `ui/build/outputs/roborazzi/proto/`。

讨论见对应 issue。
