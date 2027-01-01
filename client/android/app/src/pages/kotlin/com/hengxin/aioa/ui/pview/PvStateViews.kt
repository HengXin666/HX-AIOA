package com.hengxin.aioa.ui.pview

import androidx.compose.runtime.Composable
import com.hengxin.aioa.kit.PvAction
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitToast

// 插件界面秒开三态的画法 (#2351 u4, 同 Web ui/pview/PluginView.tsx 的 Board 与 core/pview.ts 的 act):
// App 的 PluginViewItem 与桌面截图 PvStatesShotTest 共用这一份, 截图画的就是真页面

// 没缓存时 app.page 整页骨架行数 (同 Web PAGE_SKELETON_ROWS)
const val PV_PAGE_SKELETON_ROWS = 6

/** 骨架: app.page 第一次打开, 本机没有上一份, 网络还没回。 */
@Composable
fun PvPageSkeleton() = KitLoading(rows = PV_PAGE_SKELETON_ROWS)

// 原因可能很长 (网络不通: 连不上服务端, 检查网络或代理), 同 Web 折行不截断
private const val ERROR_LINES = 3

/** 手上有界面但这次没取到: 界面上方一段; 断网 (TXT_STALE 开头) 用次要色, 别的错误用危险色 (同 Web)。 */
@Composable
fun PvErrorLine(err: String) = Text(err, if (err.startsWith(TXT_STALE)) Aioa.colors.textSecondary else Aioa.colors.danger, 12, maxLines = ERROR_LINES)

/** 撤销: 乐观动作没写上, 界面已退回; 底部 toast 带重试 (同 Web kitToast.error(..., { retry })), 不在界面顶上占一张卡。 */
fun pvUndoneToast(reason: String, retry: () -> Unit) = kitToast("$TXT_UNDONE: $reason", error = true, retry = retry)

/** 1.13 回执 (toastx): 底部 toast 带语气, 有撤销动作时给撤销键, 点了照常经 act 执行 (同 Web kitToast[toastKind](..., { undo }))。 */
fun pvReplyToast(t: PvToast, undo: (PvAction) -> Unit) = kitToast(t.text, error = t.error, undo = t.undo?.let { u -> { undo(u) } })
