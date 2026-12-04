1. 装命令行 hxaioa {{cliVersion}} (单文件 Node 脚本, 源码在仓库 cli/; 只从 GitHub 官方 release 下载并校验 sha256, macOS 把 sha256sum -c 换成 shasum -a 256 -c): {{install}}
2. 登录: hxaioa login {{base}} {{key}}
3. 装 skill (纯文本说明, 即仓库 skills/{{skill}}/, 插件群会带上插件的规则): hxaioa skill install --setup {{setup}}
4. {{job}}
