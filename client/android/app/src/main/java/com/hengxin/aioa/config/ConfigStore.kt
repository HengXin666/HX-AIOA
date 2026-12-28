package com.hengxin.aioa.config

import android.content.Context
import com.hengxin.aioa.link.PowerMode
import org.json.JSONObject
import java.io.File

// 不再保存服务端 AUTH_TOKEN: App 只认账号登录, 万能令牌只留给脚本和管理接口
data class AppConfig(
    val server: String,
    val subscription: String = "",
    val proxyLink: Boolean = true,
) {
    val valid: Boolean get() = server.isNotBlank()
    val proxyEnabled: Boolean get() = subscription.isNotBlank()
}

// 小型 JSON 文件: 每次读取都走磁盘, 两个进程不会拿到对方的旧缓存
object JsonFile {
    private const val TMP_SUFFIX = ".tmp"

    fun read(file: File): JSONObject? = runCatching { JSONObject(file.readText()) }.getOrNull()

    fun write(file: File, json: JSONObject) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, file.name + TMP_SUFFIX)
        tmp.writeText(json.toString())
        tmp.renameTo(file)
    }
}

object ConfigStore {
    private const val FILE_NAME = "config.json"
    private const val KEY_SERVER = "server"
    private const val KEY_SUBSCRIPTION = "subscription"
    private const val KEY_PROXY_LINK = "proxyLink"
    private const val POWER_FILE = "power_mode"

    /** 可带凭证连接的配置: 有服务端地址且已登录账号, 否则为 null; 代理判定用 read, 不跟登录态走。 */
    fun load(context: Context): AppConfig? = read(context)?.takeIf { Auth.signedIn(context) }

    /** 已保存的表单内容, 不管是否登录, 供设置页回填。 */
    fun read(context: Context): AppConfig? = JsonFile.read(file(context))?.let {
        AppConfig(
            server = it.optString(KEY_SERVER),
            subscription = it.optString(KEY_SUBSCRIPTION),
            proxyLink = it.optBoolean(KEY_PROXY_LINK, true),
        )
    }?.takeIf { it.valid }

    fun save(context: Context, config: AppConfig) {
        JsonFile.write(
            file(context),
            JSONObject()
                .put(KEY_SERVER, config.server.trim())
                .put(KEY_SUBSCRIPTION, config.subscription.trim())
                .put(KEY_PROXY_LINK, config.proxyLink),
        )
    }

    /** 省电模式 (link.power.policy 的输入) 单独存一个文件: 保存服务端与代理表单时不会把它冲掉, :link 每次唤醒直接读。 */
    fun powerMode(context: Context): PowerMode = PowerMode.of(runCatching { powerFile(context).readText().trim() }.getOrNull())

    fun setPowerMode(context: Context, mode: PowerMode) {
        runCatching { if (mode == PowerMode.DEFAULT) powerFile(context).delete() else powerFile(context).writeText(mode.key) }
    }

    private fun file(context: Context) = File(context.filesDir, FILE_NAME)

    private fun powerFile(context: Context) = File(context.filesDir, POWER_FILE)
}
