package com.hengxin.aioa.ui.pview

import com.hengxin.aioa.net.ApiReply
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// bgm 授权回调深链 (#931), 与 Web oauth-model.check.ts 同输入同结果
class BgmOAuthLinkTest {
    @Test
    fun parsesCallbackLink() {
        assertEquals(BgmCallback("c1", "s1"), BgmOAuthLink.parse("hxaioa", "bgm", "/callback", "c1", "s1"))
        assertEquals(BgmCallback("a b", "s&1"), BgmOAuthLink.parse("hxaioa", "bgm", "/callback", " a b ", "s&1"))
        assertNull("缺 state", BgmOAuthLink.parse("hxaioa", "bgm", "/callback", "c1", null))
        assertNull("邀请链接不是回调", BgmOAuthLink.parse("hxaioa", "join", "", "c1", "s1"))
        assertNull("别的 scheme", BgmOAuthLink.parse("https", "bgm", "/callback", "c1", "s1"))
        assertNull("别的路径", BgmOAuthLink.parse("hxaioa", "bgm", "/other", "c1", "s1"))
    }

    @Test
    fun textsSuccessAndFailures() {
        assertEquals("已连接 Bangumi 账号 loli", BgmOAuthLink.textOf(ApiReply(JSONObject("""{"linked":true,"user":"loli","oauth":true}"""), null, 200)))
        assertEquals("已连接 Bangumi", BgmOAuthLink.textOf(ApiReply(JSONObject("""{"linked":true,"oauth":true}"""), null, 200)))
        assertEquals("授权已过期或不是这个账号发起的, 在番剧记录里重新授权", BgmOAuthLink.textOf(ApiReply(null, "x", 400, "bgm_bad_state")))
        assertEquals("连不上 bgm.tv: ECONNRESET", BgmOAuthLink.textOf(ApiReply(null, "ECONNRESET", 502, "bgm_unavailable")))
        assertEquals("连接没有完成: 服务端出错", BgmOAuthLink.textOf(ApiReply(null, "服务端出错", 500)))
    }
}
