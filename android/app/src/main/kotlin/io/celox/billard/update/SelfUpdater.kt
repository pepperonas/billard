package io.celox.billard.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.celox.billard.BuildConfig
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Checks `https://billard.celox.io/download/latest.json`, downloads a newer APK into cache, verifies its SHA-256 and
 * signing certificate via `ApkVerifier`, and launches the Android package installer.
 */
class SelfUpdater(private val context: Context) {
    private val io = Executors.newSingleThreadExecutor()
    private val verifier = ApkVerifier(context.packageName) { file -> inspectArchive(context, file) }

    fun checkForUpdate(onResult: (UpdateManifest?) -> Unit) {
        io.execute {
            try {
                val installed = readInstalledApp(context)
                val conn = (URL(BuildConfig.MANIFEST_URL).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8_000
                    readTimeout = 8_000
                    useCaches = false
                    setRequestProperty("Accept", "application/json")
                }
                if (conn.responseCode != 200) {
                    onResult(null)
                    return@execute
                }
                val bytes = conn.inputStream.use { input ->
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(4096)
                    var total = 0
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > UpdateManifest.MAX_MANIFEST_BYTES) throw InvalidManifest("manifest too large")
                        out.write(buf, 0, n)
                    }
                    out.toString("UTF-8")
                }
                val manifest = UpdateManifest.parse(bytes)
                val eligible = manifest.versionCode > installed.versionCode && Build.VERSION.SDK_INT >= manifest.minSdk
                onResult(if (eligible) manifest else null)
            } catch (_: Exception) {
                onResult(null)
            }
        }
    }

    fun downloadAndInstall(
        manifest: UpdateManifest,
        onProgress: (Int) -> Unit,
        onVerifying: () -> Unit,
        onReadyToInstall: (Intent) -> Unit,
        onNeedPermission: (Intent) -> Unit,
        onError: (String) -> Unit,
    ) {
        io.execute {
            val dir = File(context.cacheDir, "updates").apply { mkdirs() }
            // Clean up older cached APKs
            dir.listFiles()?.forEach { it.delete() }
            val part = File(dir, "billard-${manifest.versionName}.apk.part")
            val target = File(dir, "billard-${manifest.versionName}.apk")
            try {
                val conn = (URL(manifest.url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 12_000
                    readTimeout = 30_000
                    useCaches = false
                }
                if (conn.responseCode != 200) {
                    onError("HTTP ${conn.responseCode}")
                    return@execute
                }
                var downloaded = 0L
                var lastPct = -1
                conn.inputStream.use { input ->
                    part.outputStream().use { out ->
                        val buf = ByteArray(32 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            downloaded += n
                            if (downloaded > UpdateManifest.MAX_APK_BYTES) throw IllegalStateException("APK too large")
                            out.write(buf, 0, n)
                            val pct = ((downloaded * 100) / manifest.size).toInt().coerceIn(0, 100)
                            if (pct != lastPct) {
                                lastPct = pct
                                onProgress(pct)
                            }
                        }
                    }
                }
                if (!part.renameTo(target)) throw IllegalStateException("rename failed")
                onVerifying()
                val installed = readInstalledApp(context)
                when (val v = verifier.verify(target, manifest, installed)) {
                    is Verification.Failed -> {
                        target.delete()
                        onError(v.reason.name)
                        return@execute
                    }
                    Verification.Ok -> Unit
                }
                if (!context.packageManager.canRequestPackageInstalls()) {
                    val permIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}"),
                    )
                    onNeedPermission(permIntent)
                    return@execute
                }
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.update.fileprovider", target)
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                onReadyToInstall(installIntent)
            } catch (e: Exception) {
                part.delete()
                target.delete()
                onError(e.message ?: "download error")
            }
        }
    }
}
