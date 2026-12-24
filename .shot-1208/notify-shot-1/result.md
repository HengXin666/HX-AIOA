## 安卓通知改前改后 (模拟器 API 33)

| 项目 | 改前 (main) | 改后 (本分支) |
| --- | --- | --- |
| 发出后栏里的条数 (含组摘要) | 10 | 11 |
| 弹 / 响的次数 (全部) | 7 | 3 |
| 其中同群连发 6 条 (第 6 条 @所有人) | 5 | 2 |
| 点全部清除后剩下 | 2 条 (id=1 tag=null id=9 tag=live:demo-run ) | 10 条 (id=104 tag=null id=106 tag=null id=107 tag=null id=2 tag=msg:demo-group id=2 tag=null id=4 tag=alert:demo-alert id=6 tag=gh:demo-gh id=6 tag=report:demo-report id=9 tag=live:demo-done id=9 tag=live:demo-run ) |
| 正在回复 往右滑 | 滑不掉 | 滑掉了 |
| 常驻连接 往右滑 | 滑不掉 | 滑不掉 |

演示里的常驻连接不是真前台服务 (演示进程没起 LinkService), 真前台服务通知 "全部清除" 清不掉是系统规定, 只能单条滑。
