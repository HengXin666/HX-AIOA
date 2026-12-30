package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.NEED_ME_EVENT_PREFIX
import com.hengxin.aioa.proto.NEED_ME_TRIAGE_SETTING
import com.hengxin.aioa.proto.NeedMeMark
import com.hengxin.aioa.proto.NeedMeTriage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val PREFS = "overview_seen"
private const val KEEP = 400
private const val PATCH = "PATCH"

/**
 * 总览里看过或划掉的条目: 本机记 id 与时间打底, 同时写进服务端分诊 (#2426, 设置键 needMeTriage, 同 Web core/seen.ts);
 * 一端处理掉, 另一端经 settings 帧读到同一份就不再显示。
 */
class SeenStore(private val context: Context, private val scope: CoroutineScope? = null) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val seen = mutableStateMapOf<String, Long>().apply {
        prefs.all.forEach { (k, v) -> (v as? Long)?.let { put(k, it) } }
    }
    private var triage by mutableStateOf<Map<String, NeedMeMark>>(emptyMap())

    fun has(id: String): Boolean = seen.containsKey(id) || NeedMeTriage.eventDone(triage, id)

    /** 账号设置下发 (整份): 只认分诊键。 */
    fun onSettings(s: JSONObject) {
        if (s.has(NEED_ME_TRIAGE_SETTING)) triage = NeedMeTriage.parse(s.optJSONObject(NEED_ME_TRIAGE_SETTING))
    }

    fun mark(ids: Collection<String>) {
        if (ids.isEmpty()) return
        val now = System.currentTimeMillis()
        val e = prefs.edit()
        ids.forEach { seen[it] = now; e.putLong(it, now) }
        // 超出上限时丢掉最早的
        if (seen.size > KEEP) seen.entries.sortedBy { it.value }.take(seen.size - KEEP).map { it.key }.forEach { seen.remove(it); e.remove(it) }
        e.apply()
        push(ids, now)
    }

    private fun push(ids: Collection<String>, now: Long) {
        val sc = scope ?: return
        val next = NeedMeTriage.withDone(triage, ids.map { "$NEED_ME_EVENT_PREFIX$it" }, now)
        triage = next
        sc.launch(Dispatchers.IO) { runCatching { Api.call(context, PATCH, listOf(Constants.SETTINGS_PATH), JSONObject().put(NEED_ME_TRIAGE_SETTING, NeedMeTriage.toJson(next))) } }
    }
}
