package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxMention
import com.hengxin.aioa.proto.CtxMentionMode
import kotlinx.coroutines.launch

private const val F_MODE = "mention"
private const val F_USERS = "users"
private val SPLIT = Regex("[,\\s]+")

fun mentionProblem(m: CtxMention): String? {
    val n = m.users.orEmpty().size
    return if (m.mode == CtxMentionMode.LIST && n !in 1..Ctx.MENTION_USERS_MAX) "指定成员要写 1 到 ${Ctx.MENTION_USERS_MAX} 个账号 id" else null
}

/** "谁能 @": 仅自己 / 所有人 / 指定成员 (账号 id, 颁发者总在内); 不在范围内的 @ 静默不触发。 */
@Composable
fun MentionForm(m: CtxMention, set: (CtxMention) -> Unit) {
    var users by remember { mutableStateOf(m.users.orEmpty().joinToString(", ")) }
    val fields = listOfNotNull(
        KitField(F_MODE, "谁能 @", KitFieldType.Select, options = CtxMentionMode.entries.map { it.wire to mentionModeLabel(it) }, hint = "别人 @ 它不在允许内时不触发"),
        KitField(F_USERS, "指定成员", placeholder = "账号 id, 逗号分隔", hint = "你自己总能 @").takeIf { m.mode == CtxMentionMode.LIST },
    )
    KitForm(fields, mapOf(F_MODE to m.mode.wire, F_USERS to users), { k, v ->
        if (k == F_MODE) CtxMentionMode.of(v.toString())?.let { set(CtxMention(it, if (it == CtxMentionMode.LIST) parse(users) else null)) }
        else {
            users = v.toString()
            set(CtxMention(CtxMentionMode.LIST, parse(users)))
        }
    })
}

private fun parse(s: String) = s.split(SPLIT).filter { it.isNotEmpty() }.distinct()

/** 列表里改 "谁能 @" (PATCH, 立刻生效)。 */
@Composable
fun MentionEditor(api: CtxApi, g: CtxGrant, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    var m by remember(g.id, g.mention) { mutableStateOf(g.mention ?: CtxMention.DEFAULT) }
    var err by remember { mutableStateOf<String?>(null) }
    MentionForm(m) { m = it }
    err?.let { KitNotice(it, KitTone.Danger) }
    if (m != (g.mention ?: CtxMention.DEFAULT)) KitActions(
        listOf(
            KitButton("保存谁能 @", KitTone.Primary) { done ->
                val bad = mentionProblem(m)
                if (bad != null) { err = bad; done() } else scope.launch {
                    api.patchMention(g.id, m).onSuccess { err = null; reload() }.onFailure { err = it.message }
                    done()
                }
            },
        ),
        small = true,
    )
}
