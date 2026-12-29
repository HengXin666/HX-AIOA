package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.ui.settings.AvatarStore
import com.hengxin.aioa.ui.settings.ROLE_OWNER
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 旧版本机存的看板娘序号 (偏好 cloud-agent 的 avatar.<账号 id>, #187) 的收尾 (#2123 数据方案 #30295 第 4 步):
 * 主人设备打开某个网关的账号列表时, 把这个网关列出的账号的序号经 PATH_AVATAR_LOCAL 报一次 (服务端只在账号还没行时收, 先报的设备算数), 报上的删本机键;
 * 成员设备的本机选择只是自己的偏好, 直接删, 不上报。之后本机不再存。
 */
internal object CaLocalFaces {
    private const val PREFS = "cloud-agent"
    private const val KEY = "avatar."

    suspend fun migrate(context: Context, gateway: String, accounts: List<String>) = withContext(Dispatchers.IO) {
        if (gateway.isEmpty()) return@withContext
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val local = prefs.all.mapNotNull { (k, v) -> if (k.startsWith(KEY) && v is Int) k.removePrefix(KEY) to v else null }.toMap()
        if (local.isEmpty()) return@withContext
        if (Auth.load(context)?.role != ROLE_OWNER) {
            prefs.edit().apply { local.keys.forEach { remove(KEY + it) } }.apply()
            return@withContext
        }
        val here = accounts.filter { it in local }
        val done = here.filter { a -> AvatarModel.localPosts(local, gateway, listOf(a)).all { AvatarStore.postLocal(context, it) == null } }
        if (done.isNotEmpty()) prefs.edit().apply { done.forEach { remove(KEY + it) } }.apply()
    }
}
