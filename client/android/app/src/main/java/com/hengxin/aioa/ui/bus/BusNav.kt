package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.saveable.Saver
import com.hengxin.aioa.ui.BOARD_DAILY

// 推入的页最多记这么多层, 再多说明在来回绕圈, 丢掉最早的
private const val MAX_STACK = 8
private const val SEP = "\u0001"

/** 总线根之上推入的页 (layouts-v2.md §3.4): 三个站, 以及从站或提醒里再推入的页。arg 是页内的起点 (我的子页, 看板 id, GitHub 路径)。 */
data class BusPage(val kind: Kind, val arg: String = "") {
    enum class Kind {
        // 台上的三个站键
        PEOPLE, RESOURCES, ME,
        // 参与者里的 Agent 任务, 资源里的看板与 GitHub, 托盘全屏逐条, 系统会话, 云 Agent 整页 (总线行 / 参与者 / 资源空间进), 项目设置 (arg 是项目 id), 工作区设置 (arg 是工作区 id)
        AGENTS, BOARD, GITHUB, TRAY, SYSTEM, CLOUD, PROJECT, WORKSPACE,
        // GitHub Actions 额度 (#766): 底部切换岛弹层顶部与资源站都推它
        GH_QUOTA,
    }

    companion object {
        val People = BusPage(Kind.PEOPLE)
        val Resources = BusPage(Kind.RESOURCES)
        val Me = BusPage(Kind.ME)
        val Cloud = BusPage(Kind.CLOUD)
    }
}

/**
 * 手机导航 (layouts-v2.md §2.5 返回表): 只有一个根 (总线), 其上是推入的页。
 * - push: 推入一页; 已在栈里的页截到它 (跳回去, 不绕圈), 栈顶就是它时不动。
 * - pop: 退一层; 栈空 (总线根) 时交给总线自己的返回 (镜头, 托盘), 再交给系统退出。
 * - root: 回到总线根 (切档案, 邀请链接)。
 * 会话 (群) 不在栈里: 它是盖在最上面的一层, 关掉就露出下面那页, 所以从站里进会话返回回站 (跨区进来回来源)。
 */
data class BusNav(val stack: List<BusPage> = emptyList()) {
    val atRoot: Boolean get() = stack.isEmpty()
    val top: BusPage? get() = stack.lastOrNull()

    fun push(page: BusPage): BusNav = when (page) {
        top -> this
        in stack -> BusNav(stack.subList(0, stack.indexOf(page) + 1))
        else -> BusNav((stack + page).takeLast(MAX_STACK))
    }

    fun pop(): BusNav = BusNav(stack.dropLast(1))

    fun root(): BusNav = BusNav()

    companion object {
        val saver: Saver<BusNav, List<String>> = Saver(
            save = { n -> n.stack.map { it.kind.name + SEP + it.arg } },
            restore = { l -> BusNav(l.map { s -> BusPage(BusPage.Kind.valueOf(s.substringBefore(SEP)), s.substringAfter(SEP, "")) }) },
        )
    }
}

/**
 * 外壳的 "去总览看板" (提醒直达, 旧入口) 落到哪一页: 日常总览就是总线根 (null);
 * 云 Agent 网关空间推入云 Agent 整页 (它自己管列表 / 对话与返回); 其余推入看板页。
 */
fun boardPage(board: String, cloud: Boolean): BusPage? = when {
    board == BOARD_DAILY -> null
    cloud -> BusPage.Cloud
    else -> BusPage(BusPage.Kind.BOARD, board)
}
