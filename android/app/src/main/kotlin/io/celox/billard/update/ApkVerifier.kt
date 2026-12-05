package io.celox.billard.update

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import java.io.File
import java.security.MessageDigest

data class ArchiveInfo(val packageName: String, val versionCode: Int, val certSha256: Set<String>)
data class InstalledApp(val versionCode: Int, val certSha256: Set<String>)

sealed interface Verification {
    data object Ok : Verification
    data class Failed(val reason: Reason) : Verification

    enum class Reason { SIZE, HASH, UNREADABLE, PACKAGE, VERSION, SIGNATURE }
}

/**
 * Verifies a downloaded APK before handing it to the Android installer:
 * exact byte size, SHA-256 hash, package name, versionCode, and signing certificate SHA-256
 * matching both the currently installed app AND the published manifest.
 */
class ApkVerifier(private val packageName: String, private val inspect: (File) -> ArchiveInfo?) {
    fun verify(file: File, manifest: UpdateManifest, installed: InstalledApp): Verification {
        if (!file.isFile || file.length() != manifest.size) return Verification.Failed(Verification.Reason.SIZE)
        if (sha256Hex(file) != manifest.sha256) return Verification.Failed(Verification.Reason.HASH)
        val info = inspect(file) ?: return Verification.Failed(Verification.Reason.UNREADABLE)
        if (info.packageName != packageName) return Verification.Failed(Verification.Reason.PACKAGE)
        if (info.versionCode != manifest.versionCode) return Verification.Failed(Verification.Reason.VERSION)
        if (info.certSha256.isEmpty() || info.certSha256 != installed.certSha256 || manifest.signingCertSha256 !in info.certSha256) {
            return Verification.Failed(Verification.Reason.SIGNATURE)
        }
        return Verification.Ok
    }
}

fun sha256Hex(file: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
    }
    return md.digest().toHex()
}

fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

fun PackageInfo.signingCertSha256Set(): Set<String> {
    val info = signingInfo ?: return emptySet()
    val sigs: Array<Signature> = if (info.hasMultipleSigners()) info.apkContentsSigners else info.signingCertificateHistory
    val md = MessageDigest.getInstance("SHA-256")
    return sigs.mapTo(mutableSetOf()) { sig -> md.digest(sig.toByteArray()).toHex() }
}

@Suppress("DEPRECATION")
fun readInstalledApp(context: Context): InstalledApp {
    val pi = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    return InstalledApp(pi.longVersionCode.toInt(), pi.signingCertSha256Set())
}

@Suppress("DEPRECATION")
fun inspectArchive(context: Context, apk: File): ArchiveInfo? {
    val pi = context.packageManager.getPackageArchiveInfo(apk.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES) ?: return null
    return ArchiveInfo(pi.packageName, pi.longVersionCode.toInt(), pi.signingCertSha256Set())
}
