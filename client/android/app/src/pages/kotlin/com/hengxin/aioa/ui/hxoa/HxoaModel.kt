package com.hengxin.aioa.ui.hxoa

// hxoa 管理 (内置插件 hengxin666.hxoa, #104) 的数据形状 (#630 从 HxoaApi.kt 挪到 pages, 让本机工作区浮层的画法 HxoaSheetView 与 :ui 截图共编); 解码与接口仍在 App 的 HxoaApi.kt

data class HxoaConn(val id: String, val name: String, val base: String, val server: String?, val publicUrl: String?, val error: String?, val legacy: Boolean) {
    val online get() = server != null
}
// home: 在 home 库里配对的令牌; auto: 配对时自动建的; behind: 工作分支落后主线几个提交
data class HxoaToken(val id: String, val label: String, val online: Boolean, val lastSeen: String?, val ops: Long, val branch: String?, val ahead: String?, val dirty: Int, val home: String? = null, val auto: Boolean = false, val lastIp: String? = null, val behind: String? = null)
// home: 关联的 home 库 (另一个工作区的 id)
data class HxoaWs(val id: String, val name: String, val path: String, val workers: Boolean, val exec: Boolean, val git: Boolean, val branch: String?, val online: Int, val tokens: List<HxoaToken>, val home: String? = null, val homeLib: Boolean = false)
// tunnelError: 隧道自己报的错, 复制连接提示前据此直接判公网不通 (#626)
data class HxoaState(val server: String, val publicUrl: String, val tunnel: String?, val workspaces: List<HxoaWs>, val tunnelError: String? = null)
data class HxoaDir(val path: String, val parent: String, val dirs: List<String>, val git: Boolean)
