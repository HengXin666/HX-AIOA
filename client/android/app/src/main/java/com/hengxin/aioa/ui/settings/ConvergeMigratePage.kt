package com.hengxin.aioa.ui.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.ConvergeMigrate
import com.hengxin.aioa.proto.MIGRATE_APPLIED
import com.hengxin.aioa.proto.MigrateView
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val NO_API = "服务端还没有这个接口, 先升级服务端"

/** 我 → 维护 → 域迁成项目 (#2541, 只有主账号): 取 GET /converge/migrate, 执行与回滚走同一组接口; 画法在 ConvergeMigrateView.kt。 */
@Composable
fun ConvergeMigratePage(chat: ChatModel, onBack: (() -> Unit)?) {
    val context = LocalContext.current
    var view by remember { mutableStateOf<MigrateView?>(null) }
    var fail by remember { mutableStateOf("") }
    var running by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    LaunchedEffect(reload) {
        val r = withContext(Dispatchers.IO) { Api.call(context, "GET", listOf(ApiPaths.PATH_CONVERGE_MIGRATE)) }
        val v = ConvergeMigrate.parse(r.body)
        if (v != null) view = v
        fail = if (v != null) "" else r.error ?: NO_API
    }
    val projects by chat.projects.view.collectAsState()
    val names = projects.projects.associate { it.id to it.name }
    // 失败抛出去, KitConfirm 把原因留在框里
    suspend fun post(path: String, body: JSONObject?): String {
        val r = withContext(Dispatchers.IO) { Api.call(context, "POST", listOf(path), body) }
        val run = r.body?.optJSONObject("run")?.let(ConvergeMigrate::run) ?: throw IllegalStateException(r.error ?: NO_API)
        reload++
        return if (run.state == MIGRATE_APPLIED || path == ApiPaths.PATH_CONVERGE_MIGRATE_ROLLBACK) run.line else throw IllegalStateException(run.line)
    }
    val act = object : MigrateActions {
        override suspend fun apply(steps: Int) {
            running = true
            try {
                kitToast(post(ApiPaths.PATH_CONVERGE_MIGRATE, ConvergeMigrate.applyBody(steps)))
            } finally {
                running = false
            }
        }

        override suspend fun rollback() {
            kitToast(post(ApiPaths.PATH_CONVERGE_MIGRATE_ROLLBACK, null))
        }

        override fun retry() {
            fail = ""
            reload++
        }
    }
    SettingsPageFrame(SettingsPage.CONVERGE.title, onBack) { ConvergeMigrateSections(view, fail, names, running, act) }
}
