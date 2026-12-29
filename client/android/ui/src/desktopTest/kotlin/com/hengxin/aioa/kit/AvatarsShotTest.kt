package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AvatarModel
import com.hengxin.aioa.proto.AvatarRef
import com.hengxin.aioa.ui.settings.AvatarActions
import com.hengxin.aioa.ui.settings.AvatarNewPackView
import com.hengxin.aioa.ui.settings.AvatarPackView
import com.hengxin.aioa.ui.settings.AvatarPickView
import com.hengxin.aioa.ui.settings.AvatarsSections
import com.hengxin.aioa.ui.settings.LocalAvatarPhoto
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import org.json.JSONObject
import java.io.File
import kotlin.test.Test

// 设置 → 头像 (#2123): 安卓同页的四个件与迁移前后对照; 数据同 Web harness (client/web/src/core/avatar-state-mock.ts): 猫猫组用 Web 原型图, 412 dp 宽 2 倍
private const val W = 412
private const val H = 1400
private const val SCALE = 2f
private const val SETTLE_MS = 1200L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/avatars"
private const val SEED = "s-hark-main-51"
private const val ACCOUNT = "hark-01"

private fun root(): File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/fixtures/avatar-ref").isDirectory }

private val CATS = (1..8).map { "cat$it" }
// 样例插件 plugins/hengxin666.avatars 的包 (#2123 P4): 图 id 是 pa~<插件>~<文件>, 图就是插件目录里那 8 张
private val PLUGIN_CATS = (1..8).map { "pa~hengxin666.avatars~cat-$it.webp" }
private val PHOTOS: Map<String, ImageBitmap> by lazy {
    val dir = File(root(), "plugins/hengxin666.avatars/assets")
    val img = { i: Int -> Image.makeFromEncoded(File(dir, "cat-${i + 1}.webp").readBytes()).toComposeImageBitmap() }
    CATS.mapIndexed { i, id -> id to img(i) }.toMap() + PLUGIN_CATS.mapIndexed { i, id -> id to img(i) }.toMap()
}

private val STATE = AvatarModel.state(
    JSONObject(
        """
        {"canEdit":true,
         "packs":[
           {"id":"builtin.anime","name":"二次元","source":"builtin","for":"agent","items":[${(1..61).joinToString(",") { "\"anime/%02d\"".format(it) }}],"hashSpan":61},
           {"id":"builtin.mascot","name":"看板娘","source":"builtin","for":"gateway","items":[${(1..12).joinToString(",") { "\"mascot/%02d\"".format(it) }}],"hashSpan":12},
           {"id":"user.cats","name":"猫猫组","source":"user","for":"any","items":[${CATS.joinToString(",") { "\"$it\"" }}]},
           {"id":"hengxin666.avatars/cats","name":"猫猫","source":"plugin","plugin":"hengxin666.avatars","for":"any","items":[${PLUGIN_CATS.joinToString(",") { "\"$it\"" }}]}],
         "defaults":{"agent":"builtin.anime","gateway":"builtin.mascot","sender":null},
         "holders":[
           {"holder":"acct:gw/$ACCOUNT","kind":"gateway","name":"Hark · 主号","where":"云网关","ref":{"seed":"$SEED","span":61},"shown":{"builtin":"anime/51"},"from":{"via":"own","pack":"builtin.anime","item":"anime/51"}},
           {"holder":"grant:g1","kind":"agent","name":"Hark","where":"需求开发总群","follows":"acct:gw/$ACCOUNT","shown":{"builtin":"anime/51"},"from":{"via":"follow","pack":"builtin.anime","item":"anime/51"}},
           {"holder":"grant:g2","kind":"agent","name":"前端开发-小像","where":"需求开发总群","ref":{"pack":"user.cats","item":"cat3"},"shown":{"img":"cat3"},"from":{"via":"own","pack":"user.cats","item":"cat3"}},
           {"holder":"grant:g3","kind":"agent","name":"Claude Code","where":"需求开发总群","shown":{"builtin":"anime/12"},"from":{"via":"default","pack":"builtin.anime","item":"anime/12"}},
           {"holder":"src:sys.gh","kind":"sender","name":"GitHub","shown":{},"from":{"via":"default"}}],
         "conflicts":[]}
        """.trimIndent(),
    ),
)

private val NO_ACT = object : AvatarActions {
    override fun openPack(id: String) {}
    override fun newPack() {}
    override fun pick(holder: String) {}
    override suspend fun setDefault(kind: String, pack: String?): String? = null
    override fun toast(text: String) {}
}

class AvatarsShotTest {
    private fun shot(name: String, dark: Boolean = true, h: Int = H, page: @Composable () -> Unit) {
        val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true, LocalAvatarPhoto provides { id -> PHOTOS[id] }) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(OUT).mkdirs()
        File(OUT, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 头像页() = shot("01-avatars") { Column(Modifier.verticalScroll(rememberScrollState())) { AvatarsSections(STATE, null, {}, NO_ACT) } }
    @Test fun 头像页浅色() = shot("01-avatars", dark = false) { Column(Modifier.verticalScroll(rememberScrollState())) { AvatarsSections(STATE, null, {}, NO_ACT) } }
    @Test fun 换头像() = shot("02-pick") { AvatarPickView(STATE, "grant:g2", "前端开发-小像", { null }, { null }, {}, initialSel = AvatarRef.Pick("user.cats", "cat6")) }
    @Test fun 包详情() = shot("03-pack") { AvatarPackView(STATE, STATE.pack("user.cats")!!, { emptyList() }, { _, _ -> null }, {}) }
    @Test fun 换头像插件包() = shot("02-pick-plugin") { AvatarPickView(STATE, "grant:g3", "Claude Code", { null }, { null }, {}, initialSel = AvatarRef.Pick("hengxin666.avatars/cats", PLUGIN_CATS[4])) }
    @Test fun 插件包详情() = shot("04-plugin-pack") { AvatarPackView(STATE, STATE.pack("hengxin666.avatars/cats")!!, { emptyList() }, { _, _ -> null }, {}) }
    @Test fun 新建包() = shot("05-new-pack") { AvatarNewPackView({ emptyList() }, { _, _, _ -> null }, {}, initialName = "猫猫组二", initialItems = CATS.take(4)) }

    // 迁移前后 (定 A): 同一个 Hark, 改前群里按令牌种子画二次元, 网关列表按账号 id 画看板娘; 改后两处都画服务端下发的同一张
    @Test fun 迁移对照() = shot("09-migrate", h = 520) {
        val c = Aioa.colors
        @Composable
        fun Line(label: String, face: @Composable () -> Unit) = Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            face(); Text(label, c.text, 15)
        }
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("迁移前", c.textSecondary, 13)
            Line("群里 · Hark") { KitAvatar(SEED, 44.dp, face = Face.Agent(null)) }
            Line("云网关 · Hark · 主号") { KitAvatar(ACCOUNT, 44.dp, face = Face.Agent(null, builtin = "mascot/04")) } // 改前网关列表本机按账号 id 画的看板娘, 同 Web 截图 09
            Text("迁移后", c.textSecondary, 13)
            val same = "anime/%02d".format(animeAvatarIndex(SEED) + 1)
            Line("群里 · Hark") { KitAvatar(SEED, 44.dp, face = Face.Agent(null, builtin = same)) }
            Line("云网关 · Hark · 主号") { KitAvatar(ACCOUNT, 44.dp, face = Face.Agent(null, builtin = same)) }
        }
    }
}
