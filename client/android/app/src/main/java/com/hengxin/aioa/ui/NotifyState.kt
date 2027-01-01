package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.NotifyRulesStore
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.NOTIFY_ALL_SETTING
import com.hengxin.aioa.proto.NotifyMode
import com.hengxin.aioa.proto.NotifyRules
import com.hengxin.aioa.proto.domainTarget
import com.hengxin.aioa.proto.notifyPutBody
import com.hengxin.aioa.ui.chat.ChatDirectory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val PUT = "PUT"
private const val PATCH = "PATCH"

/**
 * 提醒 (#259): 把项目视图, 群资料的 notify 与设置 notifyAll 拼成 NotifyRules, 写给 :link 响铃, 列表角标按它重算。
 * 群的设置走 ChatDirectory.setNotify, 域的设置在这里 (变化随 projects 增量帧回来)。
 */
class NotifyState(
    private val context: Context,
    private val scope: CoroutineScope,
    private val projects: ProjectsState,
    private val directory: ChatDirectory,
    private val changed: () -> Unit,
) {
    var all by mutableStateOf(false)
        private set
    var rules by mutableStateOf(NotifyRules())
        private set
    var error by mutableStateOf<String?>(null)

    init {
        scope.launch { projects.view.collect { rebuild() } }
    }

    /** 账号设置下发 (整份): 只有母号读得到, 子号没有这一层。 */
    fun onSettings(s: JSONObject) {
        all = s.optBoolean(NOTIFY_ALL_SETTING)
        rebuild()
    }

    fun rebuild() {
        val metas = directory.metas.values.filter { it.deleted == 0L }
        val next = NotifyRules.of(
            projects.view.value,
            metas.mapNotNull { m -> m.notify?.let { m.channel to it } }.toMap(),
            all, Me.uid,
            metas.flatMap { it.agents }.mapNotNull { it.sourceId }.toSet(),
            // 主账号 (同 Web me.owner): 协议 alertOf 里群里 Agent 的发言算它自己的 (#528)
            com.hengxin.aioa.config.Auth.load(context)?.role == com.hengxin.aioa.ui.settings.ROLE_OWNER,
        )
        if (next == rules) return
        rules = next
        scope.launch {
            withContext(Dispatchers.IO) { NotifyRulesStore.write(context, next) }
            changed()
        }
    }

    /** 域的提醒, null 跟全局。 */
    fun setDomain(domain: String, mode: NotifyMode?) = put(domainTarget(domain), mode)

    fun setChat(channel: String, mode: NotifyMode?) = directory.setNotify(channel, mode)

    /** 设置里的 "所有消息都提醒" (个人设置 notifyAll); 先改本地, 失败退回。 */
    fun saveAll(on: Boolean) {
        val before = all
        all = on
        rebuild()
        scope.launch {
            val r = withContext(Dispatchers.IO) { Api.call(context, PATCH, listOf(Constants.SETTINGS_PATH), JSONObject().put(NOTIFY_ALL_SETTING, on)) }
            if (r.error == null) return@launch
            error = "提醒没有保存: ${r.error}"
            all = before
            rebuild()
        }
    }

    private fun put(target: String, mode: NotifyMode?) = scope.launch {
        val r = withContext(Dispatchers.IO) { Api.call(context, PUT, listOf(Constants.ME_NOTIFY_PATH), notifyPutBody(target, mode)) }
        r.error?.let { error = "提醒没有保存: $it" }
    }
}
