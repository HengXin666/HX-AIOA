package com.hengxin.aioa.data

import android.content.Context
import com.hengxin.aioa.proto.NotifyRules
import org.json.JSONObject
import java.io.File

// 提醒判定的输入 (#259): 界面进程写, :link 进程读来决定是否响铃; 按文件修改时间缓存
object NotifyRulesStore {
    private const val FILE = "notify-rules.json"

    @Volatile
    private var cache: Pair<Long, NotifyRules> = 0L to NotifyRules()

    fun write(context: Context, rules: NotifyRules) {
        val f = File(context.filesDir, FILE)
        val tmp = File(f.path + ".tmp")
        tmp.writeText(rules.encode().toString())
        tmp.renameTo(f)
    }

    fun get(context: Context): NotifyRules {
        val f = File(context.filesDir, FILE)
        val stamp = f.lastModified()
        if (stamp != cache.first) cache = stamp to runCatching { NotifyRules.decode(JSONObject(f.readText())) }.getOrDefault(NotifyRules())
        return cache.second.let { if (it.uid == null) it.copy(uid = Me.uid) else it }
    }
}

// 群名: 界面进程写, :link 进程发通知时用来显示群名而不是 channel; 每行 "群键\t名称"
object GroupTitles {
    private const val FILE = "group-titles.txt"
    private const val SEP = '\t'

    @Volatile
    private var cache: Pair<Long, Map<String, String>> = 0L to emptyMap()

    fun write(context: Context, titles: Map<String, String>) {
        val f = File(context.filesDir, FILE)
        val tmp = File(f.path + ".tmp")
        tmp.writeText(titles.entries.joinToString("\n") { "${it.key}$SEP${it.value.replace('\n', ' ')}" })
        tmp.renameTo(f)
    }

    fun of(context: Context, group: String): String {
        val f = File(context.filesDir, FILE)
        val stamp = f.lastModified()
        if (stamp != cache.first) cache = stamp to runCatching {
            f.readLines().mapNotNull { l -> l.split(SEP, limit = 2).takeIf { it.size == 2 }?.let { it[0] to it[1] } }.toMap()
        }.getOrDefault(emptyMap())
        return cache.second[group] ?: group
    }
}
