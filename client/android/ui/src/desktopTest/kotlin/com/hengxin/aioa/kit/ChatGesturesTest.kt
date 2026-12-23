package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// @ 后光标与左滑引用的纯逻辑 (#689), 与 Web gesture.check.ts 同例
class ChatGesturesTest {
    @Test fun 选候选后光标在名字后面() {
        assertEquals(5, caretAfterEdit("@AB", "@ABC "), "打了 @AB 选 ABC")
        assertEquals(5, caretAfterEdit("@", "@ABC "), "点 @ 键后选 ABC")
        assertEquals(5, caretAfterEdit("", "@ABC "), "空输入框长按头像")
        assertEquals(7, caretAfterEdit("你好 @A 在吗", "你好 @ABC 在吗"), "句中选, 后面原有空格, 光标紧跟 C")
        assertEquals(5, caretAfterEdit("前后", "前 @林 后"), "插在中间, 光标在插入段末尾")
        assertEquals(6, caretAfterEdit("看看", "看看 @林 "), "接在末尾")
    }

    @Test fun 删实体光标落在删处() {
        assertEquals(3, caretAfterEdit("你好 @林 在吗", "你好 在吗"), "整段删掉 @林")
        assertEquals(0, caretAfterEdit("@林 ", ""), "删空")
    }

    @Test fun 左滑跟手_过阈值才引用_有上限() {
        assertEquals(SwipeStep(-10f, false), swipeStep(-10f))
        assertTrue(swipeStep(-SWIPE_QUOTE_AT).armed, "到阈值就算")
        assertEquals(-SWIPE_QUOTE_MAX, swipeStep(-1000f).offset, "不超过上限")
        assertTrue(swipeStep(-(SWIPE_QUOTE_AT + 30f)).offset > -(SWIPE_QUOTE_AT + 30f), "过阈值后阻尼")
        assertFalse(swipeStep(40f).armed, "往右不算")
        assertEquals(0f, -swipeStep(40f).offset, "往右不动")
    }
}
