package io.celox.billard.ui

import kotlin.math.floor
import kotlin.math.max

/**
 * Geometry of the cue bar and the fine wheel (pure, unit-tested). Positions are in px from the bar's top edge.
 * The bar's top [zonePx] is the grip and the abort zone: a pull starts only there, releasing there cancels.
 * Below it the finger maps linearly from the engine's smallest pull ([CANCEL_RATIO] of PULL_MAX) to the full pull.
 */
object CueBarMath {
    /** The engine's smallest pull, CANCEL_PULL / PULL_MAX (client/src/input/aim.ts, shared/game/cue-reach.ts). */
    const val CANCEL_RATIO = 0.01f / 0.35f

    /** Aim-camera turn per px of sideways drag (TURN_PER_PX) times the fine factor (FINE), rad per dp. */
    private const val WHEEL_RAD_PER_DP = 0.0025f * 0.1f

    /** The abort zone: the top 10 % of the bar, at least [minZonePx]. */
    fun zonePx(barPx: Float, minZonePx: Float): Float = max(barPx * .1f, minZonePx)

    /** A pull may only start on the grip (inside the abort zone). */
    fun onGrip(yPx: Float, zonePx: Float): Boolean = yPx in 0f..zonePx

    /** The pull ratio (0..1) at [yPx], or null inside (or above) the abort zone. */
    fun ratioAt(yPx: Float, barPx: Float, zonePx: Float): Float? {
        if (yPx <= zonePx) return null
        val t = ((yPx - zonePx) / (barPx - zonePx)).coerceIn(0f, 1f)
        return (CANCEL_RATIO + (1 - CANCEL_RATIO) * t).coerceIn(CANCEL_RATIO, 1f)
    }

    /** Full 5 % steps reached; a change between two moves is one haptic tick. */
    fun ticks(ratio: Float?): Int = if (ratio == null) 0 else floor(ratio * 20f + 1e-4f).toInt()

    /** Aim turn (rad) for a sideways wheel drag of [dxDp]; same sign as a sideways drag in the aim camera. */
    fun wheelTurn(dxDp: Float): Float = -dxDp * WHEEL_RAD_PER_DP
}
