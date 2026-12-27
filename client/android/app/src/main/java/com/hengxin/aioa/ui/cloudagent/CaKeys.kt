package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 网关管理密钥 (#1737 v2 P2, 同 Web ca-key.ts): 第一次经服务端 /direct 取一次, 之后用 Android Keystore 里不可导出的 AES 密钥加密存在 App 私有目录 (同 TgBots 的存法);
 * 网关回 401 才丢掉重取, 删接入时丢掉那一把。
 */
internal object CaKeys {
    private const val FILE_NAME = "ca_keys.bin"
    private const val KEY_ALIAS = "aioa_ca_keys"
    private const val KEYSTORE = "AndroidKeyStore"
    private const val TRANSFORM = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private const val K_BASE = "base"
    private const val K_TOKEN = "token"
    private const val K_EVENTS = "events"

    private val mem = HashMap<String, CaDirect>()
    private var loaded = false

    @Synchronized
    fun get(context: Context, gateway: String): CaDirect? {
        if (!loaded) load(context)
        return mem[gateway]
    }

    @Synchronized
    fun put(context: Context, gateway: String, d: CaDirect) {
        if (!loaded) load(context)
        mem[gateway] = d
        save(context)
    }

    @Synchronized
    fun drop(context: Context, gateway: String? = null) {
        if (!loaded) load(context)
        if (gateway == null) mem.clear() else mem.remove(gateway)
        save(context)
    }

    private fun load(context: Context) {
        loaded = true
        runCatching {
            val raw = File(context.filesDir, FILE_NAME).takeIf { it.isFile }?.readBytes() ?: return
            val c = Cipher.getInstance(TRANSFORM)
            c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, raw, 0, IV_BYTES))
            val o = JSONObject(String(c.doFinal(raw, IV_BYTES, raw.size - IV_BYTES)))
            for (k in o.keys()) o.optJSONObject(k)?.let { mem[k] = CaDirect(it.optString(K_EVENTS), it.optString(K_TOKEN), it.optString(K_BASE).ifEmpty { null }) }
        }
    }

    private fun save(context: Context) {
        val file = File(context.filesDir, FILE_NAME)
        if (mem.isEmpty()) {
            file.delete()
            return
        }
        runCatching {
            val o = JSONObject()
            mem.forEach { (k, d) -> o.put(k, JSONObject().put(K_EVENTS, d.events).put(K_TOKEN, d.token).put(K_BASE, d.base.orEmpty())) }
            val c = Cipher.getInstance(TRANSFORM)
            c.init(Cipher.ENCRYPT_MODE, key())
            file.writeBytes(c.iv + c.doFinal(o.toString().toByteArray()))
        }
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }
}
