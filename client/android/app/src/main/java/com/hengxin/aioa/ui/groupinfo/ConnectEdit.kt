package com.hengxin.aioa.ui.groupinfo

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ConnectTarget
import com.hengxin.aioa.ui.chat.Avatars
import com.hengxin.aioa.ui.cloudagent.CaAccountList
import com.hengxin.aioa.ui.cloudagent.CaFaces
import com.hengxin.aioa.ui.cloudagent.CloudAgentApi
import com.hengxin.hxui.KitCrop
import com.hengxin.hxui.KitPickOptions
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.rememberKitImagePicker
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * 接入页账号列表的编辑 (#747, 同 Web TargetPick 的 edit): 改名, 移组, 新建分组写进网关后 reload 重读; 头像先上传 (PUT /avatars) 再写账号设置 caFaces。
 * lists 是各网关的账号与分组 (接入页读候选时一起读的)。
 */
@Composable
internal fun rememberTargetEdit(lists: Map<String, CaAccountList>, reload: () -> Unit): TargetEdit {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val pick = rememberKitImagePicker()
    val ca = remember { CloudAgentApi(context) }
    fun fire(block: suspend () -> Unit) = scope.launch {
        try { block(); reload() } catch (e: CancellationException) { throw e } catch (e: Exception) { kitToast("没改成: ${e.message ?: e}", error = true) }
    }
    val faceOf = { t: ConnectTarget, photo: String? -> t.target.accountId?.let { acc -> scope.launch { CaFaces.set(context, acc, photo)?.let { kitToast("没换成: $it", error = true) } } } }
    return TargetEdit(
        groups = lists.mapValues { (_, l) -> l.groups.map { TargetGroup(it.id, it.name) } },
        groupOf = lists.flatMap { (gw, l) -> l.accounts.map { "$gw/${it.id}" to it.groupId } }.toMap(),
        faces = CaFaces.map.keys.toSet(),
        rename = { t, v -> t.target.accountId?.let { acc -> ca.patchAccount(t.gateway, acc, name = v) }; reload() },
        move = { t, g -> t.target.accountId?.let { acc -> fire { ca.patchAccount(t.gateway, acc, groupId = g) } } },
        // 从行上新建: 建好后按名字找到新组, 把这个账号移进去 (同 Web caAddGroupWith)
        addGroup = { gw, name, t ->
            ca.addGroup(gw, name)
            t?.target?.accountId?.let { acc -> ca.accounts(gw).groups.lastOrNull { it.name == name }?.let { g -> ca.patchAccount(gw, acc, groupId = g.id) } }
            reload()
        },
        face = { t ->
            scope.launch {
                val img = try { pick(KitPickOptions(KitCrop.Avatar, animated = true)).firstOrNull() } catch (e: CancellationException) { throw e } catch (e: Exception) { kitToast("没换成: ${e.message}", error = true); null } ?: return@launch
                Avatars.upload(context, img.bytes).onSuccess { id -> faceOf(t, id) }.onFailure { kitToast("没换成: ${it.message}", error = true) }
            }
        },
        faceReset = { t -> faceOf(t, null) },
    )
}

/** 消息推送的凭据 (#747, 同 Web PushKey): 只读名为 消息推送, scope 只有 messages:send 的那把; 生成先吊销旧的。 */
private object PushKeys {
    class Key(val id: String, val prefix: String)

    private fun isPush(o: JSONObject): Boolean {
        val sc = o.optJSONArray("scopes") ?: JSONArray()
        return o.optString("name") == ConnectPush.TITLE && sc.length() == 1 && sc.optString(0) == ConnectPush.SCOPE
    }

    suspend fun list(context: Context): Result<List<Key>> = withContext(Dispatchers.IO) {
        val r = Api.call(context, "GET", listOf(Constants.KEYS_PATH))
        val arr = r.body?.optJSONArray("keys") ?: return@withContext Result.failure(Exception(r.error ?: "读不到推送凭据"))
        Result.success((0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.filter(::isPush).map { Key(it.optString("id"), it.optString("prefix")) })
    }

    suspend fun make(context: Context, old: List<Key>): Result<Pair<Key, String>> = withContext(Dispatchers.IO) {
        old.forEach { Api.call(context, "DELETE", listOf(Constants.KEYS_PATH, it.id)) }
        val body = JSONObject().put("name", ConnectPush.TITLE).put("scopes", JSONArray().put(ConnectPush.SCOPE))
        val r = Api.call(context, "POST", listOf(Constants.KEYS_PATH), body)
        val o = r.body?.takeIf { it.optString("key").isNotEmpty() } ?: return@withContext Result.failure(Exception(r.error ?: "生成失败"))
        Result.success(Key(o.optString("id"), o.optString("prefix")) to o.optString("key"))
    }
}

/** 消息推送页签的状态: 第一次打开时读, make 生成或重新生成。返回 (样子, 服务端地址, 生成)。 */
@Composable
internal fun rememberPushKey(open: Boolean): Triple<PushKeyState, String, () -> Unit> {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var keys by remember { mutableStateOf<List<PushKeys.Key>?>(null) }
    var state by remember { mutableStateOf(PushKeyState()) }
    val origin = remember { ConfigStore.load(context)?.server.orEmpty() }
    LaunchedEffect(open) {
        if (!open || keys != null) return@LaunchedEffect
        PushKeys.list(context).onSuccess { keys = it; state = PushKeyState(false, it.firstOrNull()?.prefix) }.onFailure { keys = emptyList(); state = PushKeyState(false, err = it.message) }
    }
    val make = {
        if (!state.busy) scope.launch {
            state = state.copy(busy = true, err = null)
            PushKeys.make(context, keys.orEmpty()).onSuccess { (k, plain) -> keys = listOf(k); state = PushKeyState(false, k.prefix, plain) }.onFailure { state = state.copy(busy = false, err = it.message) }
        }
        Unit
    }
    return Triple(state, origin, make)
}
