/*
 * File: SessionTimeoutManager.kt
 * Application: FLMS Android App
 * Module: Centralized 5-Minute Inactivity Session Timeout Controller
 * Purpose: Enforces the 300-second (5-minute) idle timeout across all authenticated screens,
 *          showing a 60-second countdown warning at 4 minutes, recalculating elapsed wall-clock
 *          time on foreground/unlock AND cold process restarts via persistent timestamp store,
 *          and never resetting from background Firestore listeners.
 */

package com.example.auth

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.ceil

data class SessionTimeoutUiState(
    val isActive: Boolean = false,
    val showWarning: Boolean = false,
    val remainingSeconds: Long = 300L,
    val warningSecondsLeft: Long = 60L
)

interface SessionActivityStore {
    fun getLastInteractionMs(): Long?
    fun setLastInteractionMs(epochMs: Long)
    fun clearLastInteractionMs()
}

class InMemorySessionActivityStore : SessionActivityStore {
    private var storedMs: Long? = null
    override fun getLastInteractionMs(): Long? = storedMs
    override fun setLastInteractionMs(epochMs: Long) {
        storedMs = epochMs
    }
    override fun clearLastInteractionMs() {
        storedMs = null
    }
}

class SharedPrefsSessionActivityStore(context: Context) : SessionActivityStore {
    private val prefs = context.applicationContext
        .getSharedPreferences("flms_session_tracker_v1", Context.MODE_PRIVATE)

    override fun getLastInteractionMs(): Long? {
        if (!prefs.contains(KEY_LAST_INTERACTION_MS)) return null
        val value = prefs.getLong(KEY_LAST_INTERACTION_MS, -1L)
        return value.takeIf { it > 0L }
    }

    override fun setLastInteractionMs(epochMs: Long) {
        prefs.edit().putLong(KEY_LAST_INTERACTION_MS, epochMs).apply()
    }

    override fun clearLastInteractionMs() {
        prefs.edit().remove(KEY_LAST_INTERACTION_MS).apply()
    }

    private companion object {
        const val KEY_LAST_INTERACTION_MS = "last_interaction_epoch_ms"
    }
}

object SessionTimeoutPolicy {
    const val INACTIVITY_TIMEOUT_MS: Long = 5L * 60L * 1000L // 300,000 ms (5 minutes)
    const val WARNING_BEFORE_MS: Long = 60L * 1000L         // 60,000 ms (warning starts at 4:00)
    const val WARNING_THRESHOLD_MS: Long = INACTIVITY_TIMEOUT_MS - WARNING_BEFORE_MS

    fun evaluate(
        lastInteractionMs: Long,
        nowMs: Long,
        timeoutMs: Long = INACTIVITY_TIMEOUT_MS,
        warningBeforeMs: Long = WARNING_BEFORE_MS
    ): SessionEvaluation {
        val elapsed = (nowMs - lastInteractionMs).coerceAtLeast(0L)
        if (elapsed >= timeoutMs) {
            return SessionEvaluation(expired = true, showWarning = false, remainingSeconds = 0L)
        }
        val remainingSec = ceil((timeoutMs - elapsed) / 1000.0).toLong().coerceAtLeast(1L)
        val threshold = (timeoutMs - warningBeforeMs).coerceAtLeast(0L)
        return SessionEvaluation(
            expired = false,
            showWarning = elapsed >= threshold,
            remainingSeconds = remainingSec
        )
    }

    data class SessionEvaluation(
        val expired: Boolean,
        val showWarning: Boolean,
        val remainingSeconds: Long
    )
}

class SessionTimeoutManager(
    private val clockMs: () -> Long = { System.currentTimeMillis() },
    private val timeoutMs: Long = SessionTimeoutPolicy.INACTIVITY_TIMEOUT_MS,
    private val warningBeforeMs: Long = SessionTimeoutPolicy.WARNING_BEFORE_MS,
    private val activityStore: SessionActivityStore = InMemorySessionActivityStore()
) {
    private val _state = MutableStateFlow(SessionTimeoutUiState())
    val state: StateFlow<SessionTimeoutUiState> = _state.asStateFlow()

    private var lastInteractionAtMs: Long = clockMs()
    private var lastPersistedAtMs: Long = 0L
    private var monitorJob: Job? = null
    private var active: Boolean = false
    private var onExpireCallback: (() -> Unit)? = null

    /** Must be called upon fresh interactive authentication so no stale timestamp triggers timeout. */
    fun markFreshLogin() {
        val now = clockMs()
        lastInteractionAtMs = now
        lastPersistedAtMs = now
        activityStore.setLastInteractionMs(now)
    }

    fun start(scope: CoroutineScope, onExpire: () -> Unit) {
        stop(clearPersisted = false)
        val now = clockMs()
        val persisted = activityStore.getLastInteractionMs()
        if (persisted != null) {
            val coldEval = SessionTimeoutPolicy.evaluate(
                lastInteractionMs = persisted,
                nowMs = now,
                timeoutMs = timeoutMs,
                warningBeforeMs = warningBeforeMs
            )
            if (coldEval.expired) {
                activityStore.clearLastInteractionMs()
                onExpire()
                return
            }
            lastInteractionAtMs = persisted
        } else {
            lastInteractionAtMs = now
            lastPersistedAtMs = now
            activityStore.setLastInteractionMs(now)
        }

        active = true
        onExpireCallback = onExpire
        evaluateNow()
        monitorJob = scope.launch {
            while (isActive && active) {
                delay(1000L)
                evaluateNow()
            }
        }
    }

    /** Called strictly by real user UI input (never by background Firestore snapshot listeners). */
    fun onUserInteraction() {
        if (!active) return
        // Once the 60s countdown dialog is visible, require explicit "Stay Signed In" tap
        if (_state.value.showWarning) return
        val now = clockMs()
        lastInteractionAtMs = now
        if (now - lastPersistedAtMs >= 1000L) {
            lastPersistedAtMs = now
            activityStore.setLastInteractionMs(now)
        }
    }

    fun extendSession() {
        if (!active) return
        val now = clockMs()
        lastInteractionAtMs = now
        lastPersistedAtMs = now
        activityStore.setLastInteractionMs(now)
        _state.value = SessionTimeoutUiState(
            isActive = true,
            showWarning = false,
            remainingSeconds = timeoutMs / 1000L,
            warningSecondsLeft = warningBeforeMs / 1000L
        )
    }

    /** Evaluates elapsed wall-clock time immediately (critical after screen lock or app resume). */
    fun evaluateNow() {
        if (!active) return
        val eval = SessionTimeoutPolicy.evaluate(
            lastInteractionMs = lastInteractionAtMs,
            nowMs = clockMs(),
            timeoutMs = timeoutMs,
            warningBeforeMs = warningBeforeMs
        )
        if (eval.expired) {
            val cb = onExpireCallback
            stop(clearPersisted = true)
            cb?.invoke()
            return
        }
        _state.value = SessionTimeoutUiState(
            isActive = true,
            showWarning = eval.showWarning,
            remainingSeconds = eval.remainingSeconds,
            warningSecondsLeft = if (eval.showWarning) eval.remainingSeconds else warningBeforeMs / 1000L
        )
    }

    fun stop(clearPersisted: Boolean = false) {
        active = false
        monitorJob?.cancel()
        monitorJob = null
        onExpireCallback = null
        if (clearPersisted) {
            lastPersistedAtMs = 0L
            activityStore.clearLastInteractionMs()
        }
        _state.value = SessionTimeoutUiState(isActive = false)
    }
}
