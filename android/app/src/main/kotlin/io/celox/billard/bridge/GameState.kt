package io.celox.billard.bridge

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

data class PotBall(val id: Int, val colorHex: String, val stripe: Boolean, val dim: Boolean)

data class PlayerHud(
    val name: String,
    val score: String,
    val active: Boolean,
    val group: String,
    val pots: List<PotBall>,
)

data class SpinState(
    val x: Float = 0f,
    val y: Float = 0f,
    val elev: Float = 5f,
    val maxSpin: Float = 0.7f,
    val minElev: Float = 5f,
    val raised: Boolean = false,
)

data class ActionsState(
    val undo: Boolean = false,
    val rerack: Boolean = false,
    val replace: Boolean = false,
    val recall: Boolean = false,
)

data class NominateChip(val id: Int, val label: String, val colorHex: String, val chosen: Boolean)

data class DecisionOption(val id: String, val title: String, val help: String)
data class DecisionState(val prompt: String, val options: List<DecisionOption>)

data class OverRow(val name: String, val score: String, val win: Boolean)
data class OverState(val winner: String, val rows: List<OverRow>)

data class LobbyState(val code: String, val status: String, val shareUrl: String = "")
data class ShotClockState(val remaining: Int, val total: Int, val seat: Int, val warn: Boolean)
data class BannerState(val text: String, val kind: String, val seq: Int)

data class GameSettingsState(
    val lang: String = "de",
    val guides: String = "ghost",
    val sound: Boolean = true,
    val ambience: Boolean = true,
    val volume: Float = 0.8f,
    val quality: String = "auto",
    val location: String = "club",
    val eightRules: String = "wpa",
    val mode: String = "match",
    val aiLevel: Int = 2,
    val name0: String = "",
    val name1: String = "",
)

data class StealthState(
    val mode: String = "both",
    val strength: String = "subtle",
)

data class GameState(
    val ready: Boolean = false,
    val bootError: String? = null,
    val screen: String = "menu",
    val paused: Boolean = false,
    val kind: String = "8ball",
    val mode: String = "match",
    val location: String = "club",
    val phase: String = "aim",
    val training: Boolean = false,
    val midLabel: String = "",
    val camLabel: String = "Zielen",
    val camMode: String = "aim",
    val lens: String = "",
    val canReplay: Boolean = false,
    val replaying: Boolean = false,
    val canAim: Boolean = false,
    val fineAim: Boolean = false,
    val touchLocked: Boolean = false,
    val touchReady: Boolean = false,
    val spin: SpinState = SpinState(),
    val actions: ActionsState = ActionsState(),
    val prompt: String = "",
    val nominate: List<NominateChip> = emptyList(),
    val decision: DecisionState? = null,
    val banner: BannerState? = null,
    val players: List<PlayerHud> = emptyList(),
    val lobby: LobbyState? = null,
    val over: OverState? = null,
    val shotClock: ShotClockState? = null,
    val settings: GameSettingsState = GameSettingsState(),
    val stealth: StealthState = StealthState(),
)

/**
 * Bidirectional bridge between the native Jetpack Compose UI and the embedded offline 3D Billard engine.
 */
class GameEngineController {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val _state = MutableStateFlow(GameState())
    val state: StateFlow<GameState> = _state.asStateFlow()

    @Volatile
    private var webView: WebView? = null

    fun attach(view: WebView) {
        webView = view
    }

    fun detach() {
        webView = null
    }

    @JavascriptInterface
    fun onState(json: String) {
        val parsed = runCatching { parseGameState(json) }.getOrNull() ?: return
        _state.value = parsed.copy(bootError = null)
    }

    @JavascriptInterface
    fun onError(message: String) {
        reportError(message)
    }

    fun reportError(message: String) {
        _state.value = _state.value.copy(bootError = message)
    }

    fun reload() {
        _state.value = _state.value.copy(bootError = null, ready = false)
        mainHandler.post { webView?.reload() }
    }

    private fun eval(js: String) {
        mainHandler.post {
            webView?.evaluateJavascript(js, null)
        }
    }

    fun preview(kind: String, location: String) {
        eval("window.__billardNative&&window.__billardNative.preview(${JSONObject.quote(kind)},${JSONObject.quote(location)})")
    }

