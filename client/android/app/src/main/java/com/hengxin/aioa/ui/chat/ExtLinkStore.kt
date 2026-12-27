package com.hengxin.aioa.ui.chat

import android.content.Context
import androidx.compose.runtime.mutableStateMapOf
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.kit.ExtLinkInfo
import com.hengxin.aioa.kit.ExtLinkSource
import com.hengxin.aioa.kit.ExtLinkTitle
import com.hengxin.aioa.kit.ExtLinks
import com.hengxin.aioa.net.ApiCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 外部链接胶囊的本机数据 (#1852, 同 Web core/ext-links.ts): 只读本机已有的, 没命中不补, 永远不为它发请求 (不抓 og:title / favicon, 不加轮询)
// 标题: 打开过的 GitHub 仓库页缓存 filesDir/api-cache/gh-repo-<owner>_<repo>.json 里的 PR / issue / 运行 (ApiCache.read, 本机文件), 每个仓库读一次记在内存;
// 群名: 本机群目录; 本站域名: 配置的服务端地址
private const val GH_PREFIX = "gh:"
private const val FROM_GH = "打开过的 GitHub 页 (本机)"

class ExtLinkStore(private val context: Context, private val scope: CoroutineScope, private val roomTitle: (String) -> String?) : ExtLinkSource {
    private val titles = mutableStateMapOf<String, ExtLinkTitle>()
    private val readRepos = HashSet<String>()

    override val self: List<String> by lazy {
        val server = ConfigStore.load(context)?.server.orEmpty()
        listOfNotNull(ExtLinks.parseUrl(server)?.hostPort)
    }

    override fun roomName(room: String): String? = roomTitle(room)?.takeIf { it.isNotBlank() && it != room }

    override fun title(info: ExtLinkInfo): ExtLinkTitle? {
        val key = info.key ?: return null
        titles[key]?.let { return it }
        if (key.startsWith(GH_PREFIX)) info.repo?.let(::readRepo)
        return null
    }

    /** 读一次这个仓库的本机缓存 (IO 线程), 读到的 PR / issue / 运行标题记进内存, 胶囊随之重画。 */
    private fun readRepo(repo: String) {
        if (!readRepos.add(repo)) return
        scope.launch(Dispatchers.IO) {
            val body = ApiCache.read(context, "gh-repo-" + repo.replace('/', '_')) ?: return@launch
            val found = HashMap<String, ExtLinkTitle>()
            fun take(arr: String, title: String, state: String?) {
                val a = body.optJSONArray(arr) ?: return
                for (i in 0 until a.length()) {
                    val o: JSONObject = a.optJSONObject(i) ?: continue
                    val key = ExtLinks.of(o.optString("url"))?.key ?: continue
                    val t = o.optString(title).ifBlank { null } ?: continue
                    found[key] = ExtLinkTitle(t, state, FROM_GH)
                }
            }
            take("prs", "title", "open")
            take("issues", "title", "open")
            take("runs", "workflow", null)
            if (found.isNotEmpty()) withContext(Dispatchers.Main) { titles.putAll(found) }
        }
    }
}
