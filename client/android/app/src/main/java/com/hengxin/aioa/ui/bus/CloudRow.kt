package com.hengxin.aioa.ui.bus

import com.hengxin.aioa.kit.Space
import com.hengxin.aioa.ui.cloudagent.isCloudAgentSpace

const val CLOUD_TITLE = "云 Agent"

/** 有没有没隐藏的云 Agent 网关空间 (按组件类型认, 同 OverviewPage)。 */
fun hasCloudSpace(spaces: List<Space>): Boolean = spaces.any { !it.layout.hidden && isCloudAgentSpace(it) }
