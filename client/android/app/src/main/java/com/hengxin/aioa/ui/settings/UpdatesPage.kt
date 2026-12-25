package com.hengxin.aioa.ui.settings

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.net.ErrKind
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.proto.RELEASE_NOTES_PATH
import com.hengxin.aioa.proto.parseReleaseNotes
import com.hengxin.aioa.ui.updates.UPDATES_TITLE
import com.hengxin.aioa.ui.updates.UpdatesBody
import com.hengxin.aioa.ui.updates.UpdatesState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import java.io.File

// 更新动态 (#1150): 取服务端随 Web 静态资源发布的 /release-notes.json (与 Web 更新页同一份, 静态资源不进 Worker), 存一份在本机, 没网时先显示上次的
private const val CACHE_FILE = "release_notes_all.json"

private fun cache(context: Context) = File(context.filesDir, CACHE_FILE)

/** 拉一次: 成功返回正文并写缓存, 失败返回给人看的原因。只在后台线程调。 */
private fun fetch(context: Context): Result<String> = runCatching {
    val server = ConfigStore.load(context)?.server ?: error("还没有配置服务端")
    val url = server.toHttpUrl().newBuilder().addPathSegment(RELEASE_NOTES_PATH).build()
    Net.client(context).newCall(Request.Builder().url(url).header("Cache-Control", "no-cache").build()).execute().use { res ->
        if (!res.isSuccessful) error("服务端返回 HTTP ${res.code}")
        res.body?.string().orEmpty().also { cache(context).writeText(it) }
    }
}

// 亮点图 (#1498): 点 看图 时才直连 GitHub 图床取 (不经服务端), 本次打开内记在内存里
private val imgs = HashMap<String, ImageBitmap>()

private suspend fun loadImage(context: Context, url: String): ImageBitmap? = imgs[url] ?: withContext(Dispatchers.IO) {
    runCatching {
        Net.client(context).newCall(Request.Builder().url(url).build()).execute().use { res ->
            if (!res.isSuccessful) null else res.body?.bytes()?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
        }
    }.getOrNull()?.also { imgs[url] = it }
}

/** 我 → 更新 → 更新动态: 先画缓存, 再拉新的; 拉不到且没有缓存时出错并可重试。 */
@Composable
fun UpdatesPage(build: String, onBack: () -> Unit) {
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    var state by remember { mutableStateOf<UpdatesState>(UpdatesState.Loading) }
    var round by remember { mutableIntStateOf(0) }
    LaunchedEffect(round) {
        withContext(Dispatchers.IO) { cache(context).takeIf { it.exists() }?.readText() }?.let { state = UpdatesState.Ready(parseReleaseNotes(it)) }
        val got = withContext(Dispatchers.IO) { fetch(context) }
        got.onSuccess { state = UpdatesState.Ready(parseReleaseNotes(it)) }
            .onFailure { if (state !is UpdatesState.Ready) state = UpdatesState.Failed((it as? IllegalStateException)?.message ?: ErrKind.describe(it)) }
    }
    SettingsPageFrame(UPDATES_TITLE, onBack) {
        UpdatesBody(state, build, onOpen = uri::openUri, onRetry = { state = UpdatesState.Loading; round++ }, loadImage = { loadImage(context, it) })
    }
}
