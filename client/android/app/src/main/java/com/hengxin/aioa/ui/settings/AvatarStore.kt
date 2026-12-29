package com.hengxin.aioa.ui.settings

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.AvatarLocalPost
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.proto.AvatarRef
import com.hengxin.aioa.proto.AvatarShown
import com.hengxin.aioa.proto.AvatarState
import com.hengxin.aioa.ui.chat.Avatars
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * 头像统一 (#2123, 同 Web core/avatars.ts): 服务端的 avatar-state (包, 没设时的默认包, 谁在用与它画哪张) 在进程里留一份;
 * 设置 → 头像 页, 换头像弹层, 云 Agent 账号头像都读它; chat_sync topic avatars 时重取 (ChatDirectory.onSync)。
 * 写都只发请求, 成功后重取一次 (服务端随后也推 avatars 帧, 别的设备跟上); 失败返回给人看的原因。
 */
object AvatarStore {
    private const val GET = "GET"
    private const val PUT = "PUT"
    private const val POST = "POST"
    private const val PATCH = "PATCH"
    private val _state = MutableStateFlow<AvatarState?>(null)
    val state: StateFlow<AvatarState?> = _state
    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error
    private val lock = Mutex()
    @Volatile private var asked = false

    /** 取一次 (失败留原因, 不清掉已有的)。 */
    suspend fun load(context: Context): String? = lock.withLock {
        asked = true
        val r = withContext(Dispatchers.IO) { Api.call(context, GET, listOf(AvatarModel.PATH_STATE)) }
        val body = r.body ?: return@withLock (r.error ?: "读不到头像设置").also { _error.value = it }
        _state.value = AvatarModel.state(body)
        _error.value = null
        null
    }

    /** 进程里还没取过才取。 */
    suspend fun ensure(context: Context) {
        if (!asked) load(context)
    }

    /** avatars 帧: 取过的才重取 (没人看就不取)。 */
    suspend fun onSync(context: Context) {
        if (asked) load(context)
    }

    /** 这个对象此刻画哪张 (holder 写法见协议 AvatarHolder); 还没取到或服务端没列它为 null。 */
    @Composable
    fun rememberShown(holder: String): AvatarShown? {
        val context = LocalContext.current.applicationContext
        LaunchedEffect(Unit) { ensure(context) }
        val st by state.collectAsState()
        return st?.holder(holder)?.shown
    }

    private suspend fun write(context: Context, method: String, segments: List<String>, body: org.json.JSONObject): String? {
        val r = withContext(Dispatchers.IO) { Api.call(context, method, segments, body) }
        if (r.body == null) return r.error ?: "没存上"
        load(context)
        return null
    }

    /** 换头像 (PUT ref); ref 为 null 是恢复默认 (删自己那行, 接了账号的回到跟账号)。 */
    suspend fun putRef(context: Context, holder: String, ref: AvatarRef?): String? =
        write(context, PUT, listOf(AvatarModel.PATH_REF), AvatarModel.refPut(holder, ref))

    /** 这一类没设头像时用哪个包 (PUT defaults); pack 为 null 是不套包。 */
    suspend fun putDefault(context: Context, kind: String, pack: String?): String? =
        write(context, PUT, listOf(AvatarModel.PATH_DEFAULTS), AvatarModel.defaultsPut(kind, pack))

    /** 新建用户包 (POST packs), items 是已上传的图 id。 */
    suspend fun createPack(context: Context, name: String, forKind: String, items: List<String>): String? =
        write(context, POST, listOf(AvatarModel.PATH_PACKS), AvatarModel.packPost(name, forKind, items))

    /** 改自己的包 (PATCH packs/{id}): 改名, 加图, 删图都整份发 items。 */
    suspend fun patchPack(context: Context, id: String, name: String? = null, items: List<String>? = null): String? =
        write(context, PATCH, listOf(AvatarModel.PATH_PACKS, id), AvatarModel.packPatch(name = name, items = items))

    /** 本机看板娘上报一次 (POST local, 账号还没行才收)。 */
    suspend fun postLocal(context: Context, p: AvatarLocalPost): String? {
        val r = withContext(Dispatchers.IO) { Api.call(context, POST, listOf(AvatarModel.PATH_LOCAL), AvatarModel.localPost(p)) }
        return if (r.body == null) r.error ?: "没报上" else null
    }

    /** 上传一张 (头像管线 PUT /avatars), 顺手放进本机缓存; 返回图 id。 */
    suspend fun upload(context: Context, bytes: ByteArray): Result<String> =
        Avatars.upload(context, bytes).onSuccess { Avatars.put(context, it, bytes) }
}
