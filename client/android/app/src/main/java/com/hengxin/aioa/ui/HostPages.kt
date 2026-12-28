package com.hengxin.aioa.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.VIEW_MAIL
import com.hengxin.aioa.ui.drive.DriveGate
import com.hengxin.aioa.ui.pview.PluginMounts
import com.hengxin.aioa.ui.pview.SLOT_RES_NAV
import com.hengxin.aioa.ui.pview.SLOT_SPACE_ACTION
import com.hengxin.aioa.ui.pview.SLOT_SPACE_PAGE
import com.hengxin.aioa.ui.pview.SlotMount

// 宿主原生页 (#1359): 与 protocol/src/v1/host-pages.ts 的 HOST_PAGES 同名同插槽 (HostPagesTest 核对), 插件在清单 mounts 里写 host 声明, 宿主只按挂载画
const val HOST_RES_HOSTS = "res.hosts"
const val HOST_RES_CF = "res.cf"
const val HOST_RES_GH = "res.gh"
const val HOST_RES_DRIVE = "res.drive"
const val HOST_RES_TERM = "res.term"
const val HOST_RES_DOCKER = "res.docker"
const val HOST_CLOUD_AGENT_SPACE = "cloud-agent.space"
const val HOST_MAIL_SPACE = "mail.space"
const val HOST_DISPATCH_STATS = "dispatch.stats"
const val HOST_DISPATCH_FAILS = "dispatch.fails"
const val HOST_RECEIPT_STATS = "receipt.stats"
// 插件自己的空间 id 前缀, 与 protocol PLUGIN_SPACE_PREFIX 一致
private const val PLUGIN_SPACE_PREFIX = "widgets:"

/** 原生页 id -> 插槽; CF 额度是宿主 core 条目, 插件声明了也不认。 */
val HOST_PAGES: Map<String, String> = mapOf(
    HOST_RES_HOSTS to SLOT_RES_NAV, HOST_RES_CF to SLOT_RES_NAV, HOST_RES_GH to SLOT_RES_NAV, HOST_RES_DRIVE to SLOT_RES_NAV,
    HOST_RES_TERM to SLOT_RES_NAV, HOST_RES_DOCKER to SLOT_RES_NAV, HOST_CLOUD_AGENT_SPACE to SLOT_SPACE_PAGE, HOST_MAIL_SPACE to SLOT_SPACE_PAGE,
    HOST_DISPATCH_STATS to SLOT_SPACE_ACTION, HOST_DISPATCH_FAILS to SLOT_SPACE_ACTION, HOST_RECEIPT_STATS to SLOT_SPACE_ACTION,
)
val HOST_CORE: Set<String> = setOf(HOST_RES_CF)
/** 整页接管某 view 的群的原生页 (#2284, protocol chatView): 群只当推送与未读的载体, 不进群列表, 打开它改去插件空间。 */
val HOST_CHAT_VIEWS: Map<String, String> = mapOf(HOST_MAIL_SPACE to VIEW_MAIL)

private fun valid(m: SlotMount) = m.host != null && HOST_PAGES[m.host] == m.slot && m.host !in HOST_CORE

/** 本账号挂了哪些资源子项原生页 (CF 额度不在里面, 宿主自己画)。 */
fun resHosts(all: List<SlotMount>): Set<String> = all.filter { it.slot == SLOT_RES_NAV && valid(it) }.mapNotNull { it.host }.toSet()

/** 插件自己的空间 id (清单 widgets 落成的), 与 protocol widgetSpaceOf 一致。 */
fun widgetSpaceOf(plugin: String): String = PLUGIN_SPACE_PREFIX + plugin

/** 空间整页挂的原生页: 插件自己的空间 (widgets:<插件>) 有 space.page 挂载才整页, 否则 null (照常画面板)。 */
fun hostPageOf(space: Space, all: List<SlotMount>): String? =
    all.filter { it.slot == SLOT_SPACE_PAGE && valid(it) && widgetSpaceOf(it.plugin) == space.id }.minWithOrNull(compareBy({ it.order }, { it.id }))?.host

/** 空间页头动作挂的原生页, 按 order 排, 同一原生页只留一个。 */
fun hostActionsOf(spaceId: String, all: List<SlotMount>): List<SlotMount> =
    all.filter { it.slot == SLOT_SPACE_ACTION && valid(it) && widgetSpaceOf(it.plugin) == spaceId }.sortedWith(compareBy({ it.order }, { it.id })).distinctBy { it.host }

/** 接管这类群的插件 (它在自己空间整页挂了 HOST_CHAT_VIEWS 里的原生页); 没有就照常当群。 */
fun carrierOf(view: String?, all: List<SlotMount>): String? {
    val host = HOST_CHAT_VIEWS.entries.firstOrNull { it.value == view }?.key ?: return null
    return all.firstOrNull { it.slot == SLOT_SPACE_PAGE && it.host == host && valid(it) }?.plugin
}

/** 插件空间接管了的群 (群列表不列)。 */
fun carriedChannels(metas: Collection<ChatMeta>, all: List<SlotMount>): Set<String> = metas.filter { carrierOf(it.view, all) != null }.map { it.channel }.toSet()

/** 群列表要列的行: 去掉插件空间接管了的群。 */
fun listedRows(rows: List<GroupRowData>, all: List<SlotMount>): List<GroupRowData> = rows.filter { carrierOf(it.meta?.view, all) == null }

/** 挂载清单 (跟着插件启用停用变)。 */
@Composable
fun rememberAllMounts(): List<SlotMount> {
    val all by PluginMounts.cache.flow.collectAsState()
    return all
}

@Composable
fun rememberResHosts(): Set<String> {
    val all = rememberAllMounts()
    return remember(all) { resHosts(all) }
}

/** 网盘入口: 网盘可用且网盘插件挂了资源子项。 */
@Composable
fun rememberDriveOn(): Boolean = DriveGate.on == true && HOST_RES_DRIVE in rememberResHosts()
