package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.hxui.kitClickable
import com.hengxin.aioa.kit.KitEntityHead
import com.hengxin.aioa.kit.KitEntitySize
import com.hengxin.hxui.KitInlineEdit
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Sheet
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import com.hengxin.hxui.Text as KitText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.AgentBrand
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.hxui.Icons
import com.hengxin.aioa.proto.SenderLook
import androidx.compose.ui.graphics.ImageBitmap
import com.hengxin.aioa.data.AvatarIndex
import com.hengxin.aioa.data.UserFaces
import com.hengxin.aioa.data.Me
import androidx.compose.runtime.collectAsState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * 发送者头像 (#123): 主人给来源 (sid) 设的图片头像, 服务端存, chat_sync senders 时重拉;
 * 没设时 Agent 认得出品牌画品牌头像, 其余 (系统来源, 认不出的 Agent, 没照片的人) 画中性人形 (#462)。
 */
/** 一个登记过的系统发送者 (#128); agent 为现有云 Agent, gone 为已移出的 Agent (只为旧消息留头像, 设置页不列) (#139)。 */
data class SenderInfo(
    val sid: String, val name: String, val alias: String?, val avatar: String?, val icon: String?, val last: Long,
    val agent: Boolean = false, val gone: Boolean = false,
    // 头像统一 (#2123): 服务端经 avatar.resolve 算好的那张 (SenderMeta.shown), 老服务端没有为 null
    val shown: com.hengxin.aioa.proto.AvatarShown? = null,
) {
    val display: String get() = alias ?: name
}

object Senders {
    private val metas = mutableStateMapOf<String, SenderInfo>()
    const val PATH = ApiPaths.PATH_SENDERS
    const val CACHE = "senders"
    const val TOPIC = "senders"

    /** 最近出现的在前。 */
    fun list(): List<SenderInfo> = metas.values.sortedByDescending { it.last }

    fun avatarOf(sid: String?): String? = sid?.let { metas[it]?.let { m -> (m.shown as? com.hengxin.aioa.proto.AvatarShown.Img)?.id ?: m.avatar.takeIf { m.shown == null } } }

    /** 服务端下发的内置图 (#2123); 没有给 null。 */
    fun builtinOf(sid: String?): String? = sid?.let { (metas[it]?.shown as? com.hengxin.aioa.proto.AvatarShown.Builtin)?.item }

    fun aliasOf(sid: String?): String? = sid?.let { metas[it]?.alias }

    /** 登记表里的来源图形 (服务端最新的), 消息上的是发出时的。 */
    fun iconOf(sid: String?): String? = sid?.let { metas[it]?.icon }

    fun all(): Set<String> = metas.values.mapNotNull { it.avatar }.toSet()

    fun apply(body: JSONObject?) {
        val arr = body?.optJSONArray("senders") ?: return
        val next = (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.map { o ->
            SenderInfo(
                o.optString("sid"), o.optString("name").ifEmpty { o.optString("sid") },
                o.optString("alias").ifEmpty { null }, o.optString("avatar").ifEmpty { null },
                o.optString("icon").ifEmpty { null }, o.optLong("last"),
                o.optBoolean("agent"), o.optBoolean("gone"), com.hengxin.aioa.proto.AvatarModel.shownIn(o, "shown"),
            )
        }.filter { it.sid.isNotEmpty() }.associateBy { it.sid }
        metas.keys.filter { it !in next }.forEach { metas.remove(it) }
        next.forEach { (k, v) -> if (metas[k] != v) metas[k] = v }
    }

    fun setLocal(sid: String, change: (SenderInfo) -> SenderInfo) {
        metas[sid]?.let { metas[sid] = change(it) }
    }
}

/** 消息头像统一尺寸 (#127): 气泡, 收藏, 横幅都用它, 主人设的图片在这个尺寸下也看得清。 */
val MESSAGE_AVATAR = 40.dp

/** 消息里的发送者头像: 主人设的图片 > 账号头像 > Agent 品牌 > 来源图形 > 中性人形。 */
@Composable
fun SenderAvatar(msg: ServerFrame.Msg, size: Dp, modifier: Modifier = Modifier, avatar: String? = null) =
    SenderFace(msg.sid, Names.of(msg), size, modifier, avatar, icon = msg.srcIcon, type = msg.srcType)

/**
 * 画一个人的唯一入口 (#469): 只给 uid, 头像按账号取: 调用方手上的 (成员页) > 自己读 [Me.face], 别人读打开群时记下的 [AvatarIndex], 没记下的按批问服务端 [UserFaces] > 中性人形。
 * 主人给这个发送者设过图时先用它 (同 #462); 红线: 不画首字, 不按哈希配吉祥物。
 */
@Composable
fun PersonFace(uid: String, name: String, size: Dp, modifier: Modifier = Modifier, avatar: String? = null) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val self by Me.face.collectAsState()
    val sid = MentionOps.USER_PREFIX + uid
    val mine = uid == Me.uid
    val known = Senders.avatarOf(sid) ?: avatar ?: self.takeIf { mine }
    val img by androidx.compose.runtime.produceState(known?.let { Avatars.cached(it) }, known, sid) {
        val id = known ?: sid.takeIf { !mine }?.let { withContext(Dispatchers.IO) { AvatarIndex.sender(context, it) ?: UserFaces.of(context, it) } }
        value = id?.let { Avatars.load(context, it) }
    }
    KitAvatar(name, size, Face.Person(img), modifier)
}

/**
 * 发送者头像 (#462 #859, 两端同源): 真人 (user:<uid>) 交给 [PersonFace]; Agent 与系统来源经切点 ui.sender.face 的 [SenderLook]:
 * 主人设的图 > 调用方给的 > Agent 品牌 > 来源图形 (icon / type 是消息上的) > 中性人形; 一律圆形 (含 Agent 的图)。
 */
@Composable
fun SenderFace(
    sid: String?, name: String, size: Dp, modifier: Modifier = Modifier, avatar: String? = null, agent: Boolean = Names.isAgent(sid), brand: AgentBrand? = brandOf(name, sid), seed: String? = null,
    icon: String? = null, type: String? = null,
) {
    val uid = sid?.takeIf { !agent && it.startsWith(MentionOps.USER_PREFIX) }?.removePrefix(MentionOps.USER_PREFIX)
    if (uid != null) PersonFace(uid, name, size, modifier, avatar)
    else SourceFace(sid, name, size, modifier, avatar, agent, brand, seed, icon, type)
}

/** [SenderLook] 的结果转成 Face: 来源图形画琉璃圆, 品牌画品牌, 认不出品牌的 Agent 交给 KitAvatar 按 seed 画二次元兜底 (#757), 认不出的来源画人形; bmp 是已取到的图。 */
fun lookFace(look: SenderLook.Look, brand: AgentBrand?, bmp: ImageBitmap?, builtin: String? = null): Face = when (look.kind) {
    SenderLook.AGENT -> Face.Agent(brand.takeIf { builtin == null }, bmp, builtin)
    SenderLook.SYSTEM -> Face.System(look.glyph ?: SenderLook.FACE_GLYPH, bmp, builtin)
    else -> Face.Other(bmp, builtin)
}

@Composable
private fun SourceFace(sid: String?, name: String, size: Dp, modifier: Modifier, avatar: String?, agent: Boolean, brand: AgentBrand?, seed: String?, icon: String?, type: String?) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val known = Senders.avatarOf(sid) ?: avatar
    val img by androidx.compose.runtime.produceState(known?.let { Avatars.cached(it) }, known, sid) {
        val id = known ?: sid?.takeIf { !agent }?.let { withContext(Dispatchers.IO) { AvatarIndex.sender(context, it) } }
        value = id?.let { Avatars.load(context, it) }
    }
    // 品牌只认 Agent: 系统来源的名字撞上品牌词 (如 "GitHub 同步") 也画来源图形; Agent 的图也是圆形 (#859)
    val look = SenderLook.of(Icons.names::contains, sid, Senders.iconOf(sid) ?: icon, type, brand = brand?.takeIf { agent }?.name, agent = agent, seed = seed)
    KitAvatar(look.seed ?: sid ?: name, size, face = lookFace(look, brand?.takeIf { agent }, img, Senders.builtinOf(sid)), modifier = modifier)
}

/** 头像 id 的位图: 先给缓存, 没有就后台读 (本地文件或下载); id 为空给 null。 */
@Composable
fun rememberAvatarBitmap(id: String?): androidx.compose.ui.graphics.ImageBitmap? {
    val context = androidx.compose.ui.platform.LocalContext.current
    val img by androidx.compose.runtime.produceState(id?.let { Avatars.cached(it) }, id) { value = id?.let { Avatars.load(context, it) } }
    return img
}

/** 接入 Agent 的头像 (#711, 同 Web AgentFace.tsx): 只画服务端解析好的 face (设的图 > 它生成的头像 seed > 产品品牌 > 按 key 组合的兜底, #757); @ 候选, 消息, 成员栏, 群资料同一个。 */
@Composable
fun rememberAgentFace(face: com.hengxin.aioa.proto.AgentFace?): Face.Agent = com.hengxin.aioa.ui.groupinfo.agentKitFace(face, rememberAvatarBitmap(com.hengxin.aioa.ui.groupinfo.agentPhotoId(face)))

/** key 是来源 id (ctx:<令牌 id> / 定时巡群的 sourceId); 兜底的种子先用它生成的 seed。 */
@Composable
fun AgentFaceAvatar(key: String, face: com.hengxin.aioa.proto.AgentFace?, size: Dp, modifier: Modifier = Modifier) = KitAvatar(com.hengxin.aioa.ui.groupinfo.agentSeed(face, key), size, rememberAgentFace(face), modifier)

/** 改系统发送者与 Agent 的名字和头像 (消息里点头像, Agent 资料卡的 "名字与头像", 或系统发送者页点一行)。 */
@Composable
fun SenderEditSheet(sid: String, fallbackName: String, dir: ChatDirectory, close: () -> Unit) {
    val info = Senders.list().find { it.sid == sid }
    // 新接入的云 Agent 本机可能还没拉到登记 (#121), 打开时补拉一次
    androidx.compose.runtime.LaunchedEffect(sid) { if (info == null) dir.refreshSenders() }
    var error by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf(false) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current.applicationContext
    // 换头像 (#2123): 开设置 → 头像 同一个换头像弹层 (选包点一张 / 上传 / 恢复默认), 写 avatar-state 的 grant: / src: 那行
    val pick: () -> Unit = {
        close()
        com.hengxin.aioa.ui.settings.openSenderAvatar(sid, info?.display ?: fallbackName)
    }
    Sheet(close) {
        Column(Modifier.padding(horizontal = 18.dp).padding(bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // 资料头一律 KitEntityHead (#535 entity-card); 点头像换头像
            KitEntityHead(info?.display ?: fallbackName, sub = if (info?.alias != null) "$sid · 默认名 ${info.name}" else sid) {
                SenderFace(sid, info?.display ?: fallbackName, KitEntitySize.Card.face, Modifier.kitClickable { if (info != null) pick() })
            }
            if (info == null) {
                KitText("这个发送者还没登记 (不是系统发送者或 Agent), 只能看。", MaterialTheme.colorScheme.outline, 13, maxLines = Int.MAX_VALUE)
            } else {
                // 云 Agent 只有一个名字 (#139): 直接改名字; 系统发送者改的是别名, 清空用默认名; 名字就地改 (#535 inline-edit)
                val name = if (info.agent) info.name else info.alias.orEmpty()
                val label = if (info.agent) "名字 (和 Agent 设置里的名字是同一个)" else "名字 (留空用默认名 ${info.name})"
                if (editing) KitInlineEdit(name, { v -> dir.renameSender(sid, v.ifEmpty { null }, info.agent)?.let { throw IllegalStateException(it) } }, Modifier.fillMaxWidth(),
                    editing = true, onEditingChange = { editing = it }, label = label, allowEmpty = !info.agent,
                    validate = { if (it.length > NAME_MAX) "最多 $NAME_MAX 个字" else null })
                else KitRow("名字", status = name.ifEmpty { "默认 ${info.name}" }, end = { MetaChevron() }, onClick = { editing = true })
                SheetRow("换头像") { pick() }
                if (info.avatar != null || info.shown is com.hengxin.aioa.proto.AvatarShown.Img || info.shown is com.hengxin.aioa.proto.AvatarShown.Builtin) SheetRow("头像恢复默认") {
                    scope.launch { error = com.hengxin.aioa.ui.settings.resetAvatar(context, com.hengxin.aioa.proto.AvatarModel.holderOfSource(sid)) }
                }
                KitText("所有群里这个发送者都会换掉, 其它设备同步; 改名后新消息按新名字发。", MaterialTheme.colorScheme.outline, 12, maxLines = Int.MAX_VALUE)
            }
            error?.let { KitText(it, MaterialTheme.colorScheme.error, 13, maxLines = Int.MAX_VALUE) }
        }
    }
}

private const val NAME_MAX = 32

@Composable
private fun SheetRow(label: String, onClick: () -> Unit) {
    KitRow(label, titleColor = MaterialTheme.colorScheme.primary, onClick = onClick)
}
