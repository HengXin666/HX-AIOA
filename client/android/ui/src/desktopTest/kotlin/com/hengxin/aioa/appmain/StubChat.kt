// 截图测试里代替 App 主源码 ui/chat 下摸安卓的件: 头像同真 Senders.kt 最后那句 KitAvatar, 只是没有下载的照片
package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.AgentBrand
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.proto.MentionDelivery
import com.hengxin.aioa.proto.ServerFrame

object Senders { fun aliasOf(sid: String?): String? = null; fun avatarOf(sid: String?): String? = null }

// 同 LiveTurnState.kt 的 id 规则
internal fun liveId(m: ServerFrame.Msg): String = LIVE_PREFIX + (com.hengxin.aioa.proto.LiveTurns.keyOf(m.sid, m.dedupe) ?: m.id.orEmpty())
internal const val LIVE_PREFIX = "live:"

// AgentChatSheet.kt 读服务端推的投递缓存, 这里没有服务端
@Composable
internal fun rememberDeliveries(channel: String, seq: Long): List<MentionDelivery> = emptyList()

// 同 Senders.kt: 人是 Face.Person, Agent 是 Face.Agent(品牌)
@Composable
fun SenderFace(sid: String?, name: String, size: Dp, modifier: Modifier = Modifier, avatar: String? = null, agent: Boolean = Names.isAgent(sid), brand: AgentBrand? = brandOf(name, sid), seed: String? = null, icon: String? = null, type: String? = null) =
    if (!agent && sid?.startsWith("user:") == true) KitAvatar(name, size, Face.Person(null), modifier) else KitAvatar(seed ?: name, size, Face.Agent(brand), modifier)

@Composable
fun AgentFaceAvatar(key: String, face: com.hengxin.aioa.proto.AgentFace?, size: Dp, modifier: Modifier = Modifier) =
    KitAvatar(com.hengxin.aioa.ui.groupinfo.agentSeed(face, key), size, com.hengxin.aioa.ui.groupinfo.agentKitFace(face, null), modifier)

// 同 RoomApi.kt 的行类型
data class RoomMember(val id: String, val name: String, val display: String, val role: String, val avatar: String? = null, val joined: Long = 0)

// ChatMeta.kt 里 GroupRoom 读的那几项
data class ChatMeta(val isDm: Boolean = false, val shared: Boolean = true, val members: Int = 3, val agents: List<Any> = emptyList(), val digest: String? = null, val notify: com.hengxin.aioa.proto.NotifyMode? = null)
internal fun digestLabel(d: String?): String? = null
object MentionOps { const val USER_PREFIX = "user:" }
// 同 CopyText.kt 纯文字那支
fun copyText(m: ServerFrame.Msg): String = m.text
