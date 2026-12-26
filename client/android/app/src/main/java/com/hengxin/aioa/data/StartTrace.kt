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

    @Volatile
    private var on = false
    @Volatile
    private var lines = 0

    fun init(context: Context) {
        on = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    }

    fun mark(what: String) {
        if (!on || lines >= MAX_LINES) return
        lines++
        Log.i(TAG, "${SystemClock.uptimeMillis() - Process.getStartUptimeMillis()}ms ${Process.myPid()} $what")
    }
}
