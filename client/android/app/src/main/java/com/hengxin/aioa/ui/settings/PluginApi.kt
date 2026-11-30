package com.hengxin.aioa.ui.settings

import android.content.Context
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** 插件的适用范围 (#200): 所有插件都按账号独享, 与协议 tenancyLabel 同一句。 */
const val TENANCY_LABEL = "每个账号独享 · 自己启用, 自己配置, 数据归自己"

/** 已安装的实例: 群, 工作台, 当前版本, 自动更新开关 (缺省开)。 */
data class PluginInstall(val channel: String, val space: String?, val version: String, val installed: Long, val auto: Boolean, val base: Boolean = false)

/** 依赖的插件; optional 为真时没装也能用。 */

/** 派生分面 (#203): 服务端从清单推出来; platforms 是端名 ("*" 为全部端, 无界面)。 */
data class PluginFacets(val platforms: List<String>, val agent: Boolean, val server: Boolean, val external: List<String>)

/** 一张截图: 服务端代理地址 (带版本与 sha256), 说明, 属于哪个端。 */
data class GalleryShot(val url: String, val caption: String?, val client: String?)

/** 管理员放行的版本; risky 为需要单独确认的高危权限。 */
data class PluginAllowed(val version: String, val risky: List<String>)

/** 市场里的一项, 对应协议 PluginEntry + 本机安装状态 + 放行状态。 */
data class PluginEntry(
    val id: String,
    val name: String,
    val summary: String,
    val version: String,
    val icon: String,
    val tags: List<String>,
    val author: String,
    val installed: PluginInstall?,
    val allowed: PluginAllowed?,
    // 本账号启用了; 无 Agent 的插件没有安装记录, 靠这个算 "已安装"
    val enabled: Boolean = false,
    // 开发模式装的本地插件 (不在市场里, 只有自己看得到)
    val dev: Boolean = false,
    // 别人的开发插件: 只有主人看得到, 只能撤
    val foreign: Boolean = false,
    // 第三方市场源的名字; 官方源为 null
    val sourceName: String? = null,
    // 清单写了 tenancy (#198); #200 起只能是按账号独享, 详情页显示 "适用范围"
    val tenancy: Boolean = false,
    // 市场展示 (#203): 图标图片的代理地址 (拉不到用 icon), 受控分类, 分面
    val iconUrl: String? = null,
    val category: List<String> = emptyList(),
    val facets: PluginFacets? = null,
) {
    val mine get() = installed != null || enabled

    /** 管理员放行了比已装更新的版本 (市场出新版不算, 要等放行)。 */
    val outdated get() = installed != null && allowed != null && installed.version != allowed.version

    /** 市场版本比放行的新, 管理员可以放行新版。 */
    val pending get() = allowed == null || allowed.version != version
}

/** 详情: 介绍原文 (Markdown 或 HTML), 建议的定时, 任务提示词 (不含密钥); 没有 Agent 的插件 (如 GitHub 接入) 不安装, 只启用。
 * owner: 我是主人 (只有主人能装 Agent); deploy: 旧服务端才会给 (#200 起插件都按账号独享, 不再下发); risky: 清单里的高危权限;
 * singles: 它提供的单选扩展点与服务, 账号可以改选; choices: 本账号在这些点上选了谁。 */
data class PluginDetail(
    val entry: PluginEntry, val readme: String, val html: Boolean, val schedule: String?, val task: String?, val admin: Boolean,
    val agentless: Boolean = false, val enabled: Boolean = false,
    val owner: Boolean = true, val deploy: Boolean = false, val risky: List<String> = emptyList(),
    val singles: List<String> = emptyList(), val choices: Map<String, String> = emptyMap(),
    // 第三方插件的内容摘要; gone: 市场里已没有, 显示的是放行时的快照
    val digest: String? = null, val gone: Boolean = false,
    // 始终信任 (#202, 只有主人): trustable 可以开; trust 开着; trustLog 最近的自动放行记录 (已排好的一句话)
    val trustable: Boolean = false, val trust: Boolean = false, val trustMajor: Boolean = false, val trustLog: List<String> = emptyList(),
    // 由私有源整源信任带上的 (#203, 源 id): 单个关不掉, 要去市场源页关
    val trustVia: String? = null,
    // 截图 (#203), 请求方这个端的排前面
    val gallery: List<GalleryShot> = emptyList(),
)

/** 市场列表页: 条目 + 我是不是管理员 / 主人 + 拉市场的报错。 */
data class PluginMarket(val items: List<PluginEntry>, val warn: String?, val admin: Boolean, val owner: Boolean)

/** 安装结果, 只给这一次: 本地 Agent 接入语 (含密钥), 云端 Agent 委托语 (不含密钥), 密钥本身。 */
data class PluginInstalled(val prompt: String, val key: String)

/** 插件市场接口: 市场内容由服务端去仓库拉, App 只和自己的服务端说话。 */
class PluginApi(private val context: Context) {

    suspend fun list(): Result<PluginMarket> = io {
        val r = Api.call(context, GET, listOf(PATH))
        val b = r.body ?: error(r.error ?: FAILED)
        val arr = b.optJSONArray("plugins")
        val list = (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optJSONObject(it)?.let(::entry) }
        PluginMarket(list, b.optString("error").ifEmpty { null }, b.optBoolean(KEY_ADMIN), b.optBoolean(KEY_OWNER, true))
    }

    suspend fun detail(id: String): Result<PluginDetail> = io {
        val r = Api.call(context, GET, listOf(PATH, id))
        val b = r.body ?: error(r.error ?: FAILED)
        val m = b.getJSONObject("manifest")
        m.put(KEY_INSTALLED, b.optJSONObject(KEY_INSTALLED) ?: JSONObject.NULL).put(KEY_ALLOWED, b.optJSONObject(KEY_ALLOWED) ?: JSONObject.NULL)
        // 开发插件的标记在白名单项里, 清单本身没有
        m.put(KEY_DEV, b.optJSONObject(KEY_ALLOWED)?.optBoolean(KEY_DEV) == true).put(KEY_FOREIGN, b.optBoolean(KEY_FOREIGN))
        b.optString("source").ifEmpty { null }?.let { m.put(KEY_SOURCE_NAME, it) }
        // 展示字段在详情外层, 并进清单一起解析
        b.optString(KEY_ICON_URL).ifEmpty { null }?.let { m.put(KEY_ICON_URL, it) }
        b.optJSONObject(KEY_FACETS)?.let { m.put(KEY_FACETS, it) }
        val shots = b.optJSONArray("gallery")
        val agent = m.optJSONObject("agent")
        com.hengxin.aioa.ui.agents.PluginSkills.remember(context, id, agent)
        // 启用状态与单选改选在白名单视图里
        val view = Api.call(context, GET, listOf(PATH_ALLOW)).body
        val on = view?.optJSONArray(KEY_ENABLED)?.let { a -> (0 until a.length()).any { a.optString(it) == id } } == true
        val trust = b.optJSONObject("trust")
        val logs = b.optJSONArray("trustLog")
        val choices = view?.optJSONObject("choices")?.let { c -> c.keys().asSequence().associateWith { c.optString(it) } }.orEmpty()
        PluginDetail(
            entry(m), b.optString("readme"), b.optString("readmeType") == "html", agent?.optString("schedule")?.ifEmpty { null }, b.optString("task").ifEmpty { null }, b.optBoolean(KEY_ADMIN), agent == null, on,
            owner = b.optBoolean(KEY_OWNER, true), deploy = b.optBoolean("deploy"), risky = strings(m.optJSONArray("permissions")).filter(::isRisky),
            singles = singles(m), choices = choices,
            digest = b.optString("digest").ifEmpty { null }, gone = b.optBoolean("gone"),
            trustable = b.optBoolean("trustable"), trust = trust != null, trustMajor = trust?.optBoolean("major") == true,
            trustLog = (0 until (logs?.length() ?: 0)).mapNotNull { logs?.optJSONObject(it) }.map(::trustLine),
            trustVia = trust?.optString("via")?.ifEmpty { null },
            gallery = (0 until (shots?.length() ?: 0)).mapNotNull { shots?.optJSONObject(it) }.map { GalleryShot(it.optString("url"), it.optString("caption").ifEmpty { null }, it.optString("client").ifEmpty { null }) }.filter { it.url.isNotEmpty() },
        )
    }

    /** 本账号在单选扩展点或服务上改选; plugin 为 null 回到管理员默认。 */
    suspend fun choose(point: String, plugin: String?): Result<Unit> = io {
        val r = Api.call(context, PUT, listOf(PATH_CHOICE, point), JSONObject().put("plugin", plugin ?: JSONObject.NULL))
        if (r.body == null) error(r.error ?: FAILED)
    }

    /** 开发模式: 开关与本账号的开发插件数。 */
    suspend fun devMode(): Result<Pair<Boolean, Int>> = io {
        val r = Api.call(context, GET, listOf(PATH_DEV))
        val b = r.body ?: error(r.error ?: FAILED)
        b.optBoolean("on") to (b.optJSONArray("plugins")?.length() ?: 0)
    }

    suspend fun setDevMode(on: Boolean): Result<Unit> = io {
        val r = Api.call(context, PUT, listOf(PATH_DEV), JSONObject().put("on", on))
        if (r.body == null) error(r.error ?: FAILED)
    }

    /** 撤掉一个开发插件。 */
    suspend fun devRemove(id: String): Result<Unit> = io {
        val r = Api.call(context, DELETE, listOf(PATH_DEV, id))
        if (r.body == null) error(r.error ?: FAILED)
    }

    /** 本账号启用 / 停用; 停用时数据保留, 再启用即恢复。 */
    suspend fun setEnabled(id: String, on: Boolean): Result<Unit> = io {
        val r = Api.call(context, if (on) PUT else DELETE, listOf(PATH, id, KEY_ENABLED), if (on) JSONObject() else null)
        if (r.body == null) error(r.error ?: FAILED)
    }

    /** 管理员放行市场当前版本 (已放行的就是换成新版); 有冲突时服务端返回原因。 */
    suspend fun allow(id: String, digest: String? = null): Result<Unit> = io {
        // 第三方插件带上详情给的摘要, 服务端核对放行的就是看过的那份
        val r = Api.call(context, PUT, listOf(PATH_ALLOW, id), JSONObject().apply { digest?.let { put("digest", it) } })
        if (r.body == null) error(r.error ?: FAILED)
    }

    /** 撤销放行: 所有账号一起停用, 已装的一并卸掉, 数据保留。 */
    suspend fun revoke(id: String): Result<Unit> = io {
        val r = Api.call(context, DELETE, listOf(PATH_ALLOW, id))
        if (r.body == null) error(r.error ?: FAILED)
    }

    /** 始终信任 (#202, 只有主人): 打开时服务端立即检查一次, 返回检查结果的一句话 (没有就 null)。 */
    suspend fun setTrust(id: String, on: Boolean, major: Boolean): Result<String?> = io {
        val r = if (on) Api.call(context, PUT, listOf(PATH_TRUST, id), JSONObject().put("major", major)) else Api.call(context, DELETE, listOf(PATH_TRUST, id))
        val b = r.body ?: error(r.error ?: FAILED)
        b.optJSONObject("result")?.let(::trustLine)
    }

    /** 整源信任 (#203, 只有主人, 只给私有源): 打开时服务端立即检查该源的插件, 返回这次自动放行了几个。 */
    suspend fun setSourceTrust(source: String, on: Boolean, major: Boolean): Result<Int> = io {
        val r = if (on) Api.call(context, PUT, listOf(PATH_TRUST_SOURCE, source), JSONObject().put("major", major)) else Api.call(context, DELETE, listOf(PATH_TRUST_SOURCE, source))
        val b = r.body ?: error(r.error ?: FAILED)
        val results = b.optJSONArray("results")
        (0 until (results?.length() ?: 0)).count { results?.optJSONObject(it)?.optString("result") == "allowed" }
    }

    suspend fun install(id: String): Result<PluginInstalled> = io {
        val r = Api.call(context, POST, listOf(PATH, id, "install"), JSONObject())
        val b = r.body ?: error(r.error ?: FAILED)
        PluginInstalled(b.optString("prompt"), b.optString("key"))
    }

    /** 手动更新到市场最新版; 版本相同也重新拉一遍模板。群, 密钥, 待办不变。 */
    suspend fun update(id: String): Result<Unit> = io {
        val r = Api.call(context, POST, listOf(PATH, id, "update"), JSONObject())
        if (r.body == null) error(r.error ?: FAILED)
    }

    suspend fun setAuto(id: String, on: Boolean): Result<Unit> = io {
        val r = Api.call(context, PATCH, listOf(PATH, id), JSONObject().put("auto", on))
        if (r.body == null) error(r.error ?: FAILED)
    }

    suspend fun uninstall(id: String): Result<Unit> = io {
        val r = Api.call(context, DELETE, listOf(PATH, id))
        if (r.body == null) error(r.error ?: FAILED)
    }

    private fun entry(o: JSONObject): PluginEntry {
        val tags = o.optJSONArray("tags")
        return PluginEntry(
            id = o.optString("id"),
            name = o.optString("name"),
            summary = o.optString("summary"),
            version = o.optString("version"),
            icon = o.optString("icon").ifEmpty { DEFAULT_ICON },
            tags = (0 until (tags?.length() ?: 0)).mapNotNull { tags?.optString(it)?.ifEmpty { null } },
            author = o.optString("author"),
            installed = o.optJSONObject(KEY_INSTALLED)?.let(::install),
            enabled = o.optBoolean(KEY_ENABLED),
            dev = o.optBoolean(KEY_DEV),
            foreign = o.optBoolean(KEY_FOREIGN),
            sourceName = o.optString(KEY_SOURCE_NAME).ifEmpty { null },
            tenancy = o.optJSONObject("tenancy") != null,
            iconUrl = o.optString(KEY_ICON_URL).ifEmpty { null },
            category = strings(o.optJSONArray("category")),
            facets = o.optJSONObject(KEY_FACETS)?.let { f ->
                PluginFacets(strings(f.optJSONArray("platforms")), f.optBoolean("agent"), f.optBoolean("server"), strings(f.optJSONArray("external")))
            },
            allowed = o.optJSONObject(KEY_ALLOWED)?.let { a ->
                val risky = a.optJSONArray("risky")
                PluginAllowed(a.optString("version"), (0 until (risky?.length() ?: 0)).mapNotNull { risky?.optString(it) })
            },
        )
    }

    private fun install(o: JSONObject) = PluginInstall(o.optString("channel"), o.optString("space").ifEmpty { null }, o.optString("version"), o.optLong("installed"), o.optBoolean("auto", true), o.optBoolean("base"))

    private fun strings(a: JSONArray?) = (0 until (a?.length() ?: 0)).mapNotNull { a?.optString(it)?.ifEmpty { null } }

    // 单选扩展点 (core.*) 与提供的服务: 账号可以在白名单里的提供者之间改选
    private fun singles(m: JSONObject): List<String> {
        val points = m.optJSONObject("contributes")?.keys()?.asSequence()?.filter { it.startsWith(SINGLE_PREFIX) }?.toList().orEmpty()
        val services = m.optJSONObject("provides")?.keys()?.asSequence()?.toList().orEmpty()
        return points + services
    }

    // 与协议 isRisky 一致: 只有 data:own 与 push:send 不算高危
    private fun isRisky(p: String) = p != PERM_DATA_OWN && p != PERM_PUSH

    private suspend fun <T> io(block: () -> T): Result<T> = withContext(Dispatchers.IO) { runCatching(block) }

    companion object {
        const val DEFAULT_ICON = "puzzle"
        private const val PATH = "api/v1/plugins"
        private const val KEY_INSTALLED = "installed"
        private const val KEY_ALLOWED = "allowed"
        private const val KEY_ENABLED = "enabled"
        private const val PATH_ALLOW = "api/v1/plugin-allow"
        private const val PATH_CHOICE = "api/v1/plugin-choice"
        private const val PATH_DEV = "api/v1/plugin-dev"
        private const val PATH_TRUST = "api/v1/plugin-trust"
        private const val PATH_TRUST_SOURCE = "api/v1/plugin-trust-source"
        private const val KEY_ICON_URL = "iconUrl"
        private const val KEY_FACETS = "facets"
        private const val KEY_ADMIN = "admin"
        private const val KEY_OWNER = "owner"
        private const val KEY_DEV = "dev"
        private const val KEY_FOREIGN = "foreign"
        private const val KEY_SOURCE_NAME = "sourceName"
        private const val SINGLE_PREFIX = "core."
        private const val PERM_DATA_OWN = "data:own"
        private const val PERM_PUSH = "push:send"
        private const val PUT = "PUT"
        private const val GET = "GET"
        private const val POST = "POST"
        private const val DELETE = "DELETE"
        private const val PATCH = "PATCH"
        private const val FAILED = "操作失败"
    }
}
