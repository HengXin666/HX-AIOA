package com.hengxin.aioa.ui

import com.hengxin.hxui.HomeSection
import com.hengxin.aioa.ui.groupinfo.GiSection
import com.hengxin.aioa.Constants
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.hxui.enter
import com.hengxin.aioa.net.ErrKind
import com.hengxin.aioa.proto.placeLabel
import com.hengxin.aioa.ui.agents.AgentSettingsPage
import com.hengxin.aioa.ui.agents.MemberPollRows
import com.hengxin.aioa.ui.agents.PollAgentRows
import com.hengxin.aioa.ui.groupinfo.AgentConnectPage
import com.hengxin.aioa.ui.chat.AvatarUploads
import com.hengxin.aioa.ui.chat.InviteDialog
import com.hengxin.aioa.ui.chat.ROLE_ADMIN
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import com.hengxin.aioa.ui.chat.RoomApi
import com.hengxin.aioa.ui.chat.RoomInvite
import com.hengxin.aioa.ui.chat.RoomMembersPage
import com.hengxin.aioa.ui.chat.digestLabel
import com.hengxin.aioa.ui.groupinfo.GiDanger
import com.hengxin.aioa.ui.groupinfo.GiPage
import com.hengxin.aioa.ui.groupinfo.GiToggle
import com.hengxin.aioa.ui.groupinfo.GiValue
import com.hengxin.aioa.ui.groupinfo.GroupHead
import com.hengxin.aioa.ui.groupinfo.ChatRecords
import com.hengxin.aioa.ui.groupinfo.GroupAlbumPage
import com.hengxin.aioa.ui.groupinfo.GroupPicksPage
import com.hengxin.aioa.ui.groupinfo.GroupSearchPage
import com.hengxin.aioa.ui.groupinfo.GsDialog
import com.hengxin.aioa.ui.groupinfo.GsDialogs
import com.hengxin.aioa.ui.groupinfo.GsPage
import com.hengxin.aioa.ui.groupinfo.GsStack
import com.hengxin.aioa.ui.groupinfo.MemberStrip
import com.hengxin.aioa.ui.groupinfo.viewLabel
import kotlinx.coroutines.launch
import com.hengxin.aioa.ui.groupinfo.GiEdit
import com.hengxin.aioa.ui.groupinfo.GiNotice
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.Workspace
import com.hengxin.aioa.ui.groupinfo.MappingEntry
import com.hengxin.aioa.ui.groupinfo.MappingSheet
import com.hengxin.aioa.ui.groupinfo.WorkspaceSection
import com.hengxin.aioa.ui.groupinfo.placeName

private const val AVATAR_FAIL = "头像上传失败: "

