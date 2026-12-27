# 网盘

资源下的 网盘 入口由这个插件声明 (`contributes.mounts` 挂宿主原生页); 服务端代码只带给 Agent 的动作 (#1912), 文件接口仍由 Worker 转给 Drive。

- 文件, 传输与预览; 成员只看得到主人授权的文件夹。
- Agent 动作 (`hxaioa plugin ls | run hengxin666.drive <动作>`): `list` 列文件, `search` 搜文件, `stats` 网盘用量, `mkdir` 新建文件夹 (写)。权限照界面: 主人全盘, 成员只在授权文件夹里 (只读授权不能写); 主人账号下带 `events:read` 的 key 只读。
- 停用后资源下不再显示网盘, Agent 也列不到动作; 网盘接口与已存的文件不变。
