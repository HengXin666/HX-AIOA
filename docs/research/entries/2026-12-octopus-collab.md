# 跨项目派活协议与隔离模式

来源
- [BV1HX1nz4EVo](https://www.bilibili.com/video/BV1HX1nz4EVo) 40 秒宣传片, 只读简介
- [AIDotNet/Octopus](https://github.com/AIDotNet/Octopus) README "Multi-Agent Collaboration & Fleet Workbench", "Bots, IM Channels & Scheduled Automation" 两节

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| O1 | 派活是一组固定工具而不是自由文本: `delegate_task`, `await_events`, `workspace_status`, `fetch_workspace`, `remove_workspace`, `list_peers`, `reply_thread`。派出方能等事件, 查对方工作区状态, 拉回结果, 回帖到线程。 | Octopus README octopus-collab | 待落 → #2300 (`hxaioa` 派活子命令对齐这 7 个动作, 与 D17 合并; 现在靠 @ + 回执, 缺 "查对方工作区" 与 "拉回结果") |
| O2 | 每次派活选隔离模式: shared (同目录), 独立 git worktree (从核验过的源码快照建), 只读 plan。只读模式适合先出方案。 | 同上 | 已落一半: hxoa worker 每任务独立 worktree; "只读 plan" 模式待落 → 同 O1 新议题 (派活时带 `--mode plan` 给只读令牌) |
| O3 | 子会话挂在父会话下面显示, 跨设备实时进度; 远端完成的提交拉回本地 `octopus/device/...` 分支, 不自动合并。 | 同上 | 待落 → P1 关系图 (父子挂载); "拉回不自动合并" 与 AIOA 现行 "验证后合 main" 规则相反, 只借显示, 不借合并策略 |
| O4 | 独立评审者要求模型厂商与作者不同 (单一厂商路由要手动声明真实厂商)。 | 同上 | 待落 → #769 (评审节点选网关账号时排除与作者同厂商的模型; 与 D6 一起看) |
| O5 | 项目级定时任务带运行历史, 暂停/恢复, 按用量预算熔断。 | README Project Scheduled Tasks | 待落 → P4 新议题 (撞车雷达旁加 "额度到线自动暂停" 开关, 额度数据已有 #1736 quant_day) |
