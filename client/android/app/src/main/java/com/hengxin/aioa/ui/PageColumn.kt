package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.Text

private const val TITLE_SP = 22

/** 外壳已经写了页名 (站与推入页的 PageBar) 时为 true: 页面自己的大标题不再画。 */
val LocalShellBar = androidx.compose.runtime.staticCompositionLocalOf { false }
private const val SECTION_SP = 15

/** 栏根页骨架: 标题 + 可滚动的一列卡片; 左右页边距与二级页 (PageFrame) 相同, 底部留 24。 */
@Composable
fun PageColumn(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap),
    ) {
        // 外壳的顶栏已经写了页名, 这里不再重复
        if (!LocalShellBar.current) Text(title, Aioa.colors.text, TITLE_SP, Modifier.padding(top = 8.dp), weight = FontWeight.SemiBold)
        content()
    }
}

/** 页内小节标题: 与卡片里的字同一条竖线 (卡片内边距 16), 和 kit 的 SectionTitle 一致。 */
@Composable
fun PageSection(title: String) {
    Text(title, Aioa.colors.text, SECTION_SP, Modifier.padding(start = 16.dp, top = 12.dp), weight = FontWeight.SemiBold)
}
