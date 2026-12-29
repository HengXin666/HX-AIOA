# 猫猫头像包

插件头像包的样例 (#2123 P4)。没有 Agent, 没有服务端代码, 只在清单里声明一个头像包:

```json
"avatarPacks": [{ "id": "cats", "name": "猫猫", "for": "any", "items": ["assets/cat-1.webp", "..."] }]
```

- 图放在插件目录 `assets/` 下, 与图标同规格 (方形 PNG / WebP, 每张 ≤64KB), `pnpm run build:index` 会把每张的 sha256 记进 `index.json`。
- `for`: `any` (都能用), `agent` (接入 Agent), `gateway` (云网关账号)。
- 启用后 **设置 → 头像** 的头像包列表多出 "猫猫" (标 插件), 换头像弹层里也能选; 也能把它设成某一类的默认包。
- 停用插件后这个包消失, 选了它的对象回到该类默认。
