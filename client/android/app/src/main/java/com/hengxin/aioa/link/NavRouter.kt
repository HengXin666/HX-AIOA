package com.hengxin.aioa.link

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.getAndUpdate

/**
 * 通用跳转 (提醒直达): 通知, 聊天气泡, 深链都把 [NavTarget] 交给 [open], 界面外壳 (ui/NavDispatch) 接走后切页;
 * 插件目标的 path 交给插件界面注册的处理器, 处理器还没就绪就先挂着, 注册时消费。只在界面线程调用。
 */
object NavRouter {
    private val _pending = MutableStateFlow<NavTarget?>(null)
    val pending: StateFlow<NavTarget?> = _pending
    private val handlers = HashMap<String, (List<String>) -> Unit>()
    private val paths = HashMap<String, List<String>>()

    /** JSON (data.open) 或 Web 地址 (data.url) -> 目标。 */
    fun parse(s: String?): NavTarget? = NavCodec.parse(s) ?: NavCodec.parseHref(s)

    fun open(t: NavTarget?) {
        if (t != null) _pending.value = t
    }

    fun take(): NavTarget? = _pending.getAndUpdate { null }.also { if (it != null) com.hengxin.aioa.data.StartTrace.mark("跳转接走 $it") }

    /** 插件界面注册 path 处理器; 有挂着的 path 立即交给它。返回注销函数 (只注销自己)。 */
    fun register(plugin: String, handler: (List<String>) -> Unit): () -> Unit {
        handlers[plugin] = handler
        paths.remove(plugin)?.let(handler)
        return { if (handlers[plugin] === handler) handlers.remove(plugin) }
    }

    /** 外壳切到插件页后调用: 有处理器就交给它, 没有就挂着等注册。 */
    fun deliver(plugin: String, path: List<String>) {
        if (path.isEmpty()) return
        handlers[plugin]?.invoke(path) ?: run { paths[plugin] = path }
    }

    /** 插件页打不开时丢掉挂着的 path, 免得下次进页面误跳。 */
    fun drop(plugin: String) {
        paths.remove(plugin)
    }
}

/** 插件界面注册跳转处理器的简写。 */
fun registerNavHandler(plugin: String, handler: (List<String>) -> Unit): () -> Unit = NavRouter.register(plugin, handler)
