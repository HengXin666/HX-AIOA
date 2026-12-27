# 主机

资源下的 主机, 终端, Docker 三个入口由这个插件声明 (`contributes.mounts` 挂宿主原生页); 服务端代码只带给 Agent 的只读动作 (#1912)。

- 主机: 探针上报的设备指标与详情, 成员也看得到。
- 终端, Docker: 经探针长连, 只给主人, 进页面仍要主账号密码。
- Agent 动作 (`hxaioa plugin ls | run hengxin666.hosts <动作>`): `list` 列主机卡片, `metrics` 主机最新指标; 只给主人账号 (主人本人, 或主人账号下带 `events:read` 的 key), 没有写动作, 不开终端与 Docker。
- 停用后资源下不再显示这三项, Agent 也列不到动作; 探针, 终端与 Docker 接口本身不变。
