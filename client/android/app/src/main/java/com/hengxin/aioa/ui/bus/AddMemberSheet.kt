package com.hengxin.aioa.ui.bus

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.KitPeoplePicker
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.PickPerson
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.ui.chat.PersonFace
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private val PAD = 20.dp

/**
 * 加成员弹层 (项目设置与工作区设置的 +): 按名字搜全部账号 (已在里面的不列), 多选, 身份菜单, 一个主键。
 * roles 第一项是默认身份; add 抛错时留在弹层里显示原因; 返回键与点外面关弹层。
 */
@Composable
fun <R> AddMemberSheet(
    users: Map<String, UserCard>,
    existing: Set<String>,
    roles: List<R>,
    label: (R) -> String,
    add: suspend (List<String>, R) -> Unit,
    close: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf(emptySet<String>()) }
    var role by remember { mutableStateOf(roles.first()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val people = remember(users, existing) {
        users.values.filter { it.id !in existing }.sortedBy { it.name }.map { PickPerson(it.id, it.name, it.handle) }
    }
    Sheet(close) {
        KitPeoplePicker(
            "添加成员", people, query, { query = it }, picked, { id -> picked = if (id in picked) picked - id else picked + id },
            face = { p -> PersonFace(p.id, p.name, 40.dp, avatar = users[p.id]?.avatar) },
        ) {
            MenuRow("身份", label(role)) { done -> roles.forEach { r -> CheckItem(label(r), r == role, { role = r; done() }) } }
            if (error.isNotEmpty()) Paragraph(error, Aioa.colors.danger, 13, modifier = Modifier.padding(horizontal = PAD))
            HxButton(
                if (picked.isEmpty()) "添加" else "添加 ${picked.size} 人", {
                    busy = true
                    error = ""
                    scope.launch {
                        try { add(picked.toList(), role); close() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message.orEmpty() } finally { busy = false }
                    }
                },
                Modifier.fillMaxWidth().padding(horizontal = PAD), size = HxButtonSize.Lg, enabled = picked.isNotEmpty(), loading = busy,
            )
        }
    }
}
