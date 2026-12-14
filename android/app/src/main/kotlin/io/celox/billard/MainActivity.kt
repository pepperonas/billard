package io.celox.billard

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import io.celox.billard.bridge.GameEngineController
import io.celox.billard.ui.AboutDialog
import io.celox.billard.ui.ControlsTourDialog
import io.celox.billard.ui.tourSeen
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import io.celox.billard.ui.DecisionDialog
import io.celox.billard.ui.GameCanvasHost
import io.celox.billard.ui.GameHudOverlay
import io.celox.billard.ui.GameOverDialog
import io.celox.billard.ui.GuideDialog
import io.celox.billard.ui.LobbyDialog
import io.celox.billard.ui.PauseDialog
import io.celox.billard.ui.SettingsDialog
import io.celox.billard.ui.StartMenuOverlay
import io.celox.billard.ui.StealthSettingsDialog
import io.celox.billard.ui.UpdateBannerCard
import io.celox.billard.ui.theme.BillardTheme
import io.celox.billard.ui.theme.LocalBillardPalette
import io.celox.billard.update.SelfUpdater
import io.celox.billard.update.UpdateManifest

private enum class SubDialog { NONE, SETTINGS, STEALTH, GUIDE, ABOUT, TOUR }

/**
 * Native Jetpack Compose Android host for Billard (`io.celox.billard`).
 * All menus, HUD, spin control, dialogs, and self-updater are 100 % Jetpack Compose;
 * the bundled offline 3D physics & rendering engine runs fullscreen underneath via `WebViewAssetLoader`.
 */
class MainActivity : ComponentActivity() {
    private val engine = GameEngineController()
    private lateinit var updater: SelfUpdater
    private var pendingUpdate by mutableStateOf<UpdateManifest?>(null)
    private var updateStatus by mutableStateOf<String?>(null)
    private var updateBusy by mutableStateOf(false)
    private var incomingRoomCode by mutableStateOf<String?>(null)
    private var lastUpdateCheckMs = 0L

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
        val initialRoom = extractRoomCode(intent)

        setContent {
            BillardApp(
                engine = engine,
                initialRoomCode = initialRoom,
                incomingRoomCode = incomingRoomCode,
                onConsumeIncomingRoom = { incomingRoomCode = null },
                pendingUpdate = pendingUpdate,
                updateStatus = updateStatus,
                updateBusy = updateBusy,
                onStartUpdate = { startUpdate() },
                onDismissUpdate = { pendingUpdate = null },
                onExitApp = { finish() },
            )
        }

        checkUpdates(force = true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractRoomCode(intent)?.let { code ->
            incomingRoomCode = code.uppercase()
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
        checkUpdates(force = false)
    }

    private fun extractRoomCode(intent: Intent?): String? {
        val data: Uri = intent?.data ?: return null
        return data.getQueryParameter("room")?.takeIf { it.isNotBlank() }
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
            if (manifest != null) {
                runOnUiThread {
                    pendingUpdate = manifest
                    updateStatus = null
                    updateBusy = false
                }
            }
        }
    }

    private fun startUpdate() {
        val manifest = pendingUpdate ?: return
        updateBusy = true
        updateStatus = getString(R.string.update_downloading, 0)
        updater.downloadAndInstall(
            manifest = manifest,
            onProgress = { pct -> runOnUiThread { updateStatus = getString(R.string.update_downloading, pct) } },
            onVerifying = { runOnUiThread { updateStatus = getString(R.string.update_verifying) } },
            onReadyToInstall = { intent ->
                runOnUiThread {
                    updateBusy = false
                    pendingUpdate = null
                    startActivity(intent)
                }
            },
            onNeedPermission = { permIntent ->
                runOnUiThread {
                    updateBusy = false
                    updateStatus = getString(R.string.update_permission)
                    startActivity(permIntent)
                }
            },
            onError = { reason ->
                runOnUiThread {
                    updateBusy = false
                    updateStatus = getString(R.string.update_failed, reason)
                }
            },
        )
    }
}

