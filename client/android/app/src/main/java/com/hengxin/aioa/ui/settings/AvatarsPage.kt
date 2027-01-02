package com.hengxin.aioa.ui.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.proto.AvatarRef
import com.hengxin.aioa.proto.AvatarState
import com.hengxin.aioa.ui.PushBus
import com.hengxin.aioa.kit.LocalPvFace
import com.hengxin.aioa.kit.LocalPvMarkdown
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors
import com.hengxin.aioa.ui.chat.PersonFace
import com.hengxin.aioa.ui.chat.rememberAvatarBitmap
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.hxui.KitCrop
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitPickOptions
import com.hengxin.hxui.Sheet
import com.hengxin.hxui.kitToast
import com.hengxin.hxui.rememberKitImagePicker
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// 我的 → 头像 (#2123, 同 Web #/me/avatars, 切点 ui.settings.avatars): 画法在 app/src/pages 的 AvatarsView.kt, 这里只接 AvatarStore (取数与写), 选图与弹层。
// 换头像弹层 (AvatarPickView) 根上挂一个 AvatarPickHost, 设置页 "谁在用", 群资料 Agent 行长按, 接哪个账号 长按 更换头像, 云 Agent 账号资料都经 AvatarPick.open 开它。

/** App 根上给 pages 的头像件: 图 id 取位图走头像缓存, holder 画哪张读 AvatarStore; 插件界面的人按账号取真头像 (PersonFace), 正文同消息的 Markdown。 */
@Composable
fun AvatarLocals(content: @Composable () -> Unit) {
    CompositionLocalProvider(
        LocalAvatarPhoto provides { id -> rememberAvatarBitmap(id) },
        LocalAvatarShown provides { h -> AvatarStore.rememberShown(h) },
        LocalPvFace provides { uid, name, size -> if (uid != null) PersonFace(uid, name, size) else KitAvatar(name, size, Face.Other()) },
        LocalPvMarkdown provides { text -> Aioa.colors.let { c -> MarkdownText(text, MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt), extLinks = false) } },
        content = content,
    )
}

/** 换头像弹层开给谁: holder 与显示名; rename 给了顶上可就地改名 (群资料长按 改名与头像)。 */
class AvatarPickTarget(val holder: String, val name: String, val rename: (suspend (String) -> Unit)? = null)

object AvatarPick {
    var target by mutableStateOf<AvatarPickTarget?>(null)
        private set

    fun open(holder: String, name: String, rename: (suspend (String) -> Unit)? = null) {
        target = AvatarPickTarget(holder, name, rename)
    }

    fun close() {
        target = null
    }
}

/** 选一张 1:1 圆形裁剪的图并上传, 给回图 id 与本地预览; 取消给 null, 失败抛出原因。 */
@Composable
private fun rememberUploadOne(): suspend () -> Pair<String, ImageBitmap?>? {
    val context = LocalContext.current.applicationContext
    val pick = rememberKitImagePicker()
    return remember(pick) {
        {
            val img = pick(KitPickOptions(KitCrop.Avatar)).firstOrNull()
            img?.let { AvatarStore.upload(context, it.bytes).getOrThrow() to it.preview }
        }
    }
}

/** 选多张 (可裁) 逐张上传, 给回图 id; 失败的跳过并 toast。 */
@Composable
private fun rememberUploadMany(): suspend () -> List<String> {
    val context = LocalContext.current.applicationContext
    val pick = rememberKitImagePicker()
    return remember(pick) {
        {
            val got = try { pick(KitPickOptions(KitCrop.Optional, multiple = true)) } catch (e: CancellationException) { throw e } catch (e: Exception) { kitToast("读不了这张图片: ${e.message}", error = true); emptyList() }
            got.take(AvatarModel.PACK_ITEMS_MAX).mapNotNull { AvatarStore.upload(context, it.bytes).onFailure { e -> kitToast("有一张没传上: ${e.message}", error = true) }.getOrNull() }
        }
    }
}

/** 根上挂一次: AvatarPick.open 了就弹换头像底部弹层。 */
@Composable
fun AvatarPickHost() {
    val t = AvatarPick.target ?: return
    val context = LocalContext.current.applicationContext
    LaunchedEffect(t) { AvatarStore.ensure(context) }
    val st by AvatarStore.state.collectAsState()
    val upload = rememberUploadOne()
    Sheet({ AvatarPick.close() }) {
        val s = st
        if (s == null) AvatarStoreWait()
        else AvatarPickView(
            s, t.holder, t.name, upload,
            onSave = { ref ->
                AvatarStore.putRef(context, t.holder, ref).also { if (it == null) kitToast(if (ref == null) "已恢复默认头像" else "头像已换, 群里, @ 候选和右栏一起更新") }
            },
            onClose = { AvatarPick.close() },
            rename = t.rename,
        )
    }
}

@Composable
private fun AvatarStoreWait() {
    val context = LocalContext.current.applicationContext
    val err by AvatarStore.error.collectAsState()
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val m = Modifier.padding(16.dp)
    err?.let { KitError(it, m) { scope.launch { AvatarStore.load(context) } } } ?: KitLoading(m)
}

/** 我的 → 头像 整页。 */
@Composable
fun AvatarsPage(onBack: (() -> Unit)?) {
    val context = LocalContext.current.applicationContext
    LaunchedEffect(Unit) {
        AvatarStore.load(context)
        // avatars 帧由 ChatDirectory.onSync 重取; 这里补长连接重连后的一次
        PushBus.onReconnect { AvatarStore.load(context) }
    }
    val st by AvatarStore.state.collectAsState()
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var pack by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    val uploads = rememberUploadMany()
    SettingsPageFrame(SettingsPage.AVATARS.title, onBack) {
        val s = st
        if (s == null) AvatarStoreWait()
        else AvatarsSections(s, kind, { kind = it }, object : AvatarActions {
            override fun openPack(id: String) { pack = id }
            override fun newPack() { creating = true }
            override fun pick(holder: String) { AvatarPick.open(holder, s.holder(holder)?.name ?: holder) }
            override suspend fun setDefault(kind: String, pack: String?): String? = AvatarStore.putDefault(context, kind, pack)
            override fun toast(text: String) = kitToast(text)
        })
    }
    val s = st
    val p = s?.pack(pack)
    if (s != null && p != null) Sheet({ pack = null }) {
        AvatarPackView(s, p, uploads, { name, items -> AvatarStore.patchPack(context, p.id, name, items) }, { pack = null })
    }
    if (creating) Sheet({ creating = false }) {
        AvatarNewPackView(uploads, { name, forKind, items ->
            AvatarStore.createPack(context, name, forKind, items).also { if (it == null) kitToast("已建头像包「$name」, ${items.size} 张") }
        }, { creating = false })
    }
}

/** 我的 根页 "头像" 一行的值: 自己的包几个 (还没取到不写)。 */
fun avatarsSummary(st: AvatarState?): String = st?.packs?.count { it.source == AvatarModel.SOURCE_USER }?.let { if (it > 0) "$it 个自己的包" else "包与默认" }.orEmpty()

/** 发送者 (群资料长按, 系统发送者页) 的换头像: sid 是 ctx:<令牌 id> 或来源 id, 映射成 holder。 */
fun openSenderAvatar(sid: String, name: String, rename: (suspend (String) -> Unit)? = null) =
    AvatarPick.open(AvatarModel.holderOfSource(sid), name, rename)

/** 恢复默认 (ref null), 失败给原因。 */
suspend fun resetAvatar(context: android.content.Context, holder: String): String? = AvatarStore.putRef(context, holder, null as AvatarRef?)
