package com.hengxin.aioa.kit

/** @名字 到此为止的标点, 同协议 MENTION_STOP_CHARS (#1781); 空白另算。 */
const val MENTION_STOP_CHARS = ",.!?;:，。！？；：、)）]】」』》\"'”’…"
private val SEQ_SUFFIX = Regex("^#\\d{1,3}(?!\\d)")
private fun isWord(c: Char) = c == '_' || c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9'

/** 是不是 @ (全角 ＠ 同 @)。 */
fun isAt(c: Char) = c == '@' || c == '＠'

/**
 * text 里 i 处的 "@名字" 有多长 (含 @, 0 = 不是): 全角 ＠ 同 @, 名字不分大小写, 紧跟的同名序号 "#2" (1 到 3 位) 算名字的一部分,
 * 英文名后面还接着英文字母数字是另一个词; 同服务端 textMentions 与 Web MessageText (#1781)。names 长的在前。
 */
fun mentionAt(text: String, i: Int, names: List<String>): Int {
    if (i >= text.length || !isAt(text[i])) return 0
    for (n in names) {
        if (n.isEmpty() || !text.regionMatches(i + 1, n, 0, n.length, ignoreCase = true)) continue
        var end = i + 1 + n.length
        SEQ_SUFFIX.find(text.substring(end))?.let { end += it.value.length }
        if (end < text.length && isWord(n.last()) && isWord(text[end])) continue
        return end - i
    }
    return 0
}
