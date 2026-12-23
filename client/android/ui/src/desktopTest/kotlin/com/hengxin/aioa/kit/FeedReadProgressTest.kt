package com.hengxin.aioa.kit

import com.hengxin.aioa.ui.feed.feedReadProgress
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals

/** 阅读页进度 (#896 收尾): 按滚动比例, 一屏放得下算读完, 越界截断。 */
class FeedReadProgressTest {
    @Test fun 按比例() {
        assertEquals(0f, feedReadProgress(0, 1000))
        assertEquals(0.5f, feedReadProgress(500, 1000))
        assertEquals(1f, feedReadProgress(1000, 1000))
    }

    @Test fun 滚不动算读完且越界截断() {
        assertEquals(1f, feedReadProgress(0, 0))
        assertEquals(1f, feedReadProgress(1200, 1000))
        assertEquals(0f, feedReadProgress(-5, 1000))
    }
}
