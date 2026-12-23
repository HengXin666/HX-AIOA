package com.hengxin.aioa.kit

import com.hengxin.hxui.*

// GitHub 页复刻 (AppPagesGithub.kt) 与图表截图共用的假数据
val GH_HEAT: List<Int> = List(140) { i -> if (i < 3) -1 else listOf(0, 1, 0, 2, 3, 0, 4, 1, 0, 2)[(i * 7 + i / 5) % 10] }
val GH_PR_STACKS: List<List<Float>> = List(14) { i -> listOf((i % 3).toFloat(), ((i + 1) % 2).toFloat(), if (i == 5) 1f else 0f) }
val GH_COMMITS: List<Float> = listOf(4f, 7f, 2f, 0f, 9f, 12f, 5f, 3f, 8f, 6f, 0f, 11f, 7f, 9f)
val GH_ISSUE_STACKS: List<List<Float>> = List(14) { i -> listOf(if (i % 4 == 0) 2f else 0f, (i % 2).toFloat(), if (i == 9) 1f else 0f) }
val GH_COMMENTS: List<Float> = listOf(2f, 3f, 1f, 0f, 4f, 6f, 2f, 1f, 5f, 3f, 0f, 7f, 4f, 5f)
val GH_TICKS: List<String> = List(14) { i -> when (i) { 0 -> "20"; 6 -> "26"; 13 -> "3"; else -> "" } }