    fun startGame(
        kind: String,
        mode: String,
        name0: String,
        name1: String,
        level: Int,
        eightRules: String,
        location: String,
        onlineAction: String = "create",
        onlineCode: String = "",
    ) {
        val payload = JSONObject().apply {
            put("kind", kind)
            put("mode", mode)
            put("names", JSONArray().put(name0).put(name1))
            put("level", level)
            put("eightRules", eightRules)
            put("location", location)
            if (mode == "online") {
                put("onlineAction", onlineAction)
                put("onlineCode", onlineCode)
            }
        }
        eval("window.__billardNative&&window.__billardNative.startGame(${JSONObject.quote(payload.toString())})")
    }

    fun restart() = eval("window.__billardNative&&window.__billardNative.restart()")
    fun mainMenu() = eval("window.__billardNative&&window.__billardNative.mainMenu()")
    fun setPaused(paused: Boolean) = eval("window.__billardNative&&window.__billardNative.setPaused($paused)")
    fun setHudTop(fraction: Float) = eval("window.__billardNative&&window.__billardNative.setHudTop($fraction)")
    fun cycleCamera() = eval("window.__billardNative&&window.__billardNative.cycleCamera()")
    fun toggleFineAim() = eval("window.__billardNative&&window.__billardNative.toggleFineAim()")
    fun touchLock() = eval("window.__billardNative&&window.__billardNative.touchLock()")
    fun touchPower(ratio: Float) = eval("window.__billardNative&&window.__billardNative.touchPower($ratio)")
    /** Strikes with the pull the finger is on now (0..1, the cue bar), not the deepest one. */
    fun touchFire(ratio: Float) = eval("window.__billardNative&&window.__billardNative.touchFire($ratio)")
    /** Turns the aim by [angle] rad (the fine wheel). */
    fun aimTurn(angle: Float) = eval("window.__billardNative&&window.__billardNative.aimTurn($angle)")
    fun touchCancel() = eval("window.__billardNative&&window.__billardNative.touchCancel()")
    fun toggleReplay() = eval("window.__billardNative&&window.__billardNative.toggleReplay()")
    fun toggleStealthLens() = eval("window.__billardNative&&window.__billardNative.toggleStealthLens()")
    fun setSpin(x: Float, y: Float) = eval("window.__billardNative&&window.__billardNative.setSpin($x,$y)")
    fun setElevation(deg: Float) = eval("window.__billardNative&&window.__billardNative.setElevation($deg)")
    fun resetSpin() = eval("window.__billardNative&&window.__billardNative.resetSpin()")
    fun action(name: String) = eval("window.__billardNative&&window.__billardNative.action(${JSONObject.quote(name)})")
    fun nominate(id: Int) = eval("window.__billardNative&&window.__billardNative.nominate($id)")
    fun chooseOption(opt: String) = eval("window.__billardNative&&window.__billardNative.chooseOption(${JSONObject.quote(opt)})")

    fun applySettings(patch: Map<String, Any>) {
        val obj = JSONObject()
        for ((k, v) in patch) obj.put(k, v)
        eval("window.__billardNative&&window.__billardNative.applySettings(${JSONObject.quote(obj.toString())})")
    }

    fun applyStealth(mode: String, strength: String) {
        eval("window.__billardNative&&window.__billardNative.applyStealth(${JSONObject.quote(mode)},${JSONObject.quote(strength)})")
    }
}

