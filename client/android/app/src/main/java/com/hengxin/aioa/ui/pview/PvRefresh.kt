package com.hengxin.aioa.ui.pview

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier

/** 插件整页 (app.page, 插件空间页) 的下拉刷新 (#2351 u4): 重取正画在屏上的插件界面, 都回来才收起。 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PvRefreshBox(views: PluginViews, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    var busy by remember { mutableStateOf(false) }
    PullToRefreshBox(busy, { busy = true; views.refreshShown { busy = false } }, modifier.fillMaxSize()) { content() }
}
