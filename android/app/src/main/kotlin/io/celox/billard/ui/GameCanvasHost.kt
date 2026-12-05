package io.celox.billard.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebChromeClient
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
import androidx.webkit.WebViewAssetLoader
import io.celox.billard.BuildConfig
import io.celox.billard.bridge.GameEngineController

/**
 * Fullscreen hardware-accelerated 3D WebGL canvas host.
 * Serves the bundled offline game engine from `assets/game/` via `WebViewAssetLoader` so startup is instant,
 * zero HTML menus or browser chrome ever appear, and online WebSockets still talk to `wss://billard.celox.io/ws`.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun GameCanvasHost(
    controller: GameEngineController,
    initialRoomCode: String?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val assetLoader = remember(context) {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
            .build()
    }
    val startUrl = remember(initialRoomCode) {
        if (!initialRoomCode.isNullOrBlank()) "${BuildConfig.GAME_URL}&room=$initialRoomCode"
        else BuildConfig.GAME_URL
    }

    val webView = remember(context) {
        WebView(context).apply {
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
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    assetLoader.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.host == "appassets.androidplatform.net") return false
                    if (uri.scheme == "https" || uri.scheme == "http") {
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    }
                    return true
                }
            }
            controller.attach(this)
            loadUrl(startUrl)
        }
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
