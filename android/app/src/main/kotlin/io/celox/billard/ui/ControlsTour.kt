package io.celox.billard.ui

import android.content.Context
import android.net.Uri
import android.view.ViewGroup
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import io.celox.billard.ui.theme.LocalBillardPalette

/** The steps of the controls help: the same clips as the web game (assets/game/help/<device>-<step>.mp4). */
private val STEPS = listOf("aim", "strike", "spin", "camera", "place")
private val DEVICES = listOf("touch", "pad")

private const val PREFS = "billard"
private const val TOUR_SEEN = "tour_seen"

fun tourSeen(context: Context): Boolean =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(TOUR_SEEN, false)

fun markTourSeen(context: Context) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(TOUR_SEEN, true).apply()
}

private data class StepWords(val title: String, val text: String)

private fun words(de: Boolean, device: String, step: String): StepWords = when (device) {
    "pad" -> when (step) {
        "aim" -> if (de) StepWords("Zielen", "Den linken Stick nach links oder rechts drücken. LB (L1) gedrückt halten zielt ganz fein.")
        else StepWords("Aim", "Push the left stick left or right. Hold LB (L1) for fine aiming.")
        "strike" -> if (de) StepWords("Stoßen", "Den rechten Stick nach unten ziehen stellt die Kraft ein. Dann A (✕) kurz drücken, und die Kugel rollt.")
        else StepWords("Strike", "Pull the right stick down to set the power. Then tap A (✕) and the ball rolls.")
        "spin" -> if (de) StepWords("Effet und Neigung", "RB (R1) halten und den rechten Stick bewegen: Effet. RT/LT (R2/L2) heben und senken den Queue, B (○) stellt zurück.")
        else StepWords("Spin and cue angle", "Hold RB (R1) and move the right stick: spin. RT/LT (R2/L2) raise and lower the cue, B (○) resets.")
        "camera" -> if (de) StepWords("Kamera und Zoom", "Back (Share) wechselt die Kamera, das Steuerkreuz ↑ ↓ zoomt. Menu (Options) öffnet das Menü.")
        else StepWords("Camera and zoom", "Back (Share) changes the camera, the D-pad ↑ ↓ zooms. Menu (Options) opens the menu.")
        else -> if (de) StepWords("Kugel setzen", "Nach einem Foul schiebst du die weiße Kugel mit dem linken Stick und legst sie mit A (✕) hin. Taschen wählst du mit dem Steuerkreuz und A (✕).")
        else StepWords("Place the ball", "After a foul, move the white ball with the left stick and put it down with A (✕). Choose pockets with the D-pad and A (✕).")
    }
    else -> when (step) {
        "aim" -> if (de) StepWords("Zielen", "Mit dem Finger über den Tisch wischen. Die weiße Linie zeigt, wohin die Kugel rollt. Mit dem Fadenkreuz (oder zwei Fingern) zielst du ganz fein.")
        else StepWords("Aim", "Swipe across the table with one finger. The white line shows where the ball will go. Tap the crosshair (or use two fingers) for fine aiming.")
        "strike" -> if (de) StepWords("Stoßen", "Einen Finger auf „Halten“ lassen. Mit dem zweiten den Kraftregler nach unten ziehen und abheben. Dann mit diesem Finger auf „Stoßen“ tippen. Den Haltefinger abheben bricht ab.")
        else StepWords("Strike", "Keep one finger on Hold. Pull the power slider down with a second finger and lift it. Then tap Strike with that finger. Lift the holding finger to cancel.")
        "spin" -> if (de) StepWords("Effet und Neigung", "Unten rechts die kleine weiße Kugel antippen und den roten Punkt verschieben. Der Schieber daneben hebt den Queue an. Musst du am Anfang nicht benutzen.")
        else StepWords("Spin and cue angle", "Tap the small white ball at the bottom right and move the red dot. The slider next to it raises the cue. You don’t need this at first.")
        "camera" -> if (de) StepWords("Kamera und Zoom", "Oben rechts die Kamera antippen, um die Ansicht zu wechseln. Zwei Finger auseinanderziehen zum Vergrößern, zusammenschieben zum Verkleinern.")
        else StepWords("Camera and zoom", "Tap the camera at the top right to change the view. Spread two fingers to zoom in, pinch to zoom out.")
        else -> if (de) StepWords("Kugel setzen", "Nach einem Foul darfst du die weiße Kugel hinlegen: antippen oder mit dem Finger dorthin ziehen. Beim 8-Ball tippst du am Ende die Tasche für die Acht an.")
        else StepWords("Place the ball", "After a foul you may put the white ball down: tap or drag it where you want it. In 8-ball you tap the pocket for the eight.")
    }
}

