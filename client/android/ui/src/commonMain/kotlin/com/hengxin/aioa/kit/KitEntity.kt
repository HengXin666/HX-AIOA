package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 实体资料页头 (#535 entity-card), 对齐 Web src/ui/kit/entity.tsx 的 KitEntityHead: 账号, 工作区, 项目, 群, 发送者 / 成员, Agent 一律这一个件

/** 资料卡 (弹层, 抽屉顶部) 与资料页 (群信息, 个人信息顶部) 两档。 */
enum class KitEntitySize(val face: Dp, val nameSp: Int, val gap: Dp) {
    Card(52.dp, 17, 12.dp),
    Page(64.dp, 22, 14.dp),
}

/**
 * 头像 + 名字 + 次行 (+ 标签, 右侧动作)。头像是插槽, 按 [KitEntitySize.face] 画; 能换头像时调用方套上头像件自己的更换控件。
 * Page 自带一张组卡底, Card 不带底 (放进 Sheet)。onOpen 给了整块可点 (打开资料页)。
 */
@Composable
fun KitEntityHead(
    name: String,
    modifier: Modifier = Modifier,
    sub: String? = null,
    size: KitEntitySize = KitEntitySize.Card,
    onOpen: (() -> Unit)? = null,
    tags: (@Composable RowScope.() -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
    avatar: @Composable () -> Unit,
) {
    val c = Aioa.colors
    val body = @Composable { m: Modifier ->
        Row(m.fillMaxWidth().then(if (onOpen != null) Modifier.pointerTap(onOpen) else Modifier), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(size.gap)) {
            Box { avatar() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(name, c.text, size.nameSp, weight = FontWeight.SemiBold)
                sub?.takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 13) }
                tags?.let { Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically, content = it) }
            }
            end?.invoke()
        }
    }
    if (size == KitEntitySize.Page) ListGroup(modifier) { body(Modifier.padding(16.dp)) } else body(modifier)
}
