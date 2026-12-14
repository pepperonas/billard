package io.celox.billard.ui

import io.celox.billard.ui.CueBarMath.CANCEL_RATIO
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CueBarMathTest {
    @Test fun zoneIsTenPercentOrMin() {
        assertEquals(120f, CueBarMath.zonePx(1000f, 120f), 0f)
        assertEquals(200f, CueBarMath.zonePx(2000f, 120f), 0f)
    }

    @Test fun noPullBelowGrip() {
        assertFalse(CueBarMath.onGrip(250f, 200f))
        assertTrue(CueBarMath.onGrip(150f, 200f))
        assertTrue(CueBarMath.onGrip(0f, 200f))
        assertFalse(CueBarMath.onGrip(-1f, 200f))
    }

    @Test fun zoneIsNull() {
        assertNull(CueBarMath.ratioAt(150f, 1000f, 200f))
        assertNull(CueBarMath.ratioAt(200f, 1000f, 200f))
        assertNull(CueBarMath.ratioAt(-50f, 1000f, 200f))
    }

    @Test fun ratioRange() {
        assertEquals(CANCEL_RATIO, CueBarMath.ratioAt(200.0001f, 1000f, 200f)!!, 1e-4f)
        assertEquals(1f, CueBarMath.ratioAt(1000f, 1000f, 200f)!!, 1e-6f)
        assertEquals(CANCEL_RATIO + (1 - CANCEL_RATIO) * .5f, CueBarMath.ratioAt(600f, 1000f, 200f)!!, 1e-6f)
        assertEquals(1f, CueBarMath.ratioAt(1500f, 1000f, 200f)!!, 0f)
        assertEquals(0.01f / 0.35f, CANCEL_RATIO, 0f)
    }

    @Test fun ticksEveryFivePercent() {
        assertEquals(0, CueBarMath.ticks(0.049f))
        assertEquals(1, CueBarMath.ticks(0.05f))
        assertEquals(20, CueBarMath.ticks(1f))
        assertEquals(0, CueBarMath.ticks(null))
    }

    @Test fun wheelTurnIsFine() {
        assertEquals(-0.025f, CueBarMath.wheelTurn(100f), 1e-6f)
        assertEquals(0.0025f, CueBarMath.wheelTurn(-10f), 1e-7f)
    }
}