/**
 * „So spielst du“ in the native app: the recorded gameplay clips (bundled in the APK) with one plain sentence per
 * step, tabs for touch and controller. Opens from the ⓘ button, the pause menu, the guide, and once on the first game.
 */
@Composable
fun ControlsTourDialog(
    de: Boolean,
    startDevice: String = "touch",
    onClose: () -> Unit,
) {
    val p = LocalBillardPalette.current
    val context = LocalContext.current
    var device by remember { mutableStateOf(if (startDevice in DEVICES) startDevice else "touch") }
    var step by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { markTourSeen(context) }

    val player = remember(context) {
        ExoPlayer.Builder(context).build().apply {
            repeatMode = Player.REPEAT_MODE_ONE
            volume = 0f
            playWhenReady = true
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    LaunchedEffect(device, step, de) {
        val suffix = if (de && device == "touch" && STEPS[step] == "strike") "-de" else ""
        player.setMediaItem(MediaItem.fromUri(Uri.parse("asset:///game/help/$device-${STEPS[step]}$suffix.mp4")))
        player.prepare()
        player.play()
    }
    val w = words(de, device, STEPS[step])
    val canPractice = device == "touch" && STEPS[step] == "strike"
    var practicing by remember(device, step) { mutableStateOf(false) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xB3040608))
            .clickable(onClick = onClose)
            .safeDrawingPadding()
            .padding(14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier
                .widthIn(max = 520.dp)
                .fillMaxWidth()
                .clickable(enabled = false) {},
            shape = RoundedCornerShape(24.dp),
            color = p.panelElevated,
            border = BorderStroke(1.dp, p.lineAccent),
            shadowElevation = 20.dp,
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    text = if (de) "So spielst du" else "How to play",
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 24.sp,
                    color = p.ink,
                )
                SegmentedRow(
                    options = listOf("touch" to "Touch", "pad" to "Controller"),
                    selected = device,
                    onSelect = {
                        device = it
                        step = 0
                    },
                )
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(Color(0xFF050505))
                        .border(1.dp, p.lineAccent, RoundedCornerShape(16.dp))
                        .then(
                            when {
                                practicing -> Modifier.height(300.dp)
                                device == "touch" -> Modifier.heightIn(max = 340.dp).aspectRatio(360f / 702f)
                                else -> Modifier.aspectRatio(16f / 10f)
                            },
                        ),
                ) {
                    if (practicing) {
                        NativeTouchPractice(de = de, instructions = w.text, modifier = Modifier.fillMaxSize())
                    } else {
                        AndroidView(
                            factory = { ctx ->
                                PlayerView(ctx).apply {
                                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                                    useController = false
                                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                                    setShutterBackgroundColor(android.graphics.Color.parseColor("#050505"))
                                    this.player = player
                                }
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                }
                if (canPractice) {
                    OutlinedButton(onClick = {
                        practicing = !practicing
                        if (practicing) player.pause() else player.play()
                    }) {
                        Text(if (practicing) {
                            if (de) "Video ansehen" else "Watch video"
                        } else {
                            if (de) "Stoß üben" else "Practice the shot"
                        })
                    }
                }
                Text(
                    text = if (de) "SCHRITT ${step + 1} VON ${STEPS.size}" else "STEP ${step + 1} OF ${STEPS.size}",
                    color = p.inkMute,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.6.sp,
                )
                Text(w.title, color = p.accent, fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 21.sp)
                if (!practicing) Text(w.text, color = p.ink, fontSize = 15.5.sp, lineHeight = 22.sp, textAlign = TextAlign.Center)
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    STEPS.forEachIndexed { i, _ ->
                        Box(
                            modifier = Modifier
                                .size(30.dp)
                                .clip(CircleShape)
                                .clickable { step = i },
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(if (i == step) 12.dp else 9.dp)
                                    .clip(CircleShape)
                                    .background(if (i == step) p.accent else Color(0x40F1ECE2)),
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(
                        onClick = { if (step > 0) step-- },
                        enabled = step > 0,
                        modifier = Modifier.weight(1f).height(48.dp),
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, p.line),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = p.ink),
                    ) { Text(if (de) "Zurück" else "Back", fontSize = 15.sp, fontWeight = FontWeight.SemiBold) }
                    Button(
                        onClick = { if (step < STEPS.lastIndex) step++ else onClose() },
                        modifier = Modifier.weight(1f).height(48.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = p.onAccent),
                    ) {
                        Text(
                            text = if (step < STEPS.lastIndex) (if (de) "Weiter" else "Next") else (if (de) "Los geht’s" else "Let’s play"),
                            fontSize = 15.5.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
        }
    }
}
