package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.INVITE_TTL_DEFAULT
import com.hengxin.aioa.proto.ttlLabel

// 盲审 #387 "邀请和过滤器还是平铺表单" 改成行 + 弹层后的复刻: App settings/MembersPage.kt 与 ui/ctx/CtxRuleSheet.kt, 假数据
private const val INVITE_NOTE = "邀请码只能用一次。对方在 App 首次配置页填服务端地址, 邀请码, 自己的用户名和密码即可注册。"

/** 同 App MembersPage: 成员一组, 邀请同学一组 (身份 / 审批 / 有效期 / 加入工作区 四行只显示当前值, 一行生成)。 */
@Composable
fun MembersInviteShot() = AdminFrame("成员与邀请") {
    AdminGroup("成员") {
        // 同 App ChatAvatar: 账号头像, 没传是吉祥物图, 圆形; 不画人形图标
        MetaRow("恒心", "hx · 母号", lead = { KitAvatar("恒心", META_LEAD, Face.Person(samplePhoto(0))) }, status = "正常")
        MetaRow("小雨", "xiaoyu · 成员", lead = { KitAvatar("小雨", META_LEAD, Face.Person(samplePhoto(4))) }, status = "停用", statusColor = Aioa.colors.danger)
        MetaRow("阿杰", "ajie · 成员 · 待审批", lead = { KitAvatar("阿杰", META_LEAD, Face.Person(samplePhoto(5))) }, status = "通过审批", statusColor = Aioa.colors.accent)
    }
    AdminGroup("邀请同学") {
        MetaRow("身份", lead = { GlassGlyph("shield-check") }, status = "成员", end = { MetaChevron() })
        MetaRow("注册后需要我审批", lead = { GlassGlyph("circle-check") }, end = { FlatSwitch(true) })
        MetaRow("有效期", lead = { GlassGlyph("clock") }, status = ttlLabel(INVITE_TTL_DEFAULT), end = { MetaChevron() })
        MetaRow("加入工作区", lead = { GlassGlyph("layers") }, status = "新手村 + HX-AIOA", end = { MetaChevron() })
        MetaRow("生成邀请码", "生成后复制发给同学", lead = { GlassGlyph("key-round") }, end = { MetaChevron() })
    }
    Paragraph(INVITE_NOTE, Aioa.colors.textSecondary, 12, modifier = Modifier.padding(horizontal = 16.dp))
}

/** 同 App: 生成后的确认框, 码只显示这一次, 主键复制。 */
@Composable
fun MembersInviteCodeShot() = ShotDialog({ MembersInviteShot() }) {
    ConfirmCard("邀请码", "hxi_7Qm2vT9kXc\n\n${ttlLabel(INVITE_TTL_DEFAULT)}内有效, 只能用一次; 码只显示这一次。", "复制", "取消", ConfirmTone.Default, busy = false, error = "", onCancel = {}, onConfirm = {})
}

/** 同 App RuleSheet: 规则弹层, 动作与消息类型用菜单, 字段一行一个当前值, 底部删除这条。 */
@Composable
fun CtxRuleSheetShot() = ShotSheet({ CtxFilterShot() }) {
    val c = Aioa.colors
    SheetHeader("规则 1 · 打码")
    Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 18.dp)) {
        MetaRow("动作", status = "打码", end = { MetaChevron() })
        MetaRow("消息类型", status = "文字", end = { MetaChevron() })
        MetaRow("发送人", status = "账号 id, 空为任何人", statusColor = c.textTertiary, end = { MetaChevron() })
        MetaRow("群", status = "群 id, 空为全部", statusColor = c.textTertiary, end = { MetaChevron() })
        MetaRow("正文匹配", status = "正则, 空为不限", statusColor = c.textTertiary, end = { MetaChevron() })
        MetaRow("要遮住的", status = "1\\d{10}", end = { MetaChevron() })
        MetaRow("换成", status = "***", statusColor = c.textTertiary, end = { MetaChevron() })
        MetaRow("删除这条规则", titleColor = c.danger, lead = { GlassGlyph("trash-2", c.danger) })
    }
}
