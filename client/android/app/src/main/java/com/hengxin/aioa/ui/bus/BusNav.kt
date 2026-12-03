package com.hengxin.aioa.ui.bus

import androidx.compose.runtime.saveable.Saver

// 推入的页最多记这么多层, 再多说明在来回绕圈, 丢掉最早的
private const val MAX_STACK = 8
private const val SEP = "\u0001"

/** 总线根之上推入的页 (layouts-v2.md §3.4): 三个站, 以及从站或提醒里再推入的页。arg 是页内的起点 (我的子页, 看板 id, GitHub 路径)。 */
data class BusPage(val kind: Kind, val arg: String = "") {
    enum class Kind {
        // 台上的三个站键
        PEOPLE, RESOURCES, ME,
        // 参与者里的 Agent 任务, 资源里的看板与 GitHub, 托盘全屏逐条, 系统会话
        AGENTS, BOARD, GITHUB, TRAY, SYSTEM,
    }

    companion object {
        val People = BusPage(Kind.PEOPLE)
        val Resources = BusPage(Kind.RESOURCES)
        val Me = BusPage(Kind.ME)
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
