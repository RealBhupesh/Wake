package app.wakemate.privatealarm

import app.wakemate.privatealarm.network.*
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test

class ReceiverContractTest {
    @Test fun exactAndFullScreenAreOptionalButSilentAlarmsAreNotReady() {
        val ready = ReadinessPayload(true, true, false, false, true, true)
        assertTrue(ready.ready)
        assertFalse(ready.copy(notifications = false).ready)
        assertFalse(ready.copy(foregroundService = false).ready)
        assertFalse(ready.copy(dndAllowsAlarms = false).ready)
        assertFalse(ready.copy(alarmVolumeAudible = false).ready)
        val content = apiJson.encodeToString(ReadinessPayload.serializer(), ready)
        assertEquals(setOf("notifications", "foregroundService", "fullScreen", "exactAlarm", "dndAllowsAlarms", "alarmVolumeAudible"),
            apiJson.parseToJsonElement(content).jsonObject.keys)
    }

    @Test fun readinessIsNotAFullPolicyAndCanReportStaleSettings() {
        val result = apiJson.decodeFromString<ApiEnvelope<ReadinessResult>>(
            """{"result":{"deviceId":"abc","ready":true,"readiness":{},"policyRevision":4,"armed":false,"stalePolicy":true}}""",
        )
        assertTrue(result.result!!.stalePolicy)
        assertFalse(result.result!!.armed)
    }

    @Test fun policyPatchOmitsUnsetFieldsInsteadOfSendingNull() {
        val content = apiJson.encodeToString(SetPolicyRequest.serializer(), SetPolicyRequest(5, armed = false))
        assertEquals(setOf("expectedRevision", "armed"), apiJson.parseToJsonElement(content).jsonObject.keys)
    }

    @Test fun pendingApprovalIncludesTheFriendButDoesNotImplyActive() {
        val state = apiJson.decodeFromString<MyState>(
            """{"role":"receiver","pair":{"pairId":"abc","status":"PENDING","pairEpoch":1,"controllerDisplayName":"June"},
                "receiver":{"pendingPairId":"abc","device":null},"session":null}""",
        )
        assertEquals("June", state.pair?.controllerDisplayName)
        assertEquals(state.receiver?.pendingPairId, state.pair?.pairId)
        assertFalse(state.receiver!!.armed)
    }
}
