package com.hengxin.aioa.ui.res

import kotlin.test.Test
import kotlin.test.assertEquals

/** 资源站子页的返回 (docs/client/android/navigation.md): GitHub 仓库与选仓库先回 GitHub 列表, 其余子页回站根。 */
class ResRouteTest {
    @Test
    fun 仓库与选仓库回GitHub列表() {
        assertEquals(R_GH, parentOf(R_GH_REPO + "HengXin666/HX-AIOA"))
        assertEquals(R_GH, parentOf(R_GH_PICK))
    }

    @Test
    fun 其余子页回站根() {
        listOf(R_GH, R_CF, R_DRIVE, R_HOST + "nas-01", R_SPACE + "ops").forEach { assertEquals("", parentOf(it)) }
    }
}
