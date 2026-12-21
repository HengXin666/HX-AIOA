package com.hengxin.aioa.ui.pview

import android.content.Context
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

// bgm 授权回调 (#931): Web 回调页 (?bgm=callback) 在手机上把 code 与 state 深链给 App: hxaioa://bgm/callback?code=..&state=..;
// App 用自己的登录态交给服务端完成连接, 再打开番剧记录。规则与 Web ui/bgm/oauth-model.ts 同输入同结果
private const val CALLBACK_PATH = "/callback"
private const val CODE_BAD_STATE = "bgm_bad_state"
private const val CODE_BAD_TOKEN = "bgm_bad_token"
private const val CODE_OAUTH_OFF = "bgm_oauth_off"
private const val CODE_UNAVAILABLE = "bgm_unavailable"

data class BgmCallback(val code: String, val state: String)

object BgmOAuthLink {
    /** 深链里的回调; 不是 hxaioa://bgm/callback 或缺 code / state 给 null。 */
    fun parse(scheme: String?, host: String?, path: String?, code: String?, state: String?): BgmCallback? {
        if (scheme != Constants.APP_SCHEME || host != Constants.BGM_HOST || (path ?: "") != CALLBACK_PATH) return null
        val c = code?.trim().orEmpty()
        val s = state?.trim().orEmpty()
        return if (c.isEmpty() || s.isEmpty()) null else BgmCallback(c, s)
    }

    /** 服务端回包的一句话: 成功说连上了谁, 失败说原因与下一步。 */
    fun textOf(r: ApiReply): String {
        if (r.error == null) return r.body?.optString("user")?.ifEmpty { null }?.let { "已连接 Bangumi 账号 $it" } ?: "已连接 Bangumi"
        return when (r.apiCode) {
            CODE_BAD_STATE -> "授权已过期或不是这个账号发起的, 在番剧记录里重新授权"
            CODE_BAD_TOKEN -> "bgm.tv 没有接受这次授权: ${r.error}"
            CODE_OAUTH_OFF -> "这个部署没配 bgm.tv 应用, 用个人令牌连接"
            CODE_UNAVAILABLE -> "连不上 bgm.tv: ${r.error}"
            else -> "连接没有完成: ${r.error}"
        }
    }

    suspend fun finish(context: Context, cb: BgmCallback): String = withContext(Dispatchers.IO) {
        textOf(Api.call(context, "POST", listOf(Constants.BGM_OAUTH_CALLBACK_PATH), JSONObject().put("code", cb.code).put("state", cb.state)))
    }
}
