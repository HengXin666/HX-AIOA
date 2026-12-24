# 插件动作 (hxaioa plugin)

主人账号启用的插件会在清单里声明 "动作" (`contributes.actions`): 能读的数据, 能做的事。用一条命令看全, 一条命令执行, 不用记每个插件的接口。

## 看有哪些

```
hxaioa plugin ls
```

按插件分组, 一行一个动作: `动作名 [写] 标题: 说明 (入参 a*, b)`。`*` 是必填, `[写]` 会改数据。要机器读加 `--json`。专属指令与 `next` 简报里也列了已启用的插件与动作名, 那是事实清单, 不是让你去做的事。

## 执行

```
hxaioa plugin run todo list_todos
hxaioa plugin run bgm search '{"q":"葬送的芙莉莲"}'
hxaioa plugin run hengxin666.gh issues '{"owner":"HengXin666","name":"HX-AIOA"}'
```

- 插件可以只写名字 (`todo`), 撞名时写全 id。
- 入参是一个 JSON 对象, 长的用 `-` 从标准输入读。
- 回包带 `text` 的只打印文字, 其余打印 JSON。
- 403 是这把密钥没有权限 (比如写动作, 或插件要求账号本人), 404 是插件没启用或没有这个动作: 在群里告诉主人, 不要换别的接口绕。
- 写动作只在主人要你做时用; `hxaioa todo` 仍然可用。

只登录了外接令牌 (`hxaioa ctx login`, 没有群 key) 时 `hxaioa plugin ls / run` 自动走令牌的口: 按令牌颁发人账号算启用的插件, 只列与执行不写数据的动作, 写动作 403。
