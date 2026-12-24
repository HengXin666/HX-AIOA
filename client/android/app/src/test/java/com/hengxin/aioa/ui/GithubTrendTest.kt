package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.mixCeil
import kotlin.test.Test
import kotlin.test.assertEquals

/** 纵轴上限 (足迹已由服务端界面画, #1196)。 */
class GithubTrendTest {
    @Test
    fun 纵轴上限() {
        assertEquals(2f, mixCeil(0f))
        assertEquals(4f, mixCeil(3f))
        assertEquals(10f, mixCeil(10f))
        assertEquals(80f, mixCeil(62f))
        assertEquals(200f, mixCeil(118f))
    }
}
