package com.hengxin.aioa.ui.bus

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.CONV_AVATAR
import com.hengxin.aioa.kit.ConvLine
import com.hengxin.aioa.kit.ConvRow
import com.hengxin.aioa.ui.cloudagent.AvatarImage
import com.hengxin.aioa.ui.cloudagent.avatarIndex
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.cloudagent.CA_PREFS
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.aioa.ui.cloudagent.KEY_GATEWAY
import com.hengxin.aioa.ui.cloudagent.RUN_RUNNING
import com.hengxin.aioa.ui.cloudagent.isCloudAgentSpace
import kotlinx.coroutines.delay

const val CLOUD_TITLE = "云 Agent"
private const val CLOUD_IDLE = "账号与对话"
// 总线根上的进行中摘要: 只读 AIOA 本地的 runs, 半分钟一次够了
private const val CLOUD_POLL_MS = 30_000L

/** 有没有没隐藏的云 Agent 网关空间 (按组件类型认, 同 OverviewPage)。 */
fun hasCloudSpace(spaces: List<Space>): Boolean = spaces.any { !it.layout.hidden && isCloudAgentSpace(it) }

/** 总线 "云 Agent" 行的摘要: 进行中几条, 最近一条回复的文字。 */
data class CloudSummary(val running: Int = 0, val latest: String? = null)

/** 第二行: 有进行中写数, 否则最近一条回复, 都没有写 "账号与对话"。 */
fun cloudLine(s: CloudSummary): String = when {
    s.running > 0 -> "${s.running} 个运行中"
    !s.latest.isNullOrBlank() -> s.latest.lines().first()
    else -> CLOUD_IDLE
}

/** on 时 (有云 Agent 空间且在线) 按上次选中的接入取进行中列表; 取不到就保持空摘要, 行照样能点。 */
@Composable
fun rememberCloudSummary(on: Boolean): CloudSummary {
    val context = LocalContext.current.applicationContext
    val s by produceState(CloudSummary(), on) {
        if (!on) return@produceState
        val api = CloudAgentApi(context)
        var gw = context.getSharedPreferences(CA_PREFS, Context.MODE_PRIVATE).getString(KEY_GATEWAY, null).orEmpty()
        while (true) {
            if (gw.isEmpty()) gw = runCatching { api.gateways().firstOrNull()?.id }.getOrNull().orEmpty()
            if (gw.isNotEmpty()) runCatching { api.runs(gw) }.onSuccess { runs ->
                value = CloudSummary(runs.count { it.status == RUN_RUNNING }, runs.maxByOrNull { it.at }?.text)
            }
            delay(CLOUD_POLL_MS)
        }
    }
    return s
}

/** 总线里的 "云 Agent" 一行 (与 "系统" 行同一种 ConvRow, 头像是吉祥物): 点了推入云 Agent 整页; 运行中数是胶囊。 */
@Composable
fun CloudRow(s: CloudSummary, onOpen: () -> Unit) {
    ConvRow(ConvLine(CLOUD_TITLE, cloudLine(s), "", s.running), { AvatarImage(avatarIndex(CLOUD_TITLE), CONV_AVATAR) }, onClick = onOpen)
}