/** 群信息 (#137 #506): 子页 (成员, Agent 设置, 查找, 群文件, 精选, 接入 Agent) 叠在这一页里, 返回逐级退。 */
@Composable
fun GroupSettingsPage(model: ChatModel, group: String, onBack: () -> Unit, onOpenPlugins: () -> Unit = {}) {
    var stack by remember(group) { mutableStateOf(GsStack()) }
    BackHandler(enabled = stack.canBack) { stack = stack.back() }
    val push: (GsPage) -> Unit = { stack = stack.push(it) }
    val pop: () -> Unit = { stack = stack.pop() }
    // 资料卡上的 "Agent 设置" (#136) 先记下 keyId 再打开群设置: 直接叠上 Agent 设置, 返回回群设置
    val wanted = model.groups.settingsAgent
    LaunchedEffect(wanted) {
        if (wanted != null) {
            stack = GsStack().push(GsPage.Agent(wanted))
            model.groups.settingsAgent = null
        }
    }
    // 从会话 + 菜单来的接入 (#565): 直接叠上接入页, 关掉回会话而不是群信息
    var fromChat by remember(group) { mutableStateOf(false) }
    // 从议题页来的 (#844): 接入页预选本议题, 不给定时巡群
    var connectTopic by remember(group) { mutableStateOf<com.hengxin.aioa.proto.AgentConnect.Topic?>(null) }
    val connectWanted = model.groups.settingsConnect
    LaunchedEffect(connectWanted) {
        if (connectWanted) {
            stack = GsStack().push(GsPage.Connect)
            fromChat = true
            connectTopic = model.groups.connectTopic
            model.groups.settingsConnect = false
            model.groups.connectTopic = null
        }
    }
    // 长按 "重命名" 直达时名字行已按 editName 进了编辑态, 这里只把标记还原
    LaunchedEffect(group) { model.groups.editName = false }
    when (val top = stack.top) {
        null -> GroupInfoRoot(model, group, onBack, push)
        is GsPage.Members -> RoomMembersPage(model, group, top.agents, pop) { push(GsPage.Agent(it)) }
        is GsPage.Agent -> AgentSettingsPage(model, group, top.keyId, pop)
        GsPage.Search -> GroupSearchPage(model, group, false, pop)
        GsPage.Files -> GroupSearchPage(model, group, true, pop) { push(GsPage.Context) }
        GsPage.Context -> com.hengxin.aioa.ui.groupinfo.SharedContextPage(model, group, pop)
        GsPage.Album -> GroupAlbumPage(model, group, pop)
        GsPage.Picks -> GroupPicksPage(model, group, pop)
        GsPage.Topics -> com.hengxin.aioa.ui.chat.TopicListPage(model, group, pop) { stack = GsStack(); onBack() }
        // 定时巡群用群密钥, 只有群主能接 (同群资料的云 Agent 段)
        GsPage.Connect -> AgentConnectPage(
            model, group, connectTopic == null && isGroupOwner(model.groups.directory.metas[group]), if (fromChat) ({ fromChat = false; connectTopic = null; stack = GsStack(); onBack() }) else pop,
            onGo = { fromChat = false; connectTopic = null; stack = GsStack(); onBack(); onOpenPlugins() }, topic = connectTopic,
        )
    }
}

/** 只有自己的群没有 role, 主人就是群主。 */
private fun isGroupOwner(meta: com.hengxin.aioa.ui.chat.ChatMeta?): Boolean = meta?.role == null || meta.role == ROLE_OWNER

