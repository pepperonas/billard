package io.celox.billard.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import io.celox.billard.BuildConfig
import io.celox.billard.bridge.GameEngineController
import java.io.ByteArrayInputStream

private const val TAG = "BillardCanvas"
private const val ASSET_HOST = "appassets.androidplatform.net"
private const val ASSET_PREFIX = "/assets/game/"

private fun mimeFor(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
    "html", "htm" -> "text/html"
    "js", "mjs" -> "application/javascript"
    "css" -> "text/css"
    "json", "webmanifest" -> "application/json"
    "svg" -> "image/svg+xml"
    "png" -> "image/png"
    "jpg", "jpeg" -> "image/jpeg"
    "webp" -> "image/webp"
    "ico" -> "image/x-icon"
    "mp3" -> "audio/mpeg"
    "mp4" -> "video/mp4"
    "ogg" -> "audio/ogg"
    "wav" -> "audio/wav"
    "hdr" -> "application/octet-stream"
    "md", "txt" -> "text/plain"
    "xml" -> "application/xml"
    "woff2" -> "font/woff2"
    else -> "application/octet-stream"
}

private fun serveBundledAsset(context: Context, path: String): WebResourceResponse {
    val clean = path.removePrefix(ASSET_PREFIX).trimStart('/').ifEmpty { "index.html" }
    // Prevent path traversal
    if (clean.contains("..")) {
        return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
    return try {
        val stream = context.assets.open("game/$clean")
        val mime = mimeFor(clean)
        val encoding = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "image/svg+xml") "utf-8" else null
        val headers = mapOf(
            "Access-Control-Allow-Origin" to "*",
            "Cross-Origin-Resource-Policy" to "cross-origin",
            "Cache-Control" to "no-cache",
        )
        WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
    } catch (e: Exception) {
        Log.w(TAG, "Asset not found: game/$clean", e)
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}

/**
 * Fullscreen hardware-accelerated 3D WebGL canvas host.
 * Serves the bundled offline game engine from `assets/game/` with explicit MIME types and CORS headers
 * so ES modules (`<script type="module" crossorigin>`), Web Workers, WebP textures, HDR maps, and MP3 audio
 * all load reliably offline.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun GameCanvasHost(
    controller: GameEngineController,
    initialRoomCode: String?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val startUrl = remember(initialRoomCode) {
        if (!initialRoomCode.isNullOrBlank()) "${BuildConfig.GAME_URL}&room=$initialRoomCode"
        else BuildConfig.GAME_URL
    }

    val webView = remember(context) {
        WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(Color.parseColor("#080D0B"))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = false
                displayZoomControls = false
                setSupportZoom(false)
                setSupportMultipleWindows(false)
                textZoom = 100
                userAgentString = "$userAgentString BillardAndroidApp/${BuildConfig.VERSION_NAME}"
            }
            val wv = this
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(wv, true)
            }
            addJavascriptInterface(controller, "AndroidBillard")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(msg: ConsoleMessage): Boolean {
                    if (msg.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                        Log.e(TAG, "JS ERROR [${msg.sourceId()}:${msg.lineNumber()}]: ${msg.message()}")
                    } else {
                        Log.d(TAG, "JS [${msg.messageLevel()}]: ${msg.message()}")
                    }
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val uri = request.url
                    if (uri.host == ASSET_HOST && uri.path?.startsWith(ASSET_PREFIX) == true) {
                        return serveBundledAsset(context, uri.path!!)
                    }
                    return null
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.host == ASSET_HOST) return false
                    if (uri.scheme == "https" || uri.scheme == "http") {
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    }
                    return true
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) {
                        controller.reportError("Load error ${error.errorCode}: ${error.description}")
                    }
                }
            }
            controller.attach(this)
            loadUrl(startUrl)
        }
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        webView.onResume()
        webView.resumeTimers()
    }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) {
        webView.onPause()
    }

    DisposableEffect(webView) {
        onDispose {
            controller.detach()
            webView.destroy()
        }
    }

    AndroidView(
        factory = { webView },
        modifier = modifier.fillMaxSize(),
    )
}
