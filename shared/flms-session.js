/*
 * File: flms-session.js
 * Application: FLMS Shared Web Core (Staff Web App & Admin Control Panel)
 * Module: Centralized 5-Minute Inactivity Session Manager
 * Purpose: Enforces the strict 5-minute (300s) idle timeout across Staff Web App and
 *          Admin Control Panel with a 60-second countdown warning, cold-reload expiry check,
 *          wall-clock sleep/lock detection, cross-tab sync, and true Firebase signOut + cleanup.
 * Security: Background Firestore snapshot listeners never reset the activity timestamp.
 */

import { FLMS_CONFIG } from "./flms-config.js";

const LAST_ACTIVITY_KEY = "flms_last_activity_ts";
const FORCE_LOGOUT_KEY = "flms_force_logout_ts";

export function clearPersistedSessionActivity() {
  try {
    localStorage.removeItem(LAST_ACTIVITY_KEY);
    localStorage.removeItem(FORCE_LOGOUT_KEY);
  } catch (_) {}
}

export function createInactivityController({ portalName, onWarning, onHideWarning, onTimeout }) {
  const timeoutMs = FLMS_CONFIG.session.inactivityTimeoutMs;
  const warningBeforeMs = FLMS_CONFIG.session.warningBeforeMs;
  const warningThresholdMs = timeoutMs - warningBeforeMs;

  let active = false;
  let lastActivityAt = Date.now();
  let lastBroadcastAt = 0;
  let timerId = null;
  let warningVisible = false;
  let channel = null;

  const activityEvents = ["pointerdown", "mousedown", "keydown", "touchstart", "wheel"];

  function persistActivity(ts, broadcast = true) {
    lastActivityAt = ts;
    try {
      localStorage.setItem(LAST_ACTIVITY_KEY, String(ts));
    } catch (_) {}
    if (broadcast && channel && ts - lastBroadcastAt > 2000) {
      lastBroadcastAt = ts;
      try {
        channel.postMessage({ type: "ACTIVITY", ts, portal: portalName });
      } catch (_) {}
    }
  }

  function handleUserInteraction() {
    if (!active) return;
    if (warningVisible) return;
    persistActivity(Date.now(), true);
  }

  function handleScrollCapture() {
    handleUserInteraction();
  }

  function handleVisibilityChange() {
    if (!active) return;
    evaluateTick();
  }

  function handleWindowFocus() {
    if (!active) return;
    evaluateTick();
  }

  function handleStorageEvent(e) {
    if (!active) return;
    if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
      const ts = Number(e.newValue);
      if (Number.isFinite(ts) && ts > lastActivityAt) {
        lastActivityAt = ts;
        if (warningVisible) {
          warningVisible = false;
          onHideWarning?.();
        }
      }
    } else if (e.key === FORCE_LOGOUT_KEY && e.newValue) {
      triggerTimeout(false);
    }
  }

  async function triggerTimeout(shouldBroadcast = true) {
    if (!active) return;
    stop();
    clearPersistedSessionActivity();
    if (shouldBroadcast) {
      const now = Date.now();
      try {
        localStorage.setItem(FORCE_LOGOUT_KEY, String(now));
      } catch (_) {}
      try {
        channel?.postMessage({ type: "FORCE_LOGOUT", ts: now, portal: portalName });
      } catch (_) {}
    }
    await onTimeout?.();
  }

  function evaluateTick() {
    if (!active) return;
    const elapsed = Date.now() - lastActivityAt;
    if (elapsed >= timeoutMs) {
      triggerTimeout(true);
      return;
    }
    if (elapsed >= warningThresholdMs) {
      const remainingSeconds = Math.max(1, Math.ceil((timeoutMs - elapsed) / 1000));
      warningVisible = true;
      onWarning?.(remainingSeconds);
    } else if (warningVisible) {
      warningVisible = false;
      onHideWarning?.();
    }
  }

  function extendSession() {
    if (!active) return;
    warningVisible = false;
    onHideWarning?.();
    persistActivity(Date.now(), true);
  }

  function markFreshSignIn() {
    persistActivity(Date.now(), true);
  }

  function start(checkColdExpiry = true) {
    stop();
    const now = Date.now();
    if (checkColdExpiry) {
      try {
        const stored = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || "0");
        if (stored > 0 && now - stored >= timeoutMs) {
          active = true;
          triggerTimeout(false);
          return false;
        }
      } catch (_) {}
    }

    active = true;
    warningVisible = false;
    persistActivity(now, true);

    activityEvents.forEach((evt) => window.addEventListener(evt, handleUserInteraction, { passive: true }));
    window.addEventListener("scroll", handleScrollCapture, { passive: true, capture: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("storage", handleStorageEvent);

    if ("BroadcastChannel" in window) {
      try {
        channel = new BroadcastChannel(FLMS_CONFIG.session.channelName);
        channel.onmessage = (msg) => {
          if (!active || !msg?.data) return;
          if (msg.data.type === "ACTIVITY" && msg.data.ts > lastActivityAt) {
            lastActivityAt = msg.data.ts;
            if (warningVisible) {
              warningVisible = false;
              onHideWarning?.();
            }
          } else if (msg.data.type === "FORCE_LOGOUT") {
            triggerTimeout(false);
          }
        };
      } catch (_) {}
    }

    timerId = setInterval(evaluateTick, FLMS_CONFIG.session.tickIntervalMs);
    return true;
  }

  function stop() {
    active = false;
    warningVisible = false;
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    activityEvents.forEach((evt) => window.removeEventListener(evt, handleUserInteraction));
    window.removeEventListener("scroll", handleScrollCapture, { capture: true });
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("focus", handleWindowFocus);
    window.removeEventListener("storage", handleStorageEvent);
    if (channel) {
      try { channel.close(); } catch (_) {}
      channel = null;
    }
    onHideWarning?.();
  }

  return {
    start,
    stop,
    extendSession,
    markFreshSignIn,
    clearPersistedSessionActivity,
    getRemainingMs: () => Math.max(0, timeoutMs - (Date.now() - lastActivityAt))
  };
}