internal fun parseGameState(json: String): GameState {
    val o = JSONObject(json)
    val spinObj = o.optJSONObject("spin")
    val actObj = o.optJSONObject("actions")
    val setObj = o.optJSONObject("settings")
    val stlObj = o.optJSONObject("stealth")

    val playersArr = o.optJSONArray("players")
    val players = buildList {
        if (playersArr != null) {
            for (i in 0 until playersArr.length()) {
                val p = playersArr.getJSONObject(i)
                val potsArr = p.optJSONArray("pots")
                val pots = buildList {
                    if (potsArr != null) {
                        for (j in 0 until potsArr.length()) {
                            val b = potsArr.getJSONObject(j)
                            add(PotBall(b.getInt("id"), b.getString("color"), b.optBoolean("stripe"), b.optBoolean("dim")))
                        }
                    }
                }
                add(PlayerHud(p.getString("name"), p.optString("score"), p.optBoolean("active"), p.optString("group"), pots))
            }
        }
    }

    val nomArr = o.optJSONArray("nominate")
    val nominate = buildList {
        if (nomArr != null) {
            for (i in 0 until nomArr.length()) {
                val n = nomArr.getJSONObject(i)
                add(NominateChip(n.getInt("id"), n.getString("label"), n.getString("color"), n.optBoolean("chosen")))
            }
        }
    }

    val decObj = o.optJSONObject("decision")
    val decision = decObj?.let { d ->
        val optsArr = d.optJSONArray("options")
        val opts = buildList {
            if (optsArr != null) {
                for (i in 0 until optsArr.length()) {
                    val x = optsArr.getJSONObject(i)
                    add(DecisionOption(x.getString("id"), x.getString("title"), x.optString("help")))
                }
            }
        }
        DecisionState(d.optString("prompt"), opts)
    }

    val overObj = o.optJSONObject("over")
    val over = overObj?.let { ov ->
        val rowsArr = ov.optJSONArray("rows")
        val rows = buildList {
            if (rowsArr != null) {
                for (i in 0 until rowsArr.length()) {
                    val r = rowsArr.getJSONObject(i)
                    add(OverRow(r.getString("name"), r.optString("score"), r.optBoolean("win")))
                }
            }
        }
        OverState(ov.optString("winner"), rows)
    }

    val lobbyObj = o.optJSONObject("lobby")
    val lobby = lobbyObj?.let { LobbyState(it.optString("code"), it.optString("status"), it.optString("shareUrl")) }

    val clkObj = o.optJSONObject("shotClock")
    val clock = clkObj?.let { ShotClockState(it.optInt("remaining"), it.optInt("total", 60), it.optInt("seat"), it.optBoolean("warn")) }

    val banObj = o.optJSONObject("banner")
    val banner = banObj?.let { BannerState(it.optString("text"), it.optString("kind", "note"), it.optInt("seq")) }

    val namesArr = setObj?.optJSONArray("names")
    val settings = if (setObj != null) {
        GameSettingsState(
            lang = setObj.optString("lang", "de"),
            guides = setObj.optString("guides", "ghost"),
            sound = setObj.optBoolean("sound", true),
            ambience = setObj.optBoolean("ambience", true),
            volume = setObj.optDouble("volume", 0.8).toFloat(),
            quality = setObj.optString("quality", "auto"),
            location = setObj.optString("location", "club"),
            eightRules = setObj.optString("eightRules", "wpa"),
            mode = setObj.optString("mode", "match"),
            aiLevel = setObj.optInt("aiLevel", 2),
            name0 = namesArr?.optString(0, "") ?: "",
            name1 = namesArr?.optString(1, "") ?: "",
        )
    } else GameSettingsState()

    val stealth = if (stlObj != null) {
        StealthState(stlObj.optString("mode", "both"), stlObj.optString("strength", "subtle"))
    } else StealthState()

    return GameState(
        ready = o.optBoolean("ready", false),
        screen = o.optString("screen", "menu"),
        paused = o.optBoolean("paused", false),
        kind = o.optString("kind", "8ball"),
        mode = o.optString("mode", "match"),
        location = o.optString("location", "club"),
        phase = o.optString("phase", "aim"),
        training = o.optBoolean("training", false),
        midLabel = o.optString("midLabel", ""),
        camLabel = o.optString("camLabel", ""),
        camMode = o.optString("camMode", "aim"),
        lens = o.optString("lens", ""),
        canReplay = o.optBoolean("canReplay", false),
        replaying = o.optBoolean("replaying", false),
        canAim = o.optBoolean("canAim", false),
        fineAim = o.optBoolean("fineAim", false),
        touchLocked = o.optBoolean("touchLocked", false),
        touchReady = o.optBoolean("touchReady", false),
        spin = if (spinObj != null) SpinState(
            x = spinObj.optDouble("x", 0.0).toFloat(),
            y = spinObj.optDouble("y", 0.0).toFloat(),
            elev = spinObj.optDouble("elev", 5.0).toFloat(),
            maxSpin = spinObj.optDouble("maxSpin", 0.7).toFloat(),
            minElev = spinObj.optDouble("minElev", 5.0).toFloat(),
            raised = spinObj.optBoolean("raised", false),
        ) else SpinState(),
        actions = if (actObj != null) ActionsState(
            undo = actObj.optBoolean("undo"),
            rerack = actObj.optBoolean("rerack"),
            replace = actObj.optBoolean("replace"),
            recall = actObj.optBoolean("recall"),
        ) else ActionsState(),
        prompt = o.optString("prompt", ""),
        nominate = nominate,
        decision = decision,
        banner = banner,
        players = players,
        lobby = lobby,
        over = over,
        shotClock = clock,
        settings = settings,
        stealth = stealth,
    )
}
