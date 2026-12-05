package io.celox.billard.update

import org.json.JSONObject

class InvalidManifest(message: String) : Exception(message)

/**
 * Strict representation of `https://billard.celox.io/download/latest.json`, matching `klatsch`'s release schema.
 */
data class UpdateManifest(
    val versionCode: Int,
    val versionName: String,
    val url: String,
    val sha256: String,
    val size: Long,
    val minSdk: Int,
    val signingCertSha256: String,
    val publishedAt: String,
    val notesDe: String,
    val notesEn: String,
) {
    fun notes(language: String): String = if (language.startsWith("de")) notesDe else notesEn

    companion object {
        const val ORIGIN = "https://billard.celox.io"
        const val MAX_APK_BYTES = 100L * 1024 * 1024
        const val MAX_MANIFEST_BYTES = 16 * 1024
        private val HEX64 = Regex("^[0-9a-f]{64}$")
        private val SEMVER = Regex("^\\d+\\.\\d+\\.\\d+$")

        fun apkUrl(versionName: String) = "$ORIGIN/download/billard-$versionName.apk"

        fun parse(json: String): UpdateManifest {
            val root = try {
                JSONObject(json)
            } catch (e: Exception) {
                throw InvalidManifest("not json")
            }
            val versionCode = root.optInt("versionCode", -1)
            if (versionCode < 1) throw InvalidManifest("versionCode")
            val versionName = root.optString("versionName", "")
            if (!SEMVER.matches(versionName)) throw InvalidManifest("versionName")
            val url = root.optString("url", "")
            if (url != apkUrl(versionName)) throw InvalidManifest("url mismatch")
            val sha256 = root.optString("sha256", "")
            if (!HEX64.matches(sha256)) throw InvalidManifest("sha256")
            val cert = root.optString("signingCertSha256", "")
            if (!HEX64.matches(cert)) throw InvalidManifest("signingCertSha256")
            val size = root.optLong("size", -1L)
            if (size < 1 || size > MAX_APK_BYTES) throw InvalidManifest("size")
            val minSdk = root.optInt("minSdk", -1)
            if (minSdk < 24 || minSdk > 99) throw InvalidManifest("minSdk")
            val publishedAt = root.optString("publishedAt", "")
            if (publishedAt.isBlank()) throw InvalidManifest("publishedAt")
            val notes = root.optJSONObject("notes") ?: throw InvalidManifest("notes")
            val notesDe = notes.optString("de", "").trim()
            val notesEn = notes.optString("en", "").trim()
            if (notesDe.isBlank() || notesEn.isBlank()) throw InvalidManifest("notes text")
            return UpdateManifest(versionCode, versionName, url, sha256, size, minSdk, cert, publishedAt, notesDe, notesEn)
        }
    }
}
