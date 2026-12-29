package com.hengxin.aioa.data

import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Process
import android.os.SystemClock
import android.util.Log

/**
 * 冷启动分段打点 (#1848): 只在 debug 包打到 logcat 的 AioaStart 标签, 每行是距本进程起来的毫秒数,
 * 安卓连接实测 (tools/ws-shot.sh) 把它和发消息的时刻排进同一条时间线, 看冷启动慢在哪一段。
 */
object StartTrace {
    private const val TAG = "AioaStart"
    private const val MAX_LINES = 120
    private const val TEXT_CHARS = 24

    @Volatile
    private var on = false
    @Volatile
    private var lines = 0
    @Volatile
    private var shownSeq = 0L

    fun init(context: Context) {
        on = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    }

    fun mark(what: String) {
        if (!on || lines >= MAX_LINES) return
        lines++
        Log.i(TAG, "${SystemClock.uptimeMillis() - Process.getStartUptimeMillis()}ms ${Process.myPid()} $what")
    }

    /** 群页要画的列表里出现更新的一条消息; 实测脚本拿它和发消息的时刻相减算实时消息用时。 */
    fun shown(seq: Long, text: String) {
        if (!on || seq <= shownSeq) return
        shownSeq = seq
        mark("群页显示 $seq ${text.take(TEXT_CHARS)}")
    }
}
