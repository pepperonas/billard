package io.celox.billard.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.celox.billard.ui.theme.LocalBillardPalette
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** A stroke is armed by a fresh tap only after the adjustment finger is lifted. */
@Composable
fun BoxScope.TouchStrokeControls(
    de: Boolean,
    compact: Boolean,
    fineAim: Boolean,
    canStrike: Boolean,
    onFineAim: () -> Unit,
    onLock: () -> Unit,
    onPower: (Float) -> Unit,
    onFire: () -> Unit,
    onCancel: () -> Unit,
    practice: Boolean = false,
) {
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("billard", 0) }
    var mirrored by remember { mutableStateOf(prefs.getBoolean("touch_right", false)) }
    var oneHand by remember { mutableStateOf(prefs.getBoolean("touch_one_hand", false)) }
    var menu by remember { mutableStateOf(false) }
    var locked by remember { mutableStateOf(false) }
    var adjusting by remember { mutableStateOf(false) }
    var power by remember { mutableFloatStateOf(0f) }
    val start = rememberUpdatedState(onLock)
    val adjust = rememberUpdatedState(onPower)
    val cancel = rememberUpdatedState(onCancel)
    val fine = rememberUpdatedState(fineAim)
    val haptic = LocalHapticFeedback.current
    val p = LocalBillardPalette.current

    fun lock() {
        locked = true
        start.value()
        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    }

    fun clear() {
        val wasLocked = locked
        locked = false
        adjusting = false
        power = 0f
        if (wasLocked) cancel.value()
    }

    DisposableEffect(Unit) { onDispose { clear() } }

    val railSide = if (mirrored) Alignment.CenterEnd else Alignment.CenterStart
    val holdSide = if (mirrored) Alignment.CenterStart else Alignment.CenterEnd
    val controlsOffset = if (practice) 0.dp else if (compact) 26.dp else 82.dp
    val trackHeight = if (practice) 82.dp else if (compact) 112.dp else 168.dp
    val holdText = when {
        !oneHand -> if (de) "Halten" else "Hold"
        locked -> if (de) "Abbrechen" else "Cancel"
        else -> if (de) "Fixieren" else "Lock"
    }
    val holdInput = if (oneHand) {
        Modifier.clickable(role = Role.Button) { if (locked) clear() else lock() }
    } else {
        Modifier.pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown()
                down.consume()
                lock()
                try {
                    do {
                        val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                        change.consume()
                    } while (change.pressed)
                } finally {
                    clear()
                }
            }
        }
    }
    Surface(
        modifier = Modifier.align(holdSide).offset(y = controlsOffset + if (practice || compact) 4.dp else 60.dp)
            .clip(RoundedCornerShape(12.dp)).then(holdInput),
        color = if (locked) p.accent else p.panel,
        shape = RoundedCornerShape(12.dp),
    ) {
        Box(Modifier.width(72.dp).height(44.dp), contentAlignment = Alignment.Center) {
            Text(holdText, color = if (locked) p.onAccent else p.ink, fontSize = 11.sp, fontWeight = FontWeight.Bold)
        }
    }

    Row(
        modifier = Modifier.align(railSide).offset(y = controlsOffset),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        val strike: @Composable () -> Unit = {
            if (locked && !adjusting && canStrike) {
                Surface(
                    modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) {
                        if (locked && !adjusting && canStrike) {
                            locked = false
                            power = 0f
                            onFire()
                        }
                    },
                    color = p.accent,
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Box(Modifier.width(64.dp).height(44.dp), contentAlignment = Alignment.Center) {
                        Text(if (de) "Stoßen" else "Strike", color = p.onAccent, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        if (mirrored) strike()
        Surface(shape = RoundedCornerShape(20.dp), color = p.panel) {
            Column(
                Modifier.width(62.dp).padding(5.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box(
                    Modifier.size(44.dp, 32.dp).clip(CircleShape)
                        .background(if (fineAim) p.accent.copy(alpha = .2f) else p.panelElevated)
                        .clickable(role = Role.Button, onClick = onFineAim)
                        .semantics { contentDescription = if (de) "Fein zielen" else "Fine aim" },
                    contentAlignment = Alignment.Center,
                ) {
                    Text("⊙", color = if (fineAim) p.accent else p.ink, fontSize = 18.sp)
                }
                Text("${(power * 100).roundToInt()}%", color = if (locked) p.accent else p.inkMute, fontSize = 11.sp)
                Box(
                    Modifier.width(52.dp).height(trackHeight)
                        .semantics { contentDescription = if (de) "Kraftregler" else "Power slider" }
                        .pointerInput(mirrored) {
                        val fineDistance = 36.dp.toPx()
                        val ultraDistance = 96.dp.toPx()
                        awaitEachGesture {
                            val down = awaitFirstDown()
                            if (!locked) return@awaitEachGesture
                            down.consume()
                            adjusting = true
                            var released = false
                            try {
                                while (locked) {
                                    val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                                    if (change.changedToUp()) {
                                        change.consume()
                                        released = true
                                        break
                                    }
                                    if (change.isConsumed || !change.pressed) break
                                    val dx = (change.position.x - down.position.x) * if (mirrored) -1 else 1
                                    val scale = when {
                                        dx >= ultraDistance -> .1f
                                        dx >= fineDistance || fine.value -> .25f
                                        else -> 1f
                                    }
                                    val delta = change.positionChange().y / size.height * scale * 1.1f
                                    change.consume()
                                    val next = (power + minOf(power, .1f) + delta).coerceIn(0f, 1.1f)
                                    power = if (next < .2f) next / 2 else next - .1f
                                    adjust.value(power)
                                }
                            } finally {
                                adjusting = false
                                if (!released && locked) clear()
                            }
                        }
                    },
                    contentAlignment = Alignment.TopCenter,
                ) {
                    Box(Modifier.width(16.dp).fillMaxHeight().clip(CircleShape).background(p.ink.copy(alpha = .12f))) {
                        Box(Modifier.width(16.dp).fillMaxHeight(power).background(p.accent.copy(alpha = .5f)))
                    }
                    Box(Modifier.offset(y = (trackHeight - 10.dp) * power).size(27.dp, 10.dp).clip(CircleShape).background(p.accent))
                }
                Box {
                    Box(
                        Modifier.size(44.dp, 32.dp).clip(CircleShape).clickable(role = Role.Button) {
                            clear()
                            menu = true
                        }.semantics { contentDescription = if (de) "Touch-Steuerung" else "Touch controls" },
                        contentAlignment = Alignment.Center,
                    ) { Text("⋯", color = p.ink, fontSize = 18.sp) }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        val sideLabel = when {
                            mirrored -> if (de) "Regler nach links" else "Move slider left"
                            else -> if (de) "Regler nach rechts" else "Move slider right"
                        }
                        val modeLabel = when {
                            oneHand -> if (de) "Zwei-Finger-Modus" else "Two-finger mode"
                            else -> if (de) "Einhand-Modus" else "One-hand mode"
                        }
                        DropdownMenuItem(
                            text = { Text(sideLabel) },
                            onClick = {
                                mirrored = !mirrored
                                prefs.edit().putBoolean("touch_right", mirrored).apply()
                                menu = false
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(modeLabel) },
                            onClick = {
                                oneHand = !oneHand
                                prefs.edit().putBoolean("touch_one_hand", oneHand).apply()
                                menu = false
                            },
                        )
                    }
                }
            }
        }
        if (!mirrored) strike()
    }
}


@Composable
fun NativeTouchPractice(de: Boolean, instructions: String, modifier: Modifier = Modifier) {
    val p = LocalBillardPalette.current
    val scope = rememberCoroutineScope()
    val ballTravel = remember { Animatable(0f) }
    var pull by remember { mutableFloatStateOf(0f) }
    var message by remember(instructions) { mutableStateOf(instructions) }
    var hasStruck by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var fine by remember { mutableStateOf(false) }
    Column(modifier.background(p.panel)) {
        Box(Modifier.weight(1f).fillMaxWidth().background(Color(0xFF116D71)).padding(8.dp)) {
            Canvas(Modifier.fillMaxSize()) {
                val center = Offset(size.width / 2f, size.height * .6f)
                val tip = center.copy(y = center.y + 16.dp.toPx() + pull * 36.dp.toPx())
                drawLine(Color(0xFFE4AD69), tip, tip.copy(y = size.height), strokeWidth = 6.dp.toPx())
                drawCircle(Color(0xFFF9F2DF), radius = 10.dp.toPx(), center = center.copy(y = center.y - ballTravel.value * size.height))
            }
            if (!moving) TouchStrokeControls(
                de = de,
                compact = true,
                fineAim = fine,
                canStrike = pull >= .03f,
                onFineAim = { fine = !fine },
                onLock = {},
                onPower = { pull = it },
                onFire = {
                    val distance = .12f + pull * .4f
                    pull = 0f
                    moving = true
                    scope.launch {
                        ballTravel.animateTo(distance, tween(580))
                        ballTravel.snapTo(0f)
                        moving = false
                        hasStruck = true
                        message = if (de) "Gut! Zieh erneut Kraft auf und heb den Haltefinger zuerst ab."
                            else "Nice! Set the power again, then lift the holding finger first."
                    }
                },
                onCancel = {
                    if (hasStruck && pull >= .03f) message = if (de) "Abgebrochen. Du kannst jetzt erneut üben."
                        else "Cancelled. You can try again now."
                    pull = 0f
                },
                practice = true,
            )
        }
        Text(message, Modifier.fillMaxWidth().padding(9.dp), color = p.ink, fontSize = 12.sp, lineHeight = 16.sp)
    }
}
