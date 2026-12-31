package com.hengxin.aioa.proto

import org.json.JSONObject

// 全局急停的两端开关与总览提示条 (#2491), 照 protocol/src/v1/advance.ts 同文移植: 文案逐字与 Web 一致
const val SETTING_DISPATCH_PAUSED = "dispatch.paused"
const val DISPATCH_PAUSED_TEXT = "已暂停, 未投递"
const val DISPATCH_PAUSE_GROUP = "派活"
const val DISPATCH_PAUSE_LABEL = "暂停所有派活"
const val DISPATCH_PAUSE_HINT = "派活, 群里 @ 转发, 对账换人, 推进器都不投递, 被拦的各留一条 $DISPATCH_PAUSED_TEXT; 与 hxaioa ctx pause 同一个开关"
const val DISPATCH_PAUSED_TITLE = "派活已暂停"
const val DISPATCH_PAUSED_NOTE = "Agent 收不到新活: 派活, 群里 @ 转发, 对账换人, 推进器都不投递, 被拦的各留一条 $DISPATCH_PAUSED_TEXT"
const val DISPATCH_RESUME_LABEL = "恢复派活"
const val POINT_DISPATCH_PAUSED = "ui.overview.dispatch-paused"
const val POINT_DISPATCH_PAUSE_ROW = "ui.settings.dispatch-pause"

/** 账号设置 → 是否暂停着; 只认 true (同服务端 dispatchPaused)。 */
fun dispatchPausedOf(s: JSONObject?): Boolean = s?.opt(SETTING_DISPATCH_PAUSED) == true

/** 开关写回设置的补丁: 关掉写 null 删键 (同服务端 pauseSet)。 */
fun dispatchPausePatch(on: Boolean): JSONObject = JSONObject().put(SETTING_DISPATCH_PAUSED, if (on) true else JSONObject.NULL)
