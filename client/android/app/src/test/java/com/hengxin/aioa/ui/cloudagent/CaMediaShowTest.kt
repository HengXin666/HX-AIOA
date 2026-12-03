package com.hengxin.aioa.ui.cloudagent

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import org.json.JSONArray
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** 只有图片的回复 (BotArk 真实形状经 Hub 改写): 认出代理地址的图片, 气泡里不再重复 "[图片] 名" 摘要。 */
class CaMediaShowTest {
    private val proxy = "/api/v1/cloud-agent/gateways/gw1/media?accountId=a1&ref=%2Fapi%2Ffiles%2Fs1%2Fartifact%3Fkey%3Dsessions%252Fs1%252Fuploads%252F2-ui.png"

    @Test
    fun 只有图片的回复只画图() {
        val m = parseMessage(JSONObject("""{"id":"m","role":"assistant","text":"[图片] 2-ui.png","blocks":[],"createdAt":1,"media":[{"kind":"image","name":"2-ui.png","url":"$proxy","mime":"image/png"}]}"""))
        assertEquals(1, m.media.size)
        assertTrue(m.media[0].image)
        assertEquals(proxy, m.media[0].url)
        assertTrue(replyBlocks(m).isEmpty())
    }

    @Test
    fun 查看器_双击放大再双击复原_平移不出界_缩放以手指为中心() {
        assertEquals(2.5f, doubleTapScale(1f))
        assertEquals(1f, doubleTapScale(2.5f))
        val box = Size(1000f, 2000f)
        assertEquals(Offset(500f, -1000f), clampPan(Offset(9999f, -9999f), 2f, box))
        assertEquals(Offset.Zero, clampPan(Offset(30f, 40f), 1f, box))
        // 在右上 (100, -200) 处从 1 倍放到 2 倍: 该点保持不动, 图往左下挪
        assertEquals(Offset(-100f, 200f), zoomAround(Offset.Zero, Offset(100f, -200f), 1f, 2f))
    }

    @Test
    fun 有正文的回复正文照画() {
        val m = parseMessage(JSONObject("""{"id":"m","role":"assistant","text":"看图","blocks":[{"type":"markdown","text":"看图"}],"createdAt":1,"media":[{"kind":"image","name":"a.png","url":"$proxy"}]}"""))
        assertEquals(listOf<CaBlock>(CaBlock.Md("看图")), replyBlocks(m))
        val bare = parseMessage(JSONObject("""{"id":"m","role":"assistant","text":"真的正文","createdAt":1,"media":[{"kind":"image","name":"a.png","url":"$proxy"}]}"""))
        assertEquals(listOf<CaBlock>(CaBlock.Md("真的正文")), replyBlocks(bare))
    }

    // BotArk 对没名字没类型的 Hark 附件给 kind=file, name=artifact (扩展名藏在 key 里); 修前被当文件, 点开下到本机交给别的应用
    private val hark = "/api/files/s1/artifact?key=sessions%2Fs1%2Fuploads%2Fe2d%2Fshot-1.png"

    @Test
    fun 没名字没类型的Hark附件按key扩展名认成图片() {
        val ev = upstreamMedia(JSONArray("""[{"kind":"file","path":"$hark","name":"artifact"},{"kind":"file","path":"harkatt://k/r.pdf","name":"artifact"}]"""), CaMediaAt("gw1", "https://cloud.example.com/ba", "a1"))
        assertEquals(listOf(true to "shot-1.png", false to "r.pdf"), ev.map { it.image to it.name })
        assertEquals(caMediaProxyUrl("gw1", "a1", hark), ev[0].url)
        val old = parseMessage(JSONObject("""{"id":"m","role":"assistant","text":"[文件] artifact","createdAt":1,"media":[{"kind":"file","name":"artifact","url":"${caMediaProxyUrl("gw1", "a1", hark)}"}]}"""))
        assertTrue(old.media[0].image)
        assertEquals("shot-1.png", old.media[0].name)
        assertTrue(caIsImage("file", "image/webp", emptyList()))
        assertFalse(caIsImage("file", null, listOf("a.svg", "artifact")))
        assertEquals("", caRefName("harkatt://photo.png"))
        assertEquals("shot.png", caMediaName(listOf("artifact", "shot.png"), emptyList()))
    }
}
