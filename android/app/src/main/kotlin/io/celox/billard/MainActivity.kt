package io.celox.billard

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import io.celox.billard.update.SelfUpdater
import io.celox.billard.update.UpdateManifest
import java.util.Locale

/**
 * Fullscreen hardware-accelerated WebView host for Billard (`https://billard.celox.io/play/`) with built-in signed
 * self-updates (`SelfUpdater`).
 */
class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var updater: SelfUpdater
    private lateinit var offlineOverlay: LinearLayout
    private lateinit var updateBanner: LinearLayout
    private lateinit var updateTitle: TextView
    private lateinit var updateNotes: TextView
    private lateinit var updateAction: Button
    private lateinit var updateLater: Button
    private var pendingManifest: UpdateManifest? = null
    private var lastUpdateCheckMs = 0L
    private var lastInsetsCss: String = ""

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            @Suppress("DEPRECATION")
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemBars()

        updater = SelfUpdater(applicationContext)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#080D0B"))
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#080D0B"))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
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
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    // Keep billard.celox.io inside the app; redirect landing page roots back to /play/
                    if (uri.host == "billard.celox.io") {
                        val path = uri.path.orEmpty()
                        if (path.isEmpty() || path == "/" || path == "/en" || path == "/en/") {
                            view.loadUrl(BuildConfig.GAME_URL)
                            return true
                        }
                        return false
                    }
                    // Only open explicit external http(s) links (e.g. GitHub / PayPal from About dialog)
                    if (uri.scheme == "https" || uri.scheme == "http") {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    }
                    return true
                }

                override fun onPageFinished(view: WebView, url: String) {
                    offlineOverlay.visibility = View.GONE
                    injectSafeInsets()
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) {
                        offlineOverlay.visibility = View.VISIBLE
                    }
                }
            }
        }
        root.addView(webView, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val d = resources.displayMetrics.density.coerceAtLeast(1f)
            val t = (cutout.top / d).toInt()
            val b = (cutout.bottom / d).toInt()
            val l = (cutout.left / d).toInt()
            val r = (cutout.right / d).toInt()
            lastInsetsCss =
                "document.documentElement.style.setProperty('--inset-t','${t}px');" +
                "document.documentElement.style.setProperty('--inset-b','${b}px');" +
                "document.documentElement.style.setProperty('--inset-l','${l}px');" +
                "document.documentElement.style.setProperty('--inset-r','${r}px');"
            injectSafeInsets()
            insets
        }

        offlineOverlay = buildOfflineOverlay()
        root.addView(offlineOverlay, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))

        updateBanner = buildUpdateBanner()
        val bannerLp = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
            val m = dp(14)
            setMargins(m, m, m, dp(24))
        }
        root.addView(updateBanner, bannerLp)

        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Let the game handle Back as Escape (close sub-dialog / toggle pause menu); exit only from start menu
                webView.evaluateJavascript(
                    "(function(){var m=document.querySelector('#modal-root .panel.modal:last-of-type');" +
                        "if(m&&m.classList.contains('start')&&document.querySelectorAll('#modal-root .panel.modal').length===1)return 'exit';" +
                        "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}));return 'handled';})()",
                ) { res ->
                    if (res?.contains("exit") == true) finish()
                }
            }
        })

        webView.loadUrl(initialUrl(intent))
        checkUpdates(force = true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val url = initialUrl(intent)
        if (url != BuildConfig.GAME_URL) webView.loadUrl(url)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
        webView.onResume()
        checkUpdates(force = false)
    }

    private fun injectSafeInsets() {
        if (lastInsetsCss.isNotEmpty() && ::webView.isInitialized) {
            webView.evaluateJavascript(lastInsetsCss, null)
        }
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    private fun initialUrl(intent: Intent?): String {
        val data: Uri? = intent?.data
        if (data != null && data.host == "billard.celox.io" && data.scheme == "https") {
            return data.toString()
        }
        return BuildConfig.GAME_URL
    }

    private fun hideSystemBars() {
        val ctrl = WindowInsetsControllerCompat(window, window.decorView)
        ctrl.hide(WindowInsetsCompat.Type.systemBars())
        ctrl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    private fun checkUpdates(force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUpdateCheckMs < 30 * 60_000L) return
        lastUpdateCheckMs = now
        updater.checkForUpdate { manifest ->
            if (manifest == null) return@checkForUpdate
            runOnUiThread { showUpdateBanner(manifest) }
        }
    }

    private fun showUpdateBanner(manifest: UpdateManifest) {
        pendingManifest = manifest
        updateTitle.text = getString(R.string.update_available, manifest.versionName)
        updateNotes.text = manifest.notes(Locale.getDefault().language)
        updateAction.isEnabled = true
        updateAction.text = getString(R.string.update_now)
        updateBanner.visibility = View.VISIBLE
    }

    private fun startUpdate() {
        val manifest = pendingManifest ?: return
        updateAction.isEnabled = false
        updateAction.text = getString(R.string.update_downloading, 0)
        updater.downloadAndInstall(
            manifest = manifest,
            onProgress = { pct ->
                runOnUiThread { updateAction.text = getString(R.string.update_downloading, pct) }
            },
            onVerifying = {
                runOnUiThread { updateAction.text = getString(R.string.update_verifying) }
            },
            onReadyToInstall = { intent ->
                runOnUiThread {
                    updateBanner.visibility = View.GONE
                    startActivity(intent)
                }
            },
            onNeedPermission = { permIntent ->
                runOnUiThread {
                    updateAction.isEnabled = true
                    updateAction.text = getString(R.string.update_permission)
                    startActivity(permIntent)
                }
            },
            onError = { reason ->
                runOnUiThread {
                    updateAction.isEnabled = true
                    updateAction.text = getString(R.string.update_now)
                    updateNotes.text = getString(R.string.update_failed, reason)
                }
            },
        )
    }

    private fun buildOfflineOverlay(): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#080D0B"))
            setPadding(dp(28), dp(28), dp(28), dp(28))
            visibility = View.GONE
        }
        val title = TextView(this).apply {
            text = getString(R.string.offline_title)
            setTextColor(Color.parseColor("#F4EFE6"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            gravity = Gravity.CENTER
        }
        val retry = Button(this).apply {
            text = getString(R.string.offline_retry)
            setTextColor(Color.parseColor("#181108"))
            background = pillBg("#F0C27A", "#F0C27A", 14)
            setPadding(dp(24), dp(12), dp(24), dp(12))
            setOnClickListener {
                offlineOverlay.visibility = View.GONE
                webView.reload()
            }
        }
        val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(18)
        }
        box.addView(title)
        box.addView(retry, lp)
        return box
    }

    private fun buildUpdateBanner(): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#E614100D", "#66F0C27A", 18)
            setPadding(dp(16), dp(14), dp(16), dp(14))
            visibility = View.GONE
        }
        updateTitle = TextView(this).apply {
            setTextColor(Color.parseColor("#F0C27A"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        }
        updateNotes = TextView(this).apply {
            setTextColor(Color.parseColor("#D5CDC0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            maxLines = 3
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
        }
        updateLater = Button(this).apply {
            text = getString(R.string.update_later)
            setTextColor(Color.parseColor("#D5CDC0"))
            background = pillBg("#1AFFFFFF", "#33F4EFE6", 12)
            setPadding(dp(14), dp(8), dp(14), dp(8))
            setOnClickListener { updateBanner.visibility = View.GONE }
        }
        updateAction = Button(this).apply {
            text = getString(R.string.update_now)
            setTextColor(Color.parseColor("#181108"))
            background = pillBg("#F0C27A", "#F0C27A", 12)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            setOnClickListener { startUpdate() }
        }
        val btnLp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(8)
        }
        row.addView(updateLater)
        row.addView(updateAction, btnLp)

        val notesLp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(4)
            bottomMargin = dp(10)
        }
        card.addView(updateTitle)
        card.addView(updateNotes, notesLp)
        card.addView(row)
        return card
    }

    private fun pillBg(fillHex: String, strokeHex: String, radiusDp: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            setStroke(dp(1), Color.parseColor(strokeHex))
            cornerRadius = dp(radiusDp).toFloat()
        }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()
}
