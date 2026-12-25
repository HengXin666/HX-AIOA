package com.hengxin.aioa.ui.todo

import com.hengxin.aioa.Constants
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 插件界面动作回的待办详情地址 (协议 todoItemHref, #1311) 读回成 TodoAt, 就地开详情抽屉; 别的地址不认。 */
class TodoAtTest {
    private val head = "#/plugins/${Constants.TODO_PLUGIN}/${Constants.TODO_BOARD_PAGE}/todo/"

    @Test
    fun 详情地址读回() {
        assertEquals(TodoAt("g-dev", "g"), todoAtOf("${head}g-dev/g"))
        // 协议用 encodeURIComponent 编群与 id, 查询串是 URLSearchParams (空格写成 +)
        assertEquals(TodoAt("plugin-todo", "m-1", fresh = true, area = "开发 中"), todoAtOf("${head}plugin-todo/m-1?new=1&area=%E5%BC%80%E5%8F%91+%E4%B8%AD"))
        assertEquals(TodoAt("a/b", "x", parent = "p"), todoAtOf("${head}a%2Fb/x?parent=p"))
    }

    @Test
    fun 别的地址不认() {
        assertNull(todoAtOf("#/plugins/${Constants.TODO_PLUGIN}/${Constants.TODO_BOARD_PAGE}"))
        assertNull(todoAtOf("${head}only-channel"))
        assertNull(todoAtOf("#/c/g-dev/12"))
        assertNull(todoAtOf("https://example.com/${head}g/x"))
    }
}
