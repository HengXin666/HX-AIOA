package com.hengxin.aioa.ui.settings

const val ICON_CHEVRON = "chevron-down"
const val ICON_CHECK = "check"
const val ICON_REFRESH = "refresh-cw"
const val TEXT_SHOW = "显示"
const val TEXT_HIDE = "隐藏"
const val TEXT_REFRESH = "刷新"
const val TEXT_ON = "已开启"
const val TEXT_OFF = "已关闭"
const val TEXT_DIRECT = "直连"
const val TEXT_STATUS = "状态"
const val TEXT_ALLOWED = "已允许"
const val TEXT_NOT_ALLOWED = "未允许"
const val ROLE_OWNER = "owner"
const val ROLE_ADMIN = "admin"
// 我 根页的 维护 组 (#2601, 同 Web 我的 group "维护"): 调试模式与域迁成项目这类低频项
const val MAINTAIN_GROUP = "维护"

/** "我的" 下的页面; ROOT 是分组列表, 其余每项一个独立子页, 父页都是 ROOT (从别的栏直接跳进来的, 返回回到来源栏)。 */
enum class SettingsPage(val title: String, val icon: String) {
    ROOT("我", "user"),
    ACCOUNT("账号", "user"),
    MEMBERS("成员与邀请", "user"),
    WORKSPACES("工作区", "folder"),
    SOURCES("数据源", "send"),
    INTEGRATIONS("接入总览", "plug"),
    PLUGINS("插件市场", "puzzle"),
    SHARES("共享", "users"),
    CTX(com.hengxin.aioa.ui.ctx.CTX_TITLE, com.hengxin.aioa.ui.ctx.CTX_ICON),
    SERVER("服务端", "server"),
    PROXY("代理", "globe"),
    LINK_LOG("调试模式", "file-text"),
    NOTIFY("通知设置", "bell"),
    APPEARANCE("外观", "palette"),
    AVATARS("头像", "smile"),
    SYSTEM("系统权限", "shield-check"),
    CF_USAGE("CF 总览", "gauge"),
    SENDERS("系统发送者", "bell"),
    PROMPTS("提示词", "scroll-text"),
    CONVERGE("域迁成项目", "folder"),
    STORAGE("存储", "hard-drive"),
    UPDATE("更新", ICON_REFRESH),
    ABOUT("关于", "scroll-text"),
}

/** 工作台在 "资源" 页, 这里只是入口, 不是子页。 */
const val WORKSPACE_TITLE = "工作台与组件"
const val WORKSPACE_ICON = "layout-grid"
