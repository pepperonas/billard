package io.celox.billard.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.celox.billard.ui.theme.LocalBillardPalette
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** Width of the cue bar's touch area. */
val CUE_BAR_WIDTH = 56.dp

/** The smallest abort zone (also the grip a pull must start on). */
private val MIN_ZONE = 40.dp

/**
 * The cue bar: grab the cue at the top (the grip, which is also the abort zone), pull down = power, let go = strike
 * with the pull the finger is on now. Let go inside the marked zone = cancel. A touch further down does nothing.
 * Geometry: [CueBarMath]. The caller places it (full height between the HUD rows, at one side).
 */
@Composable
fun CueBar(
    de: Boolean,
    left: Boolean,
    onLock: () -> Unit,
    onPower: (Float) -> Unit,
    onFire: (Float) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val minZonePx = with(density) { MIN_ZONE.toPx() }
    var barPx by remember { mutableFloatStateOf(0f) }
    var fingerY by remember { mutableStateOf<Float?>(null) }
    var ratio by remember { mutableStateOf<Float?>(null) }
    val lock = rememberUpdatedState(onLock)
    val power = rememberUpdatedState(onPower)
    val fire = rememberUpdatedState(onFire)
    val cancel = rememberUpdatedState(onCancel)
    val pulling = fingerY != null
    val zonePx = CueBarMath.zonePx(barPx, minZonePx)

    // Taken away mid-pull (the turn changed, a dialog opened): nothing may strike later.
    DisposableEffect(Unit) {
        onDispose { if (fingerY != null) cancel.value() }
    }

    Box(modifier) {
        Box(
            Modifier
                .fillMaxHeight()
                .width(CUE_BAR_WIDTH)
                .align(if (left) Alignment.TopStart else Alignment.TopEnd)
                .onSizeChanged { barPx = it.height.toFloat() }
                // The bar runs along the screen edge: a pull must never turn into Android's back gesture.
                .systemGestureExclusion()
                .semantics { contentDescription = if (de) "Queue: oben anfassen und nach unten ziehen, loslassen stößt" else "Cue: grab at the top, pull down, let go to strike" }
                .pointerInput(barPx, minZonePx) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = true)
                        val zone = CueBarMath.zonePx(barPx, minZonePx)
                        if (barPx <= zone || !CueBarMath.onGrip(down.position.y, zone)) return@awaitEachGesture
                        down.consume()
                        lock.value()
                        fingerY = down.position.y
                        ratio = null
                        var last: Float? = null
                        var released = false
                        try {
                            while (true) {
                                val event = awaitPointerEvent()
                                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                                change.consume()
                                val y = change.position.y
                                val r = CueBarMath.ratioAt(y, barPx, zone)
                                fingerY = y
                                ratio = r
                                if (CueBarMath.ticks(r) != CueBarMath.ticks(last)) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                last = r
                                if (!change.pressed) {
                                    released = true
                                    if (r != null) fire.value(r) else cancel.value()
                                    break
                                }
                                power.value(r ?: 0f)
                            }
                        } finally {
                            if (!released) cancel.value()
                            fingerY = null
                            ratio = null
                        }
                    }
                },
        ) {
            Canvas(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 2.dp).clip(RoundedCornerShape(50))) {
                val w = size.width
                val h = size.height
                val z = CueBarMath.zonePx(h, minZonePx).coerceAtMost(h)
                val corner = CornerRadius(w / 2, w / 2)
                // track
                drawRoundRect(Color(0xB8100D0B), size = Size(w, h), cornerRadius = corner)
                // abort zone / grip
                val inZone = pulling && ratio == null
                drawRoundRect(
                    if (inZone) p.accent.copy(alpha = .55f) else p.accent.copy(alpha = .22f),
                    size = Size(w, z),
                    cornerRadius = corner,
                )
                // filled power
                val tipY = (fingerY ?: (z / 2)).coerceIn(z / 2, h)
                if (ratio != null) drawRect(p.accent.copy(alpha = .28f), topLeft = Offset(0f, z), size = Size(w, tipY - z))
                // the cue: tip at the finger, shaft running down
                val cx = w / 2
                val shaft = w * .34f
                drawLine(Color(0xFFE8C48A), Offset(cx, tipY + shaft), Offset(cx, h + 400f), strokeWidth = shaft, cap = StrokeCap.Round)
                drawLine(Color(0xFF6B3A1E), Offset(cx, tipY + h * .55f), Offset(cx, h + 400f), strokeWidth = shaft * 1.15f, cap = StrokeCap.Round)
                drawLine(Color(0xFFF4F0E6), Offset(cx, tipY + shaft * .2f), Offset(cx, tipY + shaft * 1.1f), strokeWidth = shaft * .9f)
                drawCircle(Color(0xFF3C82C8), radius = shaft * .5f, center = Offset(cx, tipY))
            }
        }
        // live readout beside the finger (towards the table)
        val y = fingerY
        if (y != null) {
            val text = when (val r = ratio) {
                null -> if (de) "Loslassen = abbrechen" else "Release = cancel"
                else -> "${(r * 100).roundToInt()} %"
            }
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = if (ratio == null) p.panel else p.accent,
                modifier = Modifier
                    .align(if (left) Alignment.TopStart else Alignment.TopEnd)
                    .offset { IntOffset(0, (y - 22.dp.toPx()).roundToInt().coerceAtLeast(0)) }
                    .padding(start = if (left) CUE_BAR_WIDTH + 6.dp else 0.dp, end = if (left) 0.dp else CUE_BAR_WIDTH + 6.dp),
            ) {
                Text(
                    text,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    color = if (ratio == null) p.ink else p.onAccent,
                    fontSize = if (ratio == null) 13.sp else 22.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

/**
 * The fine wheel: a ribbed strip; a sideways drag turns the aim a tenth as fast as the same drag on the table
 * ([CueBarMath.wheelTurn]). Always visible while aiming, no mode to switch.
 */
@Composable
fun FineWheel(de: Boolean, onTurn: (Float) -> Unit, modifier: Modifier = Modifier) {
    val p = LocalBillardPalette.current
    val density = LocalDensity.current
    var shift by remember { mutableFloatStateOf(0f) }
    val turn = rememberUpdatedState(onTurn)
    Box(
        modifier
            .height(44.dp)
            .clip(RoundedCornerShape(22.dp))
            .background(Color(0xB8100D0B))
            .semantics { contentDescription = if (de) "Feinzielen" else "Fine aim" }
            .pointerInput(Unit) {
                detectHorizontalDragGestures { change, dx ->
                    change.consume()
                    shift += dx
                    turn.value(CueBarMath.wheelTurn(with(density) { dx.toDp().value }))
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.fillMaxSize().padding(vertical = 9.dp)) {
            val step = 9.dp.toPx()
            var x = ((shift % step) + step) % step
            while (x < size.width) {
                val edge = minOf(x, size.width - x) / (size.width / 2)
                drawLine(p.ink.copy(alpha = .15f + .45f * edge), Offset(x, 0f), Offset(x, size.height), strokeWidth = 2.dp.toPx(), cap = StrokeCap.Round)
                x += step
            }
        }
        Surface(shape = RoundedCornerShape(10.dp), color = Color(0xE6100D0B)) {
            Text(
                if (de) "‹  fein  ›" else "‹  fine  ›",
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                color = p.ink,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

/** The controls tour's touch practice: a little table, the real cue bar beside it. */
@Composable
fun NativeTouchPractice(de: Boolean, instructions: String, modifier: Modifier = Modifier) {
    val p = LocalBillardPalette.current
    val scope = rememberCoroutineScope()
    val ballTravel = remember { Animatable(0f) }
    var pull by remember { mutableFloatStateOf(0f) }
    var message by remember(instructions) { mutableStateOf(instructions) }
    var moving by remember { mutableStateOf(false) }
    Column(modifier.background(p.panel)) {
        Box(Modifier.weight(1f).fillMaxWidth().background(Color(0xFF116D71)).padding(8.dp)) {
            Canvas(Modifier.fillMaxSize()) {
                val center = Offset(size.width * .42f, size.height * .6f)
                val tip = center.copy(y = center.y + 16.dp.toPx() + pull * 36.dp.toPx())
                drawLine(Color(0xFFE4AD69), tip, tip.copy(y = size.height), strokeWidth = 6.dp.toPx())
                drawCircle(Color(0xFFF9F2DF), radius = 10.dp.toPx(), center = center.copy(y = center.y - ballTravel.value * size.height))
            }
            if (!moving) CueBar(
                de = de,
                left = false,
                onLock = {},
                onPower = { pull = it },
                onFire = { r ->
                    pull = 0f
                    moving = true
                    scope.launch {
                        ballTravel.animateTo(.12f + r * .4f, tween(580))
                        ballTravel.snapTo(0f)
                        moving = false
                        message = if (de) "Gut! Zum Abbrechen schiebst du den Queue nach oben ins markierte Feld."
                            else "Nice! To cancel, push the cue back up into the marked area."
                    }
                },
                onCancel = { pull = 0f },
                modifier = Modifier.align(Alignment.CenterEnd).fillMaxHeight(),
            )
        }
        Text(message, Modifier.fillMaxWidth().padding(9.dp), color = p.ink, fontSize = 12.sp, lineHeight = 16.sp)
    }
}
