package io.celox.billard.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import io.celox.billard.BuildConfig
import io.celox.billard.bridge.DecisionState
import io.celox.billard.bridge.GameSettingsState
import io.celox.billard.bridge.LobbyState
import io.celox.billard.bridge.OverState
import io.celox.billard.bridge.StealthState
import io.celox.billard.ui.theme.LocalBillardPalette
import io.celox.billard.update.UpdateManifest
import java.util.Locale

@Composable
private fun GlassModalShell(
    title: String,
    onDismiss: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    val p = LocalBillardPalette.current
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xA6040608))
            .clickable(enabled = onDismiss != null) { onDismiss?.invoke() }
            .safeDrawingPadding()
            .padding(16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier
                .widthIn(max = 440.dp)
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
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = title,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 24.sp,
                    color = p.ink,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
                content()
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PauseDialog(
    de: Boolean,
    isOnline: Boolean,
    onResume: () -> Unit,
    onSettings: () -> Unit,
    onStealthSettings: () -> Unit,
    onRestart: () -> Unit,
    onMainMenu: () -> Unit,
    onControls: () -> Unit = {},
) {
    val p = LocalBillardPalette.current
    GlassModalShell(title = if (de) "Pause" else "Paused", onDismiss = onResume) {
        PrimaryBtn(if (de) "Weiterspielen" else "Resume", onResume)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp)
                .clip(RoundedCornerShape(13.dp))
                .background(Color(0x0DFFFFFF))
                .border(1.dp, p.line, RoundedCornerShape(13.dp))
                .combinedClickable(onClick = onSettings, onLongClick = onStealthSettings),
            contentAlignment = Alignment.Center,
        ) {
            Text(if (de) "Einstellungen" else "Settings", color = p.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        }
        SecondaryBtn(if (de) "Bedienung" else "Controls", onControls)
        if (!isOnline) {
            SecondaryBtn(if (de) "Neues Spiel" else "New game", onRestart)
        }
        SecondaryBtn(
            text = if (isOnline) (if (de) "Raum verlassen" else "Leave room") else (if (de) "Hauptmenü" else "Main menu"),
            onClick = onMainMenu,
        )
        Text(
            text = "v${BuildConfig.VERSION_NAME}",
            color = p.inkMute,
            fontSize = 12.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
fun SettingsDialog(
    settings: GameSettingsState,
    onApply: (Map<String, Any>) -> Unit,
    onClose: () -> Unit,
) {
    val p = LocalBillardPalette.current
    val de = settings.lang != "en"
    GlassModalShell(title = if (de) "Einstellungen" else "Settings", onDismiss = onClose) {
        SettingLabel(if (de) "SPRACHE" else "LANGUAGE")
        SegmentedRow(
            options = listOf("de" to "Deutsch", "en" to "English"),
            selected = settings.lang,
            onSelect = { onApply(mapOf("lang" to it)) },
        )

        SettingLabel(if (de) "ZIELLINIE" else "AIMING GUIDE")
        SegmentedRow(
            options = listOf(
                "off" to (if (de) "Aus" else "Off"),
                "short" to (if (de) "Kurz" else "Short"),
                "full" to (if (de) "Lang" else "Full"),
            ),
            selected = settings.guides,
            onSelect = { onApply(mapOf("guides" to it)) },
        )

        SettingLabel(if (de) "GRAFIK" else "GRAPHICS")
        SegmentedRow(
            options = listOf(
                "auto" to "Auto",
                "low" to (if (de) "Niedrig" else "Low"),
                "medium" to (if (de) "Mittel" else "Med"),
                "high" to (if (de) "Hoch" else "High"),
            ),
            selected = settings.quality,
            onSelect = { onApply(mapOf("quality" to it)) },
        )

        ToggleRow(
            label = if (de) "Ton" else "Sound",
            checked = settings.sound,
            onCheckedChange = { onApply(mapOf("sound" to it)) },
        )
        ToggleRow(
            label = if (de) "Raumatmosphäre" else "Ambience",
            checked = settings.ambience,
            onCheckedChange = { onApply(mapOf("ambience" to it)) },
        )

        SettingLabel("${if (de) "LAUTSTÄRKE" else "VOLUME"} · ${(settings.volume * 100).toInt()}%")
        Slider(
            value = settings.volume,
            onValueChange = { onApply(mapOf("volume" to it)) },
            enabled = settings.sound,
            colors = SliderDefaults.colors(
                thumbColor = p.accent,
                activeTrackColor = p.accent,
                inactiveTrackColor = p.line,
            ),
        )

        PrimaryBtn(if (de) "Fertig" else "Done", onClose)
    }
}

@Composable
fun StealthSettingsDialog(
    de: Boolean,
    stealth: StealthState,
    onApply: (mode: String, strength: String) -> Unit,
    onClose: () -> Unit,
) {
    GlassModalShell(title = if (de) "Erweitertes Feedback" else "Extended Feedback", onDismiss = onClose) {
        SettingLabel(if (de) "FEEDBACK" else "FEEDBACK")
        SegmentedRow(
            options = listOf(
                "both" to (if (de) "Beides" else "Both"),
                "lens" to (if (de) "Nur Linse" else "Lens only"),
                "rumble" to (if (de) "Nur Vibration" else "Rumble only"),
            ),
            selected = stealth.mode,
            onSelect = { onApply(it, stealth.strength) },
        )
        SettingLabel(if (de) "VIBRATIONSSTÄRKE" else "VIBRATION STRENGTH")
        SegmentedRow(
            options = listOf(
                "light" to (if (de) "Sehr leicht" else "Very light"),
                "medium" to (if (de) "Mittel" else "Medium"),
                "strong" to (if (de) "Stark" else "Strong"),
            ),
            selected = stealth.strength,
            onSelect = { onApply(stealth.mode, it) },
        )
        PrimaryBtn(if (de) "Fertig" else "Done", onClose)
    }
}

@Composable
fun GuideDialog(de: Boolean, onClose: () -> Unit, onTour: () -> Unit = {}) {
    val p = LocalBillardPalette.current
    GlassModalShell(title = if (de) "Anleitung" else "How to play", onDismiss = onClose) {
        PrimaryBtn(if (de) "▶  Steuerung als Video ansehen" else "▶  Watch the controls", onTour)
        GuideBlock(
            title = if (de) "Steuerung am Smartphone" else "Smartphone Controls",
            text = if (de) {
                "• Wischen auf dem Tisch: Zielen\n• Power-Regler links nach unten ziehen & loslassen: Stoßen (über das obere Ende ziehen zum Abbrechen)\n• Zwei Finger: Zoomen (Doppeltipp mit 2 Fingern setzt Zoom zurück)\n• Weiße Kugel unten rechts: Effet (Spin) & Queue-Neigung einstellen"
            } else {
                "• Drag on the table: Aim\n• Pull the left power rail down & release: Strike (drag above the top to cancel)\n• Two fingers: Pinch to zoom (two-finger tap resets zoom)\n• Bottom-right cue ball: Adjust spin (english) & cue elevation"
            },
        )
        GuideBlock(
            title = "8-Ball",
            text = if (de) {
                "Versenke zuerst alle Kugeln deiner Gruppe (Volle 1–7 oder Halbe 9–15) und anschließend die schwarze 8 in die angesagte Tasche."
            } else {
                "Pot all balls of your group (Solids 1–7 or Stripes 9–15), then call and pot the 8-ball to win."
            },
        )
        GuideBlock(
            title = "Snooker",
            text = if (de) {
                "Spiele abwechselnd eine Rote (1 Pkt.) und eine angesagte Farbe (2–7 Pkt.). Sind alle Roten vom Tisch, folgen die Farben in aufsteigender Reihenfolge."
            } else {
                "Alternate potting a Red (1 pt) and a nominated Colour (2–7 pts). Once all Reds are cleared, pot the Colours in ascending value order."
            },
        )
        Text(
            text = if (de) "Viel Spaß am Tisch!" else "Enjoy the game!",
            color = p.accent,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        PrimaryBtn(if (de) "Fertig" else "Done", onClose)
    }
}

@Composable
fun AboutDialog(de: Boolean, onClose: () -> Unit) {
    val p = LocalBillardPalette.current
    val ctx = LocalContext.current
    GlassModalShell(title = if (de) "Über Billard" else "About Billard", onDismiss = onClose) {
        Text(
            text = "Billard v${BuildConfig.VERSION_NAME} (Android Native)",
            color = p.accent,
            fontWeight = FontWeight.Bold,
            fontSize = 15.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            text = if (de) {
                "8-Ball & Snooker mit echter deterministischer 3D-Physik, lokalen Matches, 4-stufiger KI, Training und plattformübergreifendem Online-Multiplayer."
            } else {
                "8-Ball & Snooker with deterministic 3D physics, local matches, 4-level AI, practice mode, and cross-platform online multiplayer."
            },
            color = p.inkSoft,
            fontSize = 14.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            text = "Martin Pfeffer · celox.io",
            color = p.inkMute,
            fontSize = 13.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        SecondaryBtn("billard.celox.io") {
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://billard.celox.io/"))) }
        }
        PrimaryBtn(if (de) "Fertig" else "Done", onClose)
    }
}

@Composable
fun DecisionDialog(
    de: Boolean,
    decision: DecisionState,
    onChoose: (String) -> Unit,
) {
    val p = LocalBillardPalette.current
    GlassModalShell(title = if (de) "Entscheidung" else "Decision") {
        Text(decision.prompt, color = p.inkSoft, fontSize = 14.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        for (opt in decision.options) {
            Surface(
                onClick = { onChoose(opt.id) },
                shape = RoundedCornerShape(14.dp),
                color = Color(0x0FFFFFFF),
                border = BorderStroke(1.dp, p.lineAccent),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(opt.title, color = p.ink, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    if (opt.help.isNotBlank()) {
                        Text(opt.help, color = p.inkMute, fontSize = 12.5.sp)
                    }
                }
            }
        }
    }
}

@Composable
fun LobbyDialog(
    de: Boolean,
    lobby: LobbyState,
    onCancel: () -> Unit,
) {
    val p = LocalBillardPalette.current
    val ctx = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    val shareUrl = "https://billard.celox.io/?room=${lobby.code}"

    GlassModalShell(title = "Online") {
        Text(
            text = if (de) "Warte auf deinen Gegner …" else "Waiting for your opponent …",
            color = p.inkSoft,
            fontSize = 14.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        Surface(
            onClick = {
                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Room code", lobby.code))
                copied = true
            },
            shape = RoundedCornerShape(16.dp),
            color = p.accent.copy(alpha = 0.1f),
            border = BorderStroke(1.dp, if (copied) p.good else p.lineAccent),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(vertical = 14.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = lobby.code,
                    fontFamily = FontFamily.Serif,
                    fontWeight = FontWeight.Bold,
                    fontSize = 36.sp,
                    letterSpacing = 6.sp,
                    color = p.accent,
                )
                Text(
                    text = if (copied) (if (de) "Code kopiert!" else "Code copied!") else (if (de) "Tippen zum Kopieren" else "Tap to copy"),
                    color = if (copied) p.good else p.inkMute,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        PrimaryBtn(if (de) "Einladungslink teilen" else "Share invite link") {
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, shareUrl)
            }
            ctx.startActivity(Intent.createChooser(intent, null))
        }
        SecondaryBtn(if (de) "Abbrechen" else "Cancel", onCancel)
    }
}

@Composable
fun GameOverDialog(
    de: Boolean,
    over: OverState,
    onAgain: () -> Unit,
    onMainMenu: () -> Unit,
) {
    val p = LocalBillardPalette.current
    GlassModalShell(title = if (de) "SPIELENDE" else "GAME OVER") {
        Text(
            text = if (de) "${over.winner} gewinnt!" else "${over.winner} wins!",
            fontFamily = FontFamily.Serif,
            fontWeight = FontWeight.Bold,
            fontSize = 28.sp,
            color = p.accent,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        for (row in over.rows) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (row.win) p.accent.copy(alpha = 0.14f) else Color(0x0AFFFFFF))
                    .border(1.dp, if (row.win) p.lineAccent else p.line, RoundedCornerShape(12.dp))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(row.name, color = p.ink, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(row.score, color = if (row.win) p.accent else p.inkSoft, fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            }
        }
        Spacer(Modifier.height(2.dp))
        PrimaryBtn(if (de) "Nochmal spielen" else "Play again", onAgain)
        SecondaryBtn(if (de) "Hauptmenü" else "Main menu", onMainMenu)
    }
}

@Composable
fun UpdateBannerCard(
    manifest: UpdateManifest,
    statusText: String?,
    busy: Boolean,
    onUpdate: () -> Unit,
    onLater: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = LocalBillardPalette.current
    val de = Locale.getDefault().language == "de"
    Surface(
        modifier = modifier
            .widthIn(max = 440.dp)
            .fillMaxWidth()
            .padding(12.dp),
        shape = RoundedCornerShape(18.dp),
        color = p.panelElevated,
        border = BorderStroke(1.dp, p.lineAccent),
        shadowElevation = 14.dp,
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = if (de) "Update v${manifest.versionName} verfügbar" else "Update v${manifest.versionName} available",
                color = p.accent,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = statusText ?: manifest.notes(Locale.getDefault().language),
                color = p.inkSoft,
                fontSize = 12.5.sp,
                maxLines = 3,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            ) {
                OutlinedButton(
                    onClick = onLater,
                    enabled = !busy,
                    shape = RoundedCornerShape(11.dp),
                    border = BorderStroke(1.dp, p.line),
                ) {
                    Text(if (de) "Später" else "Later", color = p.inkSoft, fontSize = 13.sp)
                }
                Button(
                    onClick = onUpdate,
                    enabled = !busy,
                    shape = RoundedCornerShape(11.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = p.onAccent),
                ) {
                    Text(if (de) "Jetzt aktualisieren" else "Update now", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun GuideBlock(title: String, text: String) {
    val p = LocalBillardPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(title, color = p.accent, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        Text(text, color = p.inkSoft, fontSize = 13.sp, lineHeight = 18.sp)
    }
}

@Composable
private fun SettingLabel(text: String) {
    Text(text, fontSize = 10.5.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.4.sp, color = LocalBillardPalette.current.inkMute)
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val p = LocalBillardPalette.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, color = p.ink, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(
                checkedThumbColor = p.onAccent,
                checkedTrackColor = p.accent,
                uncheckedThumbColor = p.inkMute,
                uncheckedTrackColor = Color(0x33FFFFFF),
            ),
        )
    }
}

@Composable
private fun PrimaryBtn(text: String, onClick: () -> Unit) {
    val p = LocalBillardPalette.current
    Button(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(48.dp),
        shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = p.accent, contentColor = p.onAccent),
    ) {
        Text(text, fontSize = 15.5.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun SecondaryBtn(text: String, onClick: () -> Unit) {
    val p = LocalBillardPalette.current
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(46.dp),
        shape = RoundedCornerShape(13.dp),
        border = BorderStroke(1.dp, p.line),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = Color(0x0DFFFFFF), contentColor = p.ink),
    ) {
        Text(text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}
