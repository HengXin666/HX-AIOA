package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 服务器地址整理 (#321 L2): 不写协议自动补 https://, 非法地址给 null (界面给中文提示)。 */
class ServerUrlTest {
    @Test
    fun prependsHttpsWhenNoScheme() {
        assertEquals("https://oa.example.com", ServerUrl.normalize("oa.example.com"))
        assertEquals("https://oa.example.com:8443/base", ServerUrl.normalize("  oa.example.com:8443/base/ "))
        assertEquals("https://localhost:8787", ServerUrl.normalize("localhost:8787"))
    }

    @Test
    fun keepsExplicitScheme() {
        assertEquals("http://192.168.1.2:8787", ServerUrl.normalize("http://192.168.1.2:8787/"))
        assertEquals("https://oa.example.com", ServerUrl.normalize("https://oa.example.com"))
    }

    @Test
    fun rejectsInvalid() {
        assertNull(ServerUrl.normalize(""))
        assertNull(ServerUrl.normalize("   "))
        assertNull(ServerUrl.normalize("ftp://oa.example.com"))
        assertNull(ServerUrl.normalize("oa example.com"))
        assertNull(ServerUrl.normalize("https://"))
    }
}
