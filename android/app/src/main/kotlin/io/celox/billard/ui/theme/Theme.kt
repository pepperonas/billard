package io.celox.billard.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

@Immutable
data class BillardPalette(
    val bg: Color,
    val panel: Color,
    val panelElevated: Color,
    val accent: Color,
    val accentDeep: Color,
    val onAccent: Color,
    val accentGlow: Color,
    val line: Color,
    val lineAccent: Color,
    val ink: Color,
    val inkSoft: Color,
    val inkMute: Color,
    val foul: Color,
    val good: Color,
)

private val ClubPalette = BillardPalette(
    bg = Color(0xFF080D0B),
    panel = Color(0xD9100D0B),
    panelElevated = Color(0xEB1C1713),
    accent = Color(0xFFF0C27A),
    accentDeep = Color(0xFFD99F4C),
    onAccent = Color(0xFF181108),
    accentGlow = Color(0x3DF0C27A),
    line = Color(0x2AF3EFE8),
    lineAccent = Color(0x66F0C27A),
    ink = Color(0xFFF3EFE8),
    inkSoft = Color(0xFFD8D1C5),
    inkMute = Color(0xFFABA396),
    foul = Color(0xFFFF6B6B),
    good = Color(0xFF62F5B8),
)

private val MiamiPalette = BillardPalette(
    bg = Color(0xFF090914),
    panel = Color(0xD90B0B16),
    panelElevated = Color(0xEB161228),
    accent = Color(0xFF4AE8FF),
    accentDeep = Color(0xFF18B5D8),
    onAccent = Color(0xFF061822),
    accentGlow = Color(0x424AE8FF),
    line = Color(0x2ADCE8FF),
    lineAccent = Color(0x6B4AE8FF),
    ink = Color(0xFFF1F5FB),
    inkSoft = Color(0xFFCFD8EA),
    inkMute = Color(0xFF95A3BD),
    foul = Color(0xFFFF6B8B),
    good = Color(0xFF62F5B8),
)

private val DivePalette = BillardPalette(
    bg = Color(0xFF0D0B0A),
    panel = Color(0xDC120F0E),
    panelElevated = Color(0xEB1E1612),
    accent = Color(0xFFEB9344),
    accentDeep = Color(0xFFC4681E),
    onAccent = Color(0xFF1B0D05),
    accentGlow = Color(0x40EB9344),
    line = Color(0x26F2ECE4),
    lineAccent = Color(0x66EB9344),
    ink = Color(0xFFF2ECE4),
    inkSoft = Color(0xFFD5C9BA),
    inkMute = Color(0xFFA39585),
    foul = Color(0xFFFF6B6B),
    good = Color(0xFF62F5B8),
)

val LocalBillardPalette = staticCompositionLocalOf { ClubPalette }

fun paletteFor(location: String): BillardPalette = when (location) {
    "miami" -> MiamiPalette
    "dive" -> DivePalette
    else -> ClubPalette
}

@Composable
fun BillardTheme(
    location: String = "club",
    content: @Composable () -> Unit,
) {
    val palette = paletteFor(location)
    val scheme = darkColorScheme(
        primary = palette.accent,
        onPrimary = palette.onAccent,
        secondary = palette.accentDeep,
        onSecondary = palette.onAccent,
        background = palette.bg,
        onBackground = palette.ink,
        surface = palette.panelElevated,
        onSurface = palette.ink,
        surfaceVariant = palette.panel,
        onSurfaceVariant = palette.inkSoft,
        outline = palette.line,
        error = palette.foul,
    )
    CompositionLocalProvider(LocalBillardPalette provides palette) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