@Composable
private fun GroupInfoRoot(model: ChatModel, group: String, onBack: () -> Unit, push: (GsPage) -> Unit) {
    val g = model.groups
    val dir = g.directory
    val meta = dir.metas[group]
    // 单聊 (#133) 没有 Agent, 邀请, 成员管理与群类型
    val owner = isGroupOwner(meta)
    val manage = owner || meta?.role == ROLE_ADMIN
    val memo = group == MessageDb.MEMO_GROUP
    val dm = meta?.isDm == true
    val context = LocalContext.current
    val api = remember { RoomApi(context.applicationContext) }
    val scope = rememberCoroutineScope()
    var dialog by remember { mutableStateOf<GsDialog?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var invite by remember { mutableStateOf<RoomInvite?>(null) }
    var notifyOpen by remember { mutableStateOf(false) }
    var mappingOpen by remember { mutableStateOf(false) }
    var facing by remember { mutableStateOf<Pair<String, String>?>(null) }
    val projects by model.projects.view.collectAsState()
    val canNotify = canNotifyGroup(model, group)
    // 上传在应用级作用域里跑 (#125): 离开页面继续, 回来接着看进度; 失败留着裁好的图, 点 "重试" 不用重新选图
    val avatarKey = AvatarUploads.groupKey(group)
    val job = AvatarUploads.jobs[avatarKey]
    val saveGroup: suspend (String) -> String? = { id -> dir.saveAvatar(group, id) }
    val upload = { bytes: ByteArray -> AvatarUploads.start(context, avatarKey, bytes, saveGroup) }
    val onAvatar: (suspend (com.hengxin.hxui.KitPicked) -> Unit)? = if (manage) ({ img -> AvatarUploads.await(context, avatarKey, img.bytes, saveGroup) }) else null
    LaunchedEffect(job?.done, meta?.avatar) { if (job?.done != null && job.done == meta?.avatar) AvatarUploads.clear(avatarKey) }
    val doInvite = { scope.launch { api.invite(group).onSuccess { invite = it }.onFailure { dir.error = it.message } }; Unit }
    GiPage(if (dm) "聊天信息" else "群信息", busy.orEmpty(), onBack) {
        GroupHead(model, group, meta, job, onAvatar, Modifier.padding(top = 14.dp).enter(0))
        job?.error?.let { e ->
            ErrorNote("$AVATAR_FAIL$e", Modifier.padding(top = 8.dp), kind = job.kind ?: ErrKind.guess(e), onRetry = { upload(job.bytes) }, onDismiss = { AvatarUploads.clear(avatarKey) })
        }
        dir.error?.let { e -> ErrorNote(e, Modifier.padding(top = 8.dp), onDismiss = { dir.error = null }) }
        if (!memo) MemberStrip(group, meta, manage && !dm, !dm, { push(GsPage.Members()) }, doInvite, { push(GsPage.Connect) }, Modifier.enter(1))
        // 群相册是群文件旁的次级入口 (#691, 同 Web 群信息 "群文件" 下一行): 不占快捷格, 紧贴快捷格一行, 不另起卡片
        ChatRecords(group, Modifier.padding(top = 18.dp).enter(3), { push(GsPage.Search) }, { push(GsPage.Files) }, { push(GsPage.Picks) }) { push(GsPage.Album) }
        Column(Modifier.enter(4)) {
            // 群里的 Agent (#474 #591, 同 Web 群资料): 群主看得到的定时巡群与外接令牌的合成一段; 接入在输入卡 + 与群成员的 + (#534 #565)
            if (!memo && !dm) {
                // 成员拿不到定时巡群资料 (群主私有), 按服务端给的只读名单列, 只看 (#601, 同 Web)
                val polls = meta?.agents.orEmpty()
                val open: ((String) -> Unit)? = if (owner) ({ push(GsPage.Agent(it)) }) else null
                // 每种 Agent 都能改名换头像 (#745 #747, 同 Web): 群主长按行, 打开发送者资料 (senders alias / avatar), 各端同步
                val onFace: ((String, String) -> Unit)? = if (owner) ({ sid, n -> facing = sid to n }) else null
                // 行尾状态与额度同成员栏 (#877 盲审): 在听与在干活的按 presence
                val now = com.hengxin.aioa.ui.agents.rememberNow()
                val heard = model.groups.presence.listeners(group, now).flatMap { listOf(it.id, it.name) }.toSet()
                com.hengxin.aioa.ui.ctx.GroupAgentsSection(group, meta?.ctx == false, meta?.updated, polls.size, onFace, heard, model.groups.presence.busy(group, now)) { shared ->
                    PollAgentRows(model, group, polls, open, onFace)
                    MemberPollRows(model, group, shared, onFace)
                }
                facing?.let { (sid, n) -> com.hengxin.aioa.ui.chat.SenderEditSheet(sid, n, dir) { facing = null } }
                // 工作区 (#612 P6): 映射的工作区在线否与连着的 Agent; 没有映射不画, 建映射在下面群管理
                WorkspaceSection(model, group, if (manage) ({ mappingOpen = true }) else null)
            }
            GiSection("资料") {
                GiEdit(if (dm) "备注名" else "群名称", meta?.title ?: group, manage, g.editName) { dir.rename(group, it) }
                if (!dm && !memo) GiNotice(g, group, meta?.notice.orEmpty(), manage)
                // 议题 (#833) 与群关联的 Git 项目 (切点 ui.group.repo, 群里议题共用, 群主与管理员就地改)
                if (!dm && !memo) {
                    GiValue("议题", g.topics.openCount(group).let { if (it > 0) "进行中 $it" else "" }, true) { push(GsPage.Topics) }
                    // 没填时灰显映射的 hxoa 工作区继承来的仓库, 次行写来源 (#845, 同 Web 群资料)
                    val inherit = meta?.repoInherit
                    com.hengxin.hxui.Point(com.hengxin.aioa.ui.chat.Topics.POINT_REPO) { GiEdit("Git 项目", meta?.repo.orEmpty(), manage, allowEmpty = true, placeholder = inherit?.url ?: "仓库链接, 清空即解除", validate = { r -> if (r.isBlank() || Regex("""^https?://\S+$""").matches(r.trim())) null else "要粘贴 http(s) 链接" }, ghost = inherit?.let { com.hengxin.aioa.proto.Repo.label(it.url) }.orEmpty(), sub = if (inherit != null) com.hengxin.aioa.proto.Repo.hint(meta?.repo, inherit) else "", shown = com.hengxin.aioa.proto.Repo::label) { dir.setRepo(group, it) } }
                }
                if (!memo && !dm) model.projects.view.collectAsState().value.placeLabel(group)?.let { GiValue("所属项目", it, true, null) }
            }
            // 同微信 "消息免打扰" "置顶聊天": 就地改 (#506)
            GiSection("消息") {
                GiToggle("置顶聊天", meta?.pinned == true, false) { dir.setPinned(group, it) }
                // 三态 + 跟随上一级 (#259); 项目里没加入的群不显示 (服务端 403)
                if (canNotify) GiValue("提醒", com.hengxin.aioa.proto.notifyLabel(model.notify.rules.mode(group)) + if (meta?.notify == null) " (${com.hengxin.aioa.proto.NOTIFY_INHERIT_LABEL})" else "", true) { notifyOpen = true }
            }
            // 同飞书 "群管理": 只给群主与管理员, 改了对所有成员生效
            if (manage) GiSection(if (dm) "聊天管理" else "群管理") {
                if (owner && !dm) GiValue("群类型", digestLabel(meta?.digest) ?: "普通", false) { dialog = GsDialog.Digest }
                val canView = owner && meta?.isMail != true && !memo && !dm
                GiValue("展示方式", viewLabel(meta), owner && !dm, if (canView) { { dialog = GsDialog.View } } else null)
                if (owner && meta?.isFeed == true) GiValue("信息流标签", "${meta.tags.size} 个" + if (meta.feedTags.isEmpty()) " (默认)" else "", true) { dialog = GsDialog.Tags }
                // 实时状态提示: 群主 / 管理员可关, 关了服务端不再推这类帧
                if (!memo && (meta?.canTune ?: true)) {
                    GiToggle("显示 \"正在输入\"", meta?.hideTyping != true, true) { dir.setHideTyping(group, !it) }
                    if (!dm) GiToggle("显示${Constants.CLOUD_AGENT} 正在监听", meta?.hideListening != true, true) { dir.setHideListening(group, !it) }
                }
                // 外接令牌 (#266): 只有群主能关, 关了所有外接令牌都读不到也发不进本群
                if (owner && !memo) GiToggle(com.hengxin.aioa.proto.AgentKinds.CTX_TOGGLE, meta?.ctx != false, true, com.hengxin.aioa.proto.AgentKinds.CTX_TOGGLE_SUB) { dir.setCtx(group, it) }
                // 范围 Agent 读本群 (#723): 只有群主能关, 关了别的群里干活的范围 Agent 读不到本群
                if (owner && !memo && !dm) GiToggle(com.hengxin.aioa.proto.AgentKinds.SCOPE_READ_TOGGLE, meta?.scopeRead != false, true, com.hengxin.aioa.proto.AgentKinds.SCOPE_READ_TOGGLE_SUB) { dir.setScopeRead(group, it) }
                if (!memo && !dm) MappingEntry(Workspace.scopeKey(MappingLevel.ROOM, group), { mappingOpen = true }) { placeName(projects, group, it) }
            }
            val leave = meta?.shared == true && meta.role != ROLE_OWNER
            if (owner || leave) GiSection("") {
                if (owner) GiDanger("清空聊天记录", false) { dialog = GsDialog.Clear }
                if (owner && !memo) GiDanger("解散群聊", true) { dialog = GsDialog.Delete }
                if (leave) GiDanger(if (dm) "删除单聊" else "退出群聊", owner) { dialog = GsDialog.Leave }
            }
        }
    }
    invite?.let { InviteDialog(it, meta?.title ?: group) { invite = null } }
    if (notifyOpen) GroupNotifySheet(model, group) { notifyOpen = false }
    if (mappingOpen) MappingSheet(Workspace.scopeKey(MappingLevel.ROOM, group), MappingLevel.ROOM, { placeName(projects, group, it) }) { mappingOpen = false }
    GsDialogs(g, group, meta, dialog, { dialog = null }, onClear = {
        busy = "正在清空..."
        g.clearHistory(group) { err -> busy = null; err?.let { dir.error = "清空失败: $it" } }
    }) {
        val me = Me.uid ?: return@GsDialogs
        scope.launch { api.remove(group, me).onSuccess { dir.refreshChats(); onBack() }.onFailure { dir.error = it.message } }
    }
}
