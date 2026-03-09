import {
  createInitialTimerState,
  DEFAULT_SETTINGS,
  getDurationMsForMode,
  type TimerState,
  type UserSettings,
} from "@/lib/pomodoro-core";

const SETTINGS_KEY = "pomodoro:user-settings";
const TIMER_KEY = "pomodoro:timer-state";

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function loadSettings(): UserSettings {
  if (!hasWindow()) {
    return DEFAULT_SETTINGS;
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);

    if (!raw) {
      return DEFAULT_SETTINGS;
    }

    const parsed = JSON.parse(raw) as Partial<UserSettings>;

    return {
      workDuration: sanitizeMinutes(parsed.workDuration, DEFAULT_SETTINGS.workDuration),
      shortBreakDuration: sanitizeMinutes(
        parsed.shortBreakDuration,
        DEFAULT_SETTINGS.shortBreakDuration,
      ),
      longBreakDuration: sanitizeMinutes(
        parsed.longBreakDuration,
        DEFAULT_SETTINGS.longBreakDuration,
      ),
      longBreakInterval: sanitizeInterval(
        parsed.longBreakInterval,
        DEFAULT_SETTINGS.longBreakInterval,
      ),
      soundEnabled:
        typeof parsed.soundEnabled === "boolean"
          ? parsed.soundEnabled
          : DEFAULT_SETTINGS.soundEnabled,
      notificationEnabled:
        typeof parsed.notificationEnabled === "boolean"
          ? parsed.notificationEnabled
          : DEFAULT_SETTINGS.notificationEnabled,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: UserSettings): void {
  if (!hasWindow()) {
    return;
  }

  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadTimerState(settings: UserSettings): TimerState {
  if (!hasWindow()) {
    return createInitialTimerState(settings);
  }

  try {
    const raw = window.localStorage.getItem(TIMER_KEY);

    if (!raw) {
      return createInitialTimerState(settings);
    }

    const parsed = JSON.parse(raw) as Partial<TimerState>;
    const mode = sanitizeMode(parsed.mode);

    return {
      status: sanitizeStatus(parsed.status),
      mode,
      duration: getDurationMsForMode(mode, settings),
      startedAt:
        typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt)
          ? parsed.startedAt
          : null,
      elapsed:
        typeof parsed.elapsed === "number" && Number.isFinite(parsed.elapsed)
          ? Math.max(0, parsed.elapsed)
          : 0,
      session:
        typeof parsed.session === "number" && Number.isInteger(parsed.session)
          ? Math.max(1, Math.min(parsed.session, settings.longBreakInterval))
          : 1,
      currentImageIndex:
        typeof parsed.currentImageIndex === "number" &&
        Number.isInteger(parsed.currentImageIndex)
          ? Math.max(0, parsed.currentImageIndex)
          : 0,
    };
  } catch {
    return createInitialTimerState(settings);
  }
}

export function saveTimerState(timer: TimerState): void {
  if (!hasWindow()) {
    return;
  }

  window.localStorage.setItem(TIMER_KEY, JSON.stringify(timer));
}

function sanitizeMinutes(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.round(value));
}

function sanitizeInterval(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(2, Math.round(value));
}

function sanitizeStatus(value: TimerState["status"] | undefined): TimerState["status"] {
  if (value === "running" || value === "paused" || value === "idle") {
    return value;
  }

  return "idle";
}

function sanitizeMode(value: TimerState["mode"] | undefined): TimerState["mode"] {
  if (value === "work" || value === "short-break" || value === "long-break") {
    return value;
  }

  return "work";
}
