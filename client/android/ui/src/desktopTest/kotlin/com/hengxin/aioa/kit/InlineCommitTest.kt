package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals

/** 就地编辑的提交规则 (#535): 与 Web client/web/src/ui/kit/inline-edit.check.ts 同输入同结果。 */
class InlineCommitTest {
    private val noSlash: (String) -> String? = { if ('/' in it) "不能含 /" else null }

    @Test
    fun 去首尾空白后保存_没变或空是取消() {
        assertEquals(InlineCommit.Save("新名字"), inlineCommit("  新名字 ", "旧名字"))
        assertEquals(InlineCommit.Cancel, inlineCommit("旧名字 ", "旧名字"))
        assertEquals(InlineCommit.Cancel, inlineCommit("   ", "旧名字"))
    }

    @Test
    fun 校验不过报原因() {
        assertEquals(InlineCommit.Error("不能含 /"), inlineCommit("a/b", "x", noSlash))
        assertEquals(InlineCommit.Save("ab"), inlineCommit("ab", "x", noSlash))
    }

    @Test
    fun 可清空的字段清空也保存() {
        assertEquals(InlineCommit.Save(""), inlineCommit("  ", "旧公告", allowEmpty = true))
        assertEquals(InlineCommit.Cancel, inlineCommit("", "", allowEmpty = true))
    }
}
