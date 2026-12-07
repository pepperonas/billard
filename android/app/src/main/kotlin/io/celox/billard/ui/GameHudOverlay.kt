package io.celox.billard.ui

import android.content.res.Configuration
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.celox.billard.bridge.GameState
import io.celox.billard.bridge.PlayerHud
import io.celox.billard.bridge.PotBall
import io.celox.billard.bridge.SpinState
import io.celox.billard.ui.theme.LocalBillardPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * 100 % native Jetpack Compose smartphone HUD floating over the 3D table.
 * Auto-adapts to portrait & landscape and respects display cutouts (`safeDrawingPadding`).
 */
@Composable
fun GameHudOverlay(
    state: GameState,
    onPause: () -> Unit,
    onCycleCam: () -> Unit,
    onToggleStealthLens: () -> Unit,
    onToggleReplay: () -> Unit,
    onToggleFineAim: () -> Unit,
    onBeginPower: () -> Unit,
    onMovePower: (Float) -> Unit,
    onReleasePower: (Boolean) -> Unit,
    onSetSpin: (Float, Float) -> Unit,
    onSetElev: (Float) -> Unit,
    onResetSpin: () -> Unit,
    onAction: (String) -> Unit,
    onNominate: (Int) -> Unit,
    onHelp: () -> Unit = {},
) {
    val p = LocalBillardPalette.current
    val de = state.settings.lang != "en"
    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE

    Box(
        modifier = Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            .padding(horizontal = 8.dp, vertical = 6.dp),
    ) {
        // --- TOP HUD: Menu | Scoreboard | Replay + Camera ---
        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (isLandscape) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    HudIconButton(onClick = onPause) {
                        Icon(Icons.Rounded.Menu, contentDescription = "Menu", tint = p.ink, modifier = Modifier.size(20.dp))
                    }
                    ScoreboardCard(
                        state = state,
                        compact = true,
                        modifier = Modifier
                            .weight(1f, fill = false)
                            .padding(horizontal = 8.dp)
                            .widthIn(max = 460.dp),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (state.canReplay) {
                            HudIconButton(onClick = onToggleReplay) {
                                Icon(Icons.Rounded.Replay, contentDescription = "Replay", tint = if (state.replaying) p.accent else p.ink, modifier = Modifier.size(19.dp))
                            }
                        }
                        HudIconButton(onClick = onHelp) {
                            Icon(Icons.Outlined.Info, contentDescription = if (de) "Hilfe" else "Help", tint = p.ink, modifier = Modifier.size(21.dp))
                        }
                        CameraPillButton(
                            label = state.camLabel,
                            lens = state.lens,
                            onTap = onCycleCam,
                            onHold3s = onToggleStealthLens,
                        )
                    }
                }
            } else {
                // Portrait: compact top row (Menu + Replay/Camera) + ultra-slim full-width Scoreboard
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    HudIconButton(onClick = onPause) {
                        Icon(Icons.Rounded.Menu, contentDescription = "Menu", tint = p.ink, modifier = Modifier.size(20.dp))
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (state.canReplay) {
                            HudIconButton(onClick = onToggleReplay) {
                                Icon(Icons.Rounded.Replay, contentDescription = "Replay", tint = if (state.replaying) p.accent else p.ink, modifier = Modifier.size(19.dp))
                            }
                        }
                        HudIconButton(onClick = onHelp) {
                            Icon(Icons.Outlined.Info, contentDescription = if (de) "Hilfe" else "Help", tint = p.ink, modifier = Modifier.size(21.dp))
                        }
                        CameraPillButton(
                            label = state.camLabel,
                            lens = state.lens,
                            onTap = onCycleCam,
                            onHold3s = onToggleStealthLens,
                        )
                    }
                }
                ScoreboardCard(
                    state = state,
                    compact = false,
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            // Online shot clock pill
            state.shotClock?.let { clk ->
                Surface(
                    shape = CircleShape,
                    color = p.panel,
                    border = BorderStroke(1.dp, if (clk.warn) p.foul else p.lineAccent),
                ) {
                    Text(
                        text = "${clk.remaining} s",
                        color = if (clk.warn) p.foul else p.accent,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 3.dp),
                    )
                }
            }

            // Prompt & Snooker nomination bar
            if (state.prompt.isNotBlank() || state.nominate.isNotEmpty()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = p.panel,
                    border = BorderStroke(1.dp, p.lineAccent),
                    modifier = Modifier.widthIn(max = 420.dp),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (state.prompt.isNotBlank()) {
                            Text(
                                text = state.prompt,
                                color = p.ink,
                                fontSize = if (isLandscape) 11.5.sp else 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                textAlign = TextAlign.Center,
                            )
                        }
                        if (state.nominate.isNotEmpty()) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                for (chip in state.nominate) {
                                    Surface(
                                        shape = CircleShape,
                                        color = if (chip.chosen) p.accent else Color(0x18FFFFFF),
                                        border = BorderStroke(1.dp, if (chip.chosen) p.accent else p.line),
                                        modifier = Modifier.clickable { onNominate(chip.id) },
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(12.dp)
                                                    .clip(CircleShape)
                                                    .background(parseHex(chip.colorHex)),
                                            )
                                            Text(
                                                text = chip.label,
                                                color = if (chip.chosen) p.onAccent else p.ink,
                                                fontSize = 11.5.sp,
                                                fontWeight = FontWeight.SemiBold,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // --- LEFT EDGE: Native Touch Power Rail + Fine-Aim Toggle ---
        if (state.canAim) {
            NativePowerRail(
                power = state.power,
                pulling = state.pulling,
                fineAim = state.fineAim,
                compact = isLandscape,
                onToggleFineAim = onToggleFineAim,
                onBegin = onBeginPower,
                onMove = onMovePower,
                onRelease = onReleasePower,
                modifier = Modifier.align(Alignment.CenterStart),
            )
        }

        // --- BOTTOM LEFT: Contextual Actions (Undo / Re-rack / Move Cue Ball / Call Again) ---
        val acts = state.actions
        if (acts.undo || acts.rerack || acts.replace || acts.recall) {
            Row(
                modifier = Modifier.align(Alignment.BottomStart),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (acts.undo) ActionPill(if (de) "Zurück" else "Undo") { onAction("undo") }
                if (acts.rerack) ActionPill(if (de) "Aufstellen" else "Re-rack") { onAction("rerack") }
                if (acts.replace) ActionPill(if (de) "Weiße legen" else "Move cue ball") { onAction("replace") }
                if (acts.recall) ActionPill(if (de) "Neu ansagen" else "Call again") { onAction("recall") }
            }
        }

        // --- BOTTOM RIGHT: Native Spin Disc & Elevation Slider ---
        if (state.canAim) {
            NativeSpinControl(
                spin = state.spin,
                compact = isLandscape,
                onSetSpin = onSetSpin,
                onSetElev = onSetElev,
                onReset = onResetSpin,
                modifier = Modifier.align(Alignment.BottomEnd),
            )
        }
    }
}

@Composable
private fun HudIconButton(
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) {
    val p = LocalBillardPalette.current
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = p.panel,
        border = BorderStroke(1.dp, p.line),
        modifier = Modifier.size(42.dp),
    ) {
        Box(contentAlignment = Alignment.Center) { content() }
    }
}