@Composable
private fun BillardApp(
    engine: GameEngineController,
    initialRoomCode: String?,
    incomingRoomCode: String?,
    onConsumeIncomingRoom: () -> Unit,
    pendingUpdate: UpdateManifest?,
    updateStatus: String?,
    updateBusy: Boolean,
    onStartUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
    onExitApp: () -> Unit,
) {
    val state by engine.state.collectAsState()
    var subDialog by remember { mutableStateOf(SubDialog.NONE) }
    val de = state.settings.lang != "en"
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("billard", android.content.Context.MODE_PRIVATE) }
    var cueBarLeft by remember { mutableStateOf(prefs.getBoolean("cue_bar_left", false)) }
    // the help opened during play pauses the table; closing it resumes (unless it came from the pause menu)
    var tourResumes by remember { mutableStateOf(false) }
    val openTour = { fromPlay: Boolean ->
        tourResumes = fromPlay && !state.paused
        if (tourResumes) engine.setPaused(true)
        subDialog = SubDialog.TOUR
    }
    val closeSub = {
        if (subDialog == SubDialog.TOUR && tourResumes) engine.setPaused(false)
        tourResumes = false
        subDialog = SubDialog.NONE
    }
    // Join a lobby link tapped while the app is already running (singleTask onNewIntent)
    LaunchedEffect(state.ready, incomingRoomCode) {
        val code = incomingRoomCode ?: return@LaunchedEffect
        if (!state.ready) return@LaunchedEffect
        subDialog = SubDialog.NONE
        engine.setPaused(false)
        engine.startGame(
            kind = state.kind,
            mode = "online",
            name0 = state.settings.name0,
            name1 = "",
            level = state.settings.aiLevel,
            eightRules = state.settings.eightRules,
            location = state.settings.location,
            onlineAction = "join",
            onlineCode = code,
        )
        onConsumeIncomingRoom()
    }

    // the first game (not online): the controls help opens once by itself
    LaunchedEffect(state.screen) {
        if (state.screen == "playing" && state.mode != "online" && !tourSeen(context)) {
            delay(900)
            if (subDialog == SubDialog.NONE && !state.paused) openTour(true)
        }
    }

    // Native Android Back handling
    BackHandler {
        when {
            subDialog != SubDialog.NONE -> closeSub()
            state.screen == "playing" && state.paused -> engine.setPaused(false)
            state.screen == "playing" -> engine.setPaused(true)
            state.screen == "lobby" -> engine.mainMenu()
            else -> onExitApp()
        }
    }

    BillardTheme(location = state.location) {
        val p = LocalBillardPalette.current
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(p.bg),
        ) {
            // 1. Live 3D WebGL Billard Table (offline bundled in APK)
            GameCanvasHost(
                controller = engine,
                initialRoomCode = initialRoomCode,
                modifier = Modifier.fillMaxSize(),
            )

            // 2. Startup loading indicator / error fallback while 3D shaders initialize (< 1 s)
            if (!state.ready) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(p.bg)
                        .safeDrawingPadding()
                        .padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    val err = state.bootError
                    if (err != null) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                        ) {
                            Text(err, color = p.ink, fontSize = 14.sp, textAlign = TextAlign.Center)
                            Button(
                                onClick = { engine.reload() },
                                colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = p.onAccent),
                            ) {
                                Text(if (de) "Erneut laden" else "Retry")
                            }
                        }
                    } else {
                        CircularProgressIndicator(color = p.accent)
                    }
                }
            }

            // 3. Native Jetpack Compose Start Menu / In-Game HUD / Overlays
            if (state.ready) {
                when (state.screen) {
                    "menu" -> StartMenuOverlay(
                        state = state,
                        onPreview = { kind, loc -> engine.preview(kind, loc) },
                        onPlay = { kind, mode, n0, n1, lvl, rules, loc, act, code ->
                            engine.startGame(kind, mode, n0, n1, lvl, rules, loc, act, code)
                        },
                        onOpenSettings = { subDialog = SubDialog.SETTINGS },
                        onOpenStealthSettings = { subDialog = SubDialog.STEALTH },
                        onOpenGuide = { subDialog = SubDialog.GUIDE },
                        onOpenAbout = { subDialog = SubDialog.ABOUT },
                    )

                    "playing" -> GameHudOverlay(
                        state = state,
                        onPause = { engine.setPaused(true) },
                        onCycleCam = { engine.cycleCamera() },
                        onToggleStealthLens = { engine.toggleStealthLens() },
                        onToggleReplay = { engine.toggleReplay() },
                        onAimTurn = { engine.aimTurn(it) },
                        onTouchLock = { engine.touchLock() },
                        onTouchPower = { engine.touchPower(it) },
                        onTouchFire = { engine.touchFire(it) },
                        cueBarLeft = cueBarLeft,
                        onTouchCancel = { engine.touchCancel() },
                        onSetSpin = { x, y -> engine.setSpin(x, y) },
                        onSetElev = { engine.setElevation(it) },
                        onResetSpin = { engine.resetSpin() },
                        onAction = { engine.action(it) },
                        onNominate = { engine.nominate(it) },
                        onHelp = { openTour(true) },
                        onHudTop = { engine.setHudTop(it) },
                    )
                }

                // Rule Decision Dialog (foul / free ball / snooker miss)
                if (state.screen == "playing" && !state.paused && state.decision != null) {
                    DecisionDialog(
                        de = de,
                        decision = state.decision!!,
                        onChoose = { engine.chooseOption(it) },
                    )
                }

                // Online Lobby Dialog
                if (state.screen == "lobby" && state.lobby != null) {
                    LobbyDialog(
                        de = de,
                        lobby = state.lobby!!,
                        onCancel = { engine.mainMenu() },
                    )
                }

                // Game Over Dialog
                if (state.screen == "over" && state.over != null) {
                    GameOverDialog(
                        de = de,
                        over = state.over!!,
                        onAgain = { engine.restart() },
                        onMainMenu = { engine.mainMenu() },
                    )
                }

                // Pause Dialog
                if (state.screen == "playing" && state.paused && subDialog == SubDialog.NONE) {
                    PauseDialog(
                        de = de,
                        isOnline = state.mode == "online",
                        onResume = { engine.setPaused(false) },
                        onSettings = { subDialog = SubDialog.SETTINGS },
                        onStealthSettings = { subDialog = SubDialog.STEALTH },
                        onControls = { openTour(false) },
                        onRestart = { engine.restart() },
                        onMainMenu = { engine.mainMenu() },
                    )
                }

                // Sub-dialogs (Settings / Stealth / Guide / About)
                when (subDialog) {
                    SubDialog.SETTINGS -> SettingsDialog(
                        settings = state.settings,
                        onApply = { engine.applySettings(it) },
                        onClose = { subDialog = SubDialog.NONE },
                        cueBarLeft = cueBarLeft,
                        onCueBarLeft = {
                            cueBarLeft = it
                            prefs.edit().putBoolean("cue_bar_left", it).apply()
                        },
                    )
                    SubDialog.STEALTH -> StealthSettingsDialog(
                        de = de,
                        stealth = state.stealth,
                        onApply = { m, s -> engine.applyStealth(m, s) },
                        onClose = { subDialog = SubDialog.NONE },
                    )
                    SubDialog.GUIDE -> GuideDialog(de = de, onClose = { subDialog = SubDialog.NONE }, onTour = { openTour(false) })
                    SubDialog.ABOUT -> AboutDialog(de = de, onClose = { subDialog = SubDialog.NONE })
                    SubDialog.TOUR -> ControlsTourDialog(de = de, onClose = { closeSub() })
                    SubDialog.NONE -> Unit
                }
            }

            // 4. Native Self-Update Banner (bottom)
            if (pendingUpdate != null) {
                UpdateBannerCard(
                    manifest = pendingUpdate,
                    statusText = updateStatus,
                    busy = updateBusy,
                    onUpdate = onStartUpdate,
                    onLater = onDismissUpdate,
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .safeDrawingPadding(),
                )
            }
        }
    }
}
