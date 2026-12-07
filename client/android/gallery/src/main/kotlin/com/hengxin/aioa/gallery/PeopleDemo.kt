package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.GlassBox
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.MetaGroup
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.Text

// 布局 v2 S13 / S14 / S15 / S18 样张: App 的 ui/people 与 settings/MeRoot 用同一组件 (MetaRow, GlassGlyph), 这里用假数据复刻
private const val SEP = " · "
private val COL = 390.dp
private const val FACE = 40

/** 参与者站三段 + 我的分组 + 接入等待行 + 身份 sheet 的档案行。 */
@Composable
fun PeopleDemo() {
    val c = Aioa.colors
    var seg by remember { mutableStateOf("agent") }
    Column(Modifier.width(COL), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("参与者", c.text, 22)
        when (seg) {
            "people" -> MetaGroup {
                MetaRow("小明", "单聊${SEP}2 分钟前", lead = { KitAvatar("小", FACE.dp, com.hengxin.aioa.kit.Face.Person(null)) }, end = { MetaChevron() })
                MetaRow("妈妈", "单聊${SEP}昨天", lead = { KitAvatar("妈", FACE.dp, com.hengxin.aioa.kit.Face.Person(null)) }, end = { MetaChevron() })
            }
            "agent" -> MetaGroup {
                MetaRow("oa_1", "读 3 个群${SEP}指令 v7${SEP}最近活跃 2 分钟前", value = "HX-AIOA 开发", status = "活跃", valueColor = c.textSecondary, statusColor = c.success, lead = { AgentFace("oa_1") })
                MetaRow("PR 助手", "读 1 个群${SEP}指令 v3${SEP}最近活跃 3 小时前", value = "GitHub", status = "指令待更新", valueColor = c.textSecondary, statusColor = c.warning, lead = { AgentFace("PR 助手") })
            }
            else -> MetaGroup {
                MetaRow("nas-probe", "探针${SEP}主体 nas-01", lead = { GlassGlyph("server") }, end = { MetaChevron() })
                MetaRow("GitHub", "GitHub${SEP}主体 HengXin666/HX-AIOA", lead = { GlassGlyph("github") }, end = { MetaChevron() })
            }
        }
        Tabs(listOf(TabItem("people", "人", badge = 2), TabItem("agent", "Agent", badge = 2), TabItem("source", "来源", badge = 2)), seg, { seg = it }, Modifier.fillMaxWidth())
        SectionTitle("我 · 总线")
        MetaGroup {
            MetaRow("通知设置", status = "已开启", lead = { GlassGlyph("bell") }, end = { MetaChevron() })
            MetaRow("数据源", status = "4 个", lead = { GlassGlyph("send") }, end = { MetaChevron() })
            MetaRow("可读其他 Agent", "等协议 G1 上线后可开", dim = true, lead = { GlassGlyph("users") }, end = { FlatSwitch(false, enabled = false) })
        }
        SectionTitle("接入 · 等待")
        MetaGroup { MetaRow("等待第一条消息…", "跑一下上面那行", lead = { GlassBox { Spinner(18.dp) } }) }
        SectionTitle("身份")
        MetaGroup {
            MetaRow("HengXin${SEP}主人", "oa.example.com${SEP}在线${SEP}未读 12", selected = true, lead = { KitAvatar("衡", FACE.dp, com.hengxin.aioa.kit.Face.Person(null)) }, end = { Icon("check", c.text, 18.dp) })
            MetaRow("添加服务器或账号", "今天只能放一个档案: 会先退出当前账号", lead = { GlassGlyph("plus") })
        }
    }
}
