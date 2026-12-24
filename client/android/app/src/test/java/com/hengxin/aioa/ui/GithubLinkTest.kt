package com.hengxin.aioa.ui

import com.hengxin.aioa.Constants
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** GitHub 页认得的插件界面站内地址 (#1361): 仓库详情与选择仓库就地切子页, 别的交给全局跳转。 */
class GithubLinkTest {
    @Test
    fun 仓库详情链接解出仓库名() {
        assertEquals(GhLink.Repo("HengXin666/HX-AIOA"), ghLinkOf("#/res/gh/HengXin666%2FHX-AIOA"))
        assertEquals(GhLink.Repo("a/b.c"), ghLinkOf(Constants.GITHUB_REPO_HREF + "a/b.c"))
    }

    @Test
    fun 选择仓库链接() = assertEquals(GhLink.Pick, ghLinkOf("#/plugins/hengxin666.github/hengxin666.github.pick"))

    @Test
    fun 别的地址不认() {
        assertNull(ghLinkOf("#/res/gh/"))
        assertNull(ghLinkOf("#/plugins/hengxin666.todo/x"))
        assertNull(ghLinkOf("https://github.com/HengXin666/HX-AIOA"))
    }
}
