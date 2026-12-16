package app.wakemate.privatealarm

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Instrumentation placeholder for the real-device alarm flow.
 *
 * Starting playback and asserting audible sound, lock-screen behaviour and Doze
 * delivery needs a physical device and the test sheet in docs/iqoo-device-test.md.
 * This test only proves the app under test starts.
 */
@RunWith(AndroidJUnit4::class)
class AlarmServiceInstrumentationTest {

    @Test
    fun appContextIsAvailable() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assertTrue(context.packageName.endsWith("privatealarm") || context.packageName.endsWith(".debug"))
    }
}
