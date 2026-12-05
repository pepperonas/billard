package io.celox.billard.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.celox.billard.BuildConfig
import io.celox.billard.bridge.GameState
import io.celox.billard.ui.theme.LocalBillardPalette

private val CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun StartMenuOverlay(
    state: GameState,
    onPreview: (kind: String, location: String) -> Unit,
    onPlay: (kind: String, mode: String, name0: String, name1: String, level: Int, rules: String, loc: String, onlineAction: String, onlineCode: String) -> Unit,
    onOpenSettings: () -> Unit,
    onOpenStealthSettings: () -> Unit,
    onOpenGuide: () -> Unit,
    onOpenAbout: () -> Unit,
) {
    val p = LocalBillardPalette.current
    val de = state.settings.lang != "en"

    var kind by remember { mutableStateOf(state.kind) }
    var location by remember { mutableStateOf(state.settings.location) }
    var mode by remember { mutableStateOf(state.settings.mode) }
    var rules by remember { mutableStateOf(state.settings.eightRules) }
    var aiLevel by remember { mutableIntStateOf(state.settings.aiLevel) }
    var name0 by remember { mutableStateOf(state.settings.name0) }
    var name1 by remember { mutableStateOf(state.settings.name1) }
    var onlineAction by remember { mutableStateOf("create") }
    var onlineCode by remember { mutableStateOf("") }
    var syncedFromEngine by remember { mutableStateOf(false) }

    LaunchedEffect(state.ready) {
        if (state.ready && !syncedFromEngine) {
            syncedFromEngine = true
            kind = state.kind
            location = state.settings.location
            mode = state.settings.mode
            rules = state.settings.eightRules
            aiLevel = state.settings.aiLevel
            name0 = state.settings.name0
            name1 = state.settings.name1
        }
    }

    val joining = mode == "online" && onlineAction == "join"

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.radialGradient(
                    colors = listOf(Color(0x5506080A), Color(0xCC040608)),
                ),
            )
            .safeDrawingPadding()
            .padding(horizontal = 14.dp, vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier
                .widthIn(max = 460.dp)
                .fillMaxWidth(),
            shape = RoundedCornerShape(24.dp),
            color = p.panel,
            border = BorderStroke(1.dp, p.lineAccent),
            shadowElevation = 18.dp,
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                // Header
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = if (de) "Billard" else "Billiards",
                        fontFamily = FontFamily.Serif,
                        fontWeight = FontWeight.Bold,
                        fontSize = 30.sp,
                        color = p.accent,
                    )
                    Text(
                        text = if (de) "EIN ABEND IM CLUB" else "A NIGHT AT THE CLUB",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = 2.2.sp,
                        color = p.inkMute,
                    )
                }

                // Game selector (hidden when joining an online room)
                if (!joining) {
                    SectionLabel(if (de) "SPIEL" else "GAME")
                    SegmentedRow(
                        options = listOf("8ball" to "8-Ball", "snooker" to "Snooker"),
                        selected = kind,
                        onSelect = {
                            kind = it
                            onPreview(it, location)
                        },
                    )

                    SectionLabel(if (de) "ORT" else "LOCATION")
                    SegmentedRow(
                        options = listOf(
                            "club" to "Club",
                            "miami" to "Miami",
                            "dive" to "Dive Bar",
                        ),
                        selected = location,
                        dots = mapOf(
                            "club" to Color(0xFFF0C27A),
                            "miami" to Color(0xFF4AE8FF),
                            "dive" to Color(0xFFEB9344),
                        ),
                        onSelect = {
                            location = it
                            onPreview(kind, it)
                        },
                    )
                }

                // Mode selector (2x2 compact grid)
                SectionLabel(if (de) "MODUS" else "MODE")
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    SegmentedRow(
                        options = listOf(
                            "match" to (if (de) "2 Spieler" else "2 Players"),
                            "ai" to (if (de) "Gegen KI" else "Vs AI"),
                        ),
                        selected = mode,
                        onSelect = { mode = it },
                    )
                    SegmentedRow(
                        options = listOf(
                            "training" to (if (de) "Training" else "Practice"),
                            "online" to "Online",
                        ),
                        selected = mode,
                        onSelect = { mode = it },
                    )
                }

                // Online create / join
                if (mode == "online") {
                    SectionLabel(if (de) "RAUM" else "ROOM")
                    SegmentedRow(
                        options = listOf(
                            "create" to (if (de) "Neuer Raum" else "New room"),
                            "join" to (if (de) "Mit Code" else "Join code"),
                        ),
                        selected = onlineAction,
                        onSelect = { onlineAction = it },
                    )
                    if (joining) {
                        OutlinedTextField(
                            value = onlineCode,
                            onValueChange = { raw ->
                                onlineCode = raw.uppercase().filter { it in CODE_CHARS }.take(6)
                            },
                            singleLine = true,
                            placeholder = { Text(if (de) "Raumcode (6 Zeichen)" else "Room code (6 chars)", color = p.inkMute) },
                            colors = textFieldColors(),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }

                // 8-ball rules
                if (kind == "8ball" && mode != "training" && !joining) {
                    SectionLabel(if (de) "REGELN" else "RULES")
                    SegmentedRow(
                        options = listOf(
                            "wpa" to (if (de) "Offiziell (WPA)" else "Official (WPA)"),
                            "pub" to (if (de) "Kneipe" else "Pub"),
                        ),
                        selected = rules,
                        onSelect = { rules = it },
                    )
                }

                // AI difficulty
                if (mode == "ai") {
                    SectionLabel(if (de) "STÄRKE" else "LEVEL")
                    SegmentedRow(
                        options = listOf(
                            "0" to (if (de) "Leicht" else "Easy"),
                            "1" to (if (de) "Mittel" else "Medium"),
                            "2" to (if (de) "Stark" else "Hard"),
                            "3" to (if (de) "Profi" else "Pro"),
                        ),
                        selected = aiLevel.toString(),
                        onSelect = { aiLevel = it.toIntOrNull() ?: 2 },
                    )
                }

                // Player name(s)
                if (mode != "training") {
                    SectionLabel(if (mode == "match") (if (de) "SPIELER" else "PLAYERS") else (if (de) "DEIN NAME" else "YOUR NAME"))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedTextField(
                            value = name0,
                            onValueChange = { name0 = it.take(18) },
                            singleLine = true,
                            placeholder = { Text(if (de) "Spieler 1" else "Player 1", color = p.inkMute, fontSize = 13.sp) },
                            colors = textFieldColors(),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f),
                        )
                        if (mode == "match") {
                            OutlinedTextField(
                                value = name1,
                                onValueChange = { name1 = it.take(18) },
                                singleLine = true,
                                placeholder = { Text(if (de) "Spieler 2" else "Player 2", color = p.inkMute, fontSize = 13.sp) },
                                colors = textFieldColors(),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }

                Spacer(Modifier.height(2.dp))

                // Primary Play CTA
                val playLabel = when {
                    mode == "online" && joining -> if (de) "Raum beitreten" else "Join room"
                    mode == "online" -> if (de) "Raum erstellen" else "Create room"
                    else -> if (de) "Spielen" else "Play"
                }
                Button(
                    onClick = {
                        if (joining && onlineCode.length != 6) return@Button
                        onPlay(kind, mode, name0, name1, aiLevel, rules, location, onlineAction, onlineCode)
                    },
                    enabled = !joining || onlineCode.length == 6,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = p.accent,
                        contentColor = p.onAccent,
                    ),
                ) {
                    Text(playLabel, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                }

                // Secondary buttons (clean 2x2 grid — always visible!)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    // Settings supports 3s long-press for hidden feedback settings
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(44.dp)
                            .clip(RoundedCornerShape(13.dp))
                            .background(Color(0x0DFFFFFF))
                            .border(1.dp, p.line, RoundedCornerShape(13.dp))
                            .combinedClickable(
                                onClick = onOpenSettings,
                                onLongClick = onOpenStealthSettings,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = if (de) "Einstellungen" else "Settings",
                            color = p.ink,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    SecondaryMenuButton(
                        text = if (de) "Anleitung" else "How to play",
                        onClick = onOpenGuide,
                        modifier = Modifier.weight(1f),
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SecondaryMenuButton(
                        text = if (de) "Über die App" else "About",
                        onClick = onOpenAbout,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = "v${BuildConfig.VERSION_NAME}",
                        color = p.inkMute,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text = text,
        fontSize = 10.5.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 1.4.sp,
        color = LocalBillardPalette.current.inkMute,
    )
}

@Composable
internal fun SegmentedRow(
    options: List<Pair<String, String>>,
    selected: String,
    dots: Map<String, Color> = emptyMap(),
    onSelect: (String) -> Unit,
) {
    val p = LocalBillardPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(13.dp))
            .background(Color(0x66000000))
            .border(1.dp, Color(0x1AFFFFFF), RoundedCornerShape(13.dp))
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        for ((key, label) in options) {
            val active = key == selected
            Row(
                modifier = Modifier
                    .weight(1f)
                    .height(38.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (active) p.accent else Color.Transparent)
                    .clickable { onSelect(key) }
                    .padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
            ) {
                dots[key]?.let { dotColor ->
                    Box(
                        modifier = Modifier
                            .padding(end = 5.dp)
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(dotColor)
                            .border(1.dp, if (active) Color(0x66000000) else Color.Transparent, CircleShape),
                    )
                }
                Text(
                    text = label,
                    color = if (active) p.onAccent else p.inkSoft,
                    fontSize = 13.sp,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun SecondaryMenuButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    OutlinedButton(
        onClick = onClick,
        modifier = modifier.height(44.dp),
        shape = RoundedCornerShape(13.dp),
        border = BorderStroke(1.dp, p.line),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = Color(0x0DFFFFFF),
            contentColor = p.ink,
        ),
        contentPadding = PaddingValues(horizontal = 10.dp),
    ) {
        Text(text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun textFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = LocalBillardPalette.current.ink,
    unfocusedTextColor = LocalBillardPalette.current.ink,
    focusedBorderColor = LocalBillardPalette.current.accent,
    unfocusedBorderColor = LocalBillardPalette.current.line,
    focusedContainerColor = Color(0x55000000),
    unfocusedContainerColor = Color(0x55000000),
    cursorColor = LocalBillardPalette.current.accent,
)