@Composable
private fun CameraPillButton(
    label: String,
    lens: String,
    onTap: () -> Unit,
    onHold3s: () -> Unit,
) {
    val p = LocalBillardPalette.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current

    Surface(
        shape = CircleShape,
        color = p.panel,
        border = BorderStroke(1.dp, p.line),
        modifier = Modifier
            .height(42.dp)
            .pointerInput(onTap, onHold3s) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    var held = false
                    val job = scope.launch {
                        delay(3000L)
                        held = true
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        onHold3s()
                    }
                    do {
                        val event = awaitPointerEvent()
                        val stillDown = event.changes.any { it.pressed }
                    } while (stillDown)
                    job.cancel()
                    if (!held) onTap()
                }
            },
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            // Camera icon with subtle lens dot (good = dot off, bad = red dot)
            Canvas(modifier = Modifier.size(width = 16.dp, height = 11.dp)) {
                drawRoundRect(
                    color = p.ink,
                    cornerRadius = CornerRadius(3.dp.toPx()),
                    style = Stroke(width = 1.8.dp.toPx()),
                )
                if (lens != "good") {
                    val dotColor = if (lens == "bad") Color(0xFFFF6B6B) else p.ink
                    drawCircle(
                        color = dotColor,
                        radius = 2.1.dp.toPx(),
                        center = Offset(size.width * 0.44f, size.height * 0.5f),
                    )
                }
            }
            Text(
                text = label,
                color = p.ink,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun ScoreboardCard(
    state: GameState,
    compact: Boolean,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(14.dp),
        color = p.panel,
        border = BorderStroke(1.dp, p.lineAccent),
    ) {
        if (state.training || state.players.size < 2) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = state.midLabel.uppercase(),
                    color = p.accent,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.6.sp,
                )
            }
        } else {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(3.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PlayerSlot(player = state.players[0], alignEnd = false, compact = compact, modifier = Modifier.weight(1f))
                if (state.midLabel.isNotBlank()) {
                    Text(
                        text = state.midLabel.uppercase(),
                        color = p.inkSoft,
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.8.sp,
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 6.dp),
                    )
                }
                PlayerSlot(player = state.players[1], alignEnd = true, compact = compact, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun PlayerSlot(
    player: PlayerHud,
    alignEnd: Boolean,
    compact: Boolean,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    val bg = if (player.active) p.accent.copy(alpha = 0.14f) else Color.Transparent
    val border = if (player.active) p.accent.copy(alpha = 0.55f) else Color.Transparent
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .border(1.dp, border, RoundedCornerShape(10.dp))
            .padding(horizontal = 8.dp, vertical = if (compact) 3.dp else 4.dp),
        horizontalAlignment = if (alignEnd) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (!alignEnd) ActiveDot(player.active)
            Text(
                text = player.name,
                color = p.ink,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (player.score.isNotBlank()) {
                Text(
                    text = player.score,
                    color = if (player.active) p.accent else p.ink,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                )
            }
            if (alignEnd) ActiveDot(player.active)
        }
        if (player.pots.isNotEmpty() || player.group.isNotBlank()) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.5.dp),
            ) {
                if (player.group.isNotBlank() && !alignEnd) {
                    Text(player.group.uppercase(), color = p.inkMute, fontSize = 8.5.sp, fontWeight = FontWeight.Bold)
                }
                for (b in player.pots.take(7)) {
                    MiniBallDot(b)
                }
                if (player.group.isNotBlank() && alignEnd) {
                    Text(player.group.uppercase(), color = p.inkMute, fontSize = 8.5.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun ActiveDot(active: Boolean) {
    val p = LocalBillardPalette.current
    Box(
        modifier = Modifier
            .size(7.dp)
            .clip(CircleShape)
            .background(if (active) p.accent else Color.Transparent)
            .border(1.2.dp, if (active) p.accent else p.inkMute.copy(alpha = 0.5f), CircleShape),
    )
}

@Composable
private fun MiniBallDot(b: PotBall) {
    val c = parseHex(b.colorHex)
    Box(
        modifier = Modifier
            .size(9.dp)
            .alpha(if (b.dim) 0.28f else 1f)
            .clip(CircleShape)
            .background(c)
            .border(if (b.stripe) 2.dp else 0.7.dp, if (b.stripe) Color(0xFFF4EFE4) else Color(0x55000000), CircleShape),
    )
}

@Composable
private fun NativePowerRail(
    power: Float,
    pulling: Boolean,
    fineAim: Boolean,
    compact: Boolean,
    onToggleFineAim: () -> Unit,
    onBegin: () -> Unit,
    onMove: (Float) -> Unit,
    onRelease: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    val haptic = LocalHapticFeedback.current
    var localPower by remember { mutableFloatStateOf(0f) }
    var dragging by remember { mutableStateOf(false) }
    var cancelZone by remember { mutableStateOf(false) }
    var scrubScale by remember { mutableFloatStateOf(1f) }
    var lastHapticBucket by remember { mutableStateOf(0) }
    val latestFineAim = rememberUpdatedState(fineAim)

    val shownPower = if (dragging) localPower else power
    val trackHeight = if (compact) 118.dp else 172.dp
    val fineScrub = dragging && scrubScale < 1f

    Surface(
        modifier = modifier.width(44.dp),
        shape = RoundedCornerShape(22.dp),
        color = if (dragging || pulling) Color(0xDC100D0B) else Color(0xA6100D0B),
        border = BorderStroke(
            width = 1.dp,
            color = when {
                cancelZone -> p.foul
                fineScrub -> p.accent
                dragging || pulling -> p.lineAccent
                else -> p.line
            },
        ),
    ) {
        Column(
            modifier = Modifier.padding(vertical = 7.dp, horizontal = 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            // Fine-aim (0.1x) toggle button for single-finger precision aiming
            Box(
                modifier = Modifier
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(if (fineAim) p.accent.copy(alpha = 0.22f) else Color(0x14FFFFFF))
                    .border(1.dp, if (fineAim) p.accent else p.line, CircleShape)
                    .clickable {
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        onToggleFineAim()
                    },
                contentAlignment = Alignment.Center,
            ) {
                val iconColor = if (fineAim) p.accent else p.inkMute
                Canvas(modifier = Modifier.size(16.dp)) {
                    val c = Offset(size.width / 2f, size.height / 2f)
                    val r = size.minDimension * 0.28f
                    val sw = 1.6.dp.toPx()
                    drawCircle(color = iconColor, radius = r, center = c, style = Stroke(width = sw))
                    drawCircle(color = iconColor, radius = 1.2.dp.toPx(), center = c)
                    drawLine(iconColor, Offset(c.x, 1.dp.toPx()), Offset(c.x, c.y - r - 1.dp.toPx()), strokeWidth = sw)
                    drawLine(iconColor, Offset(c.x, c.y + r + 1.dp.toPx()), Offset(c.x, size.height - 1.dp.toPx()), strokeWidth = sw)
                    drawLine(iconColor, Offset(1.dp.toPx(), c.y), Offset(c.x - r - 1.dp.toPx(), c.y), strokeWidth = sw)
                    drawLine(iconColor, Offset(c.x + r + 1.dp.toPx(), c.y), Offset(size.width - 1.dp.toPx(), c.y), strokeWidth = sw)
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .pointerInput(Unit) {
                        val fineDxPx = 36.dp.toPx()
                        val ultraDxPx = 96.dp.toPx()
                        var dragStartX = 0f
                        detectDragGestures(
                            onDragStart = { start ->
                                dragging = true
                                cancelZone = false
                                localPower = 0f
                                dragStartX = start.x
                                scrubScale = if (latestFineAim.value) 0.25f else 1f
                                lastHapticBucket = 0
                                onBegin()
                            },
                            onDragEnd = {
                                val cancel = cancelZone || localPower < 0.03f
                                dragging = false
                                cancelZone = false
                                localPower = 0f
                                scrubScale = 1f
                                if (!cancel) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onRelease(cancel)
                            },
                            onDragCancel = {
                                dragging = false
                                cancelZone = false
                                localPower = 0f
                                scrubScale = 1f
                                onRelease(true)
                            },
                            onDrag = { change, dragAmount ->
                                change.consume()
                                val h = size.height.toFloat().coerceAtLeast(1f)
                                val y = change.position.y
                                val dx = change.position.x - dragStartX
                                val nextScale = when {
                                    dx >= ultraDxPx -> 0.1f
                                    dx >= fineDxPx || latestFineAim.value -> 0.25f
                                    else -> 1f
                                }
                                if (nextScale != scrubScale) {
                                    scrubScale = nextScale
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                }
                                cancelZone = y < -18f
                                if (cancelZone) {
                                    localPower = 0f
                                    onMove(0f)
                                    return@detectDragGestures
                                }
                                val frac = (localPower + (dragAmount.y / h) * nextScale).coerceIn(0f, 1f)
                                localPower = frac
                                val bucket = (frac * 10f).toInt()
                                if (bucket != lastHapticBucket && bucket > 0) {
                                    lastHapticBucket = bucket
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                }
                                onMove(frac)
                            },
                        )
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = if (cancelZone) "✕" else "${(shownPower * 100f).roundToInt()}%",
                    color = when {
                        cancelZone -> p.foul
                        dragging || pulling -> p.accent
                        else -> p.inkMute
                    },
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                )
                if (fineScrub) {
                    Text(
                        text = if (scrubScale <= 0.12f) "0.1×" else "0.25×",
                        color = p.accent,
                        fontSize = 8.5.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                    )
                }
                Box(
                    modifier = Modifier
                        .width(16.dp)
                        .height(trackHeight)
                        .clip(CircleShape)
                        .background(Color(0x18FFFFFF)),
                ) {
                    Canvas(modifier = Modifier.fillMaxSize()) {
                        val fillH = size.height * shownPower.coerceIn(0f, 1f)
                        if (fillH > 0f) {
                            drawRoundRect(
                                brush = Brush.verticalGradient(
                                    colors = listOf(Color(0xFF62F5B8), Color(0xFFF0C27A), Color(0xFFFF8B3D), Color(0xFFFF4F4F)),
                                ),
                                size = Size(size.width, fillH),
                                cornerRadius = CornerRadius(size.width / 2f),
                            )
                        }
                        val knobY = (fillH).coerceIn(5.dp.toPx(), size.height - 5.dp.toPx())
                        drawRoundRect(
                            color = p.accent,
                            topLeft = Offset(0f, knobY - 4.dp.toPx()),
                            size = Size(size.width, 8.dp.toPx()),
                            cornerRadius = CornerRadius(4.dp.toPx()),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun NativeSpinControl(
    spin: SpinState,
    compact: Boolean,
    onSetSpin: (Float, Float) -> Unit,
    onSetElev: (Float) -> Unit,
    onReset: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    val discSize = if (compact) 58.dp else 68.dp
    val dirty = hypot(spin.x.toDouble(), spin.y.toDouble()) > 0.02 || spin.raised

    Box(modifier = modifier) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color(0xB8100D0B),
            border = BorderStroke(1.dp, p.line),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                // Interactive cue ball spin disc
                Canvas(
                    modifier = Modifier
                        .size(discSize)
                        .clip(CircleShape)
                        .pointerInput(spin.maxSpin) {
                            detectDragGestures(
                                onDragStart = { pos ->
                                    val r = size.width / 2f
                                    val nx = ((pos.x - r) / r).coerceIn(-1f, 1f)
                                    val ny = ((r - pos.y) / r).coerceIn(-1f, 1f)
                                    val d = hypot(nx.toDouble(), ny.toDouble()).toFloat()
                                    val scale = if (d > spin.maxSpin && d > 0f) spin.maxSpin / d else 1f
                                    onSetSpin(nx * scale, ny * scale)
                                },
                                onDrag = { change, _ ->
                                    change.consume()
                                    val pos = change.position
                                    val r = size.width / 2f
                                    val nx = ((pos.x - r) / r).coerceIn(-1f, 1f)
                                    val ny = ((r - pos.y) / r).coerceIn(-1f, 1f)
                                    val d = hypot(nx.toDouble(), ny.toDouble()).toFloat()
                                    val scale = if (d > spin.maxSpin && d > 0f) spin.maxSpin / d else 1f
                                    onSetSpin(nx * scale, ny * scale)
                                },
                            )
                        },
                ) {
                    val r = size.minDimension / 2f
                    val center = Offset(r, r)
                    drawCircle(
                        brush = Brush.radialGradient(
                            colors = listOf(Color(0xFFFFFFFF), Color(0xFFF3EFE4), Color(0xFFCFC8B6), Color(0xFFA49C88)),
                            center = Offset(r * 0.72f, r * 0.62f),
                            radius = r * 1.4f,
                        ),
                    )
                    // Dashed safe ring + crosshair
                    drawCircle(
                        color = Color(0x663C3228),
                        radius = r * spin.maxSpin,
                        style = Stroke(width = 1.2.dp.toPx()),
                    )
                    drawLine(Color(0x443C3228), Offset(r, r * 0.18f), Offset(r, size.height - r * 0.18f), 1.dp.toPx())
                    drawLine(Color(0x443C3228), Offset(r * 0.18f, r), Offset(size.width - r * 0.18f, r), 1.dp.toPx())
                    // Red tip dot
                    val dotPos = Offset(center.x + spin.x * r, center.y - spin.y * r)
                    drawCircle(Color.White, radius = 6.dp.toPx(), center = dotPos)
                    drawCircle(Color(0xFFC8161D), radius = 4.6.dp.toPx(), center = dotPos)
                }

                // Vertical elevation control (5° – 60°)
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .width(24.dp)
                            .height(discSize)
                            .pointerInput(spin.minElev) {
                                detectDragGestures(
                                    onDragStart = { pos ->
                                        val frac = (1f - (pos.y / size.height.toFloat())).coerceIn(0f, 1f)
                                        val deg = (5f + frac * 55f).coerceAtLeast(spin.minElev)
                                        onSetElev(deg)
                                    },
                                    onDrag = { change, _ ->
                                        change.consume()
                                        val frac = (1f - (change.position.y / size.height.toFloat())).coerceIn(0f, 1f)
                                        val deg = (5f + frac * 55f).coerceAtLeast(spin.minElev)
                                        onSetElev(deg)
                                    },
                                )
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Canvas(modifier = Modifier.width(6.dp).fillMaxHeight()) {
                            drawRoundRect(Color(0x28FFFFFF), cornerRadius = CornerRadius(3.dp.toPx()))
                            val frac = ((spin.elev - 5f) / 55f).coerceIn(0f, 1f)
                            val y = size.height * (1f - frac)
                            drawRoundRect(
                                color = p.accent,
                                topLeft = Offset(0f, y),
                                size = Size(size.width, size.height - y),
                                cornerRadius = CornerRadius(3.dp.toPx()),
                            )
                            drawCircle(
                                color = p.accent,
                                radius = 5.5.dp.toPx(),
                                center = Offset(size.width / 2f, y.coerceIn(5.dp.toPx(), size.height - 5.dp.toPx())),
                            )
                        }
                    }
                    Text(
                        text = "${spin.elev.roundToInt()}°",
                        color = if (spin.raised) p.accent else p.inkSoft,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }

        // Quick reset chip on top-left corner when spin/elevation is non-default
        if (dirty) {
            Surface(
                onClick = onReset,
                shape = CircleShape,
                color = p.panelElevated,
                border = BorderStroke(1.dp, p.lineAccent),
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .size(26.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Reset spin", tint = p.accent, modifier = Modifier.size(15.dp))
                }
            }
        }
    }
}

@Composable
private fun ActionPill(label: String, onClick: () -> Unit) {
    val p = LocalBillardPalette.current
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = p.panel,
        border = BorderStroke(1.dp, p.line),
        modifier = Modifier.height(40.dp),
    ) {
        Box(
            modifier = Modifier.padding(horizontal = 13.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, color = p.ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

private fun parseHex(hex: String): Color =
    runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrElse { Color.White }
