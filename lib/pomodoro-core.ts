export type TimerStatus = "idle" | "running" | "paused";
export type TimerMode = "work" | "short-break" | "long-break";

export interface TimerState {
  status: TimerStatus;
  mode: TimerMode;
  duration: number;
  startedAt: number | null;
  elapsed: number;
  session: number;
  currentImageIndex: number;
}

export interface UserSettings {
  workDuration: number;
  shortBreakDuration: number;
  longBreakDuration: number;
  longBreakInterval: number;
  soundEnabled: boolean;
  notificationEnabled: boolean;
}

export interface CompletionStep {
  next: TimerState;
  completedMode: TimerMode;
}

export interface ReconcileResult {
  next: TimerState;
  completedSessions: number;
  completedWorkSessions: number;
  lastCompletedMode: TimerMode | null;
}

export const DEFAULT_SETTINGS: UserSettings = {
  workDuration: 25,
  shortBreakDuration: 5,
  longBreakDuration: 15,
  longBreakInterval: 4,
  soundEnabled: true,
  notificationEnabled: false,
};

const MINUTE_TO_MS = 60_000;

export function getDurationMsForMode(mode: TimerMode, settings: UserSettings): number {
  if (mode === "work") {
    return settings.workDuration * MINUTE_TO_MS;
  }

  if (mode === "short-break") {
    return settings.shortBreakDuration * MINUTE_TO_MS;
  }

  return settings.longBreakDuration * MINUTE_TO_MS;
}

export function createInitialTimerState(settings: UserSettings): TimerState {
  return {
    status: "idle",
    mode: "work",
    duration: getDurationMsForMode("work", settings),
    startedAt: null,
    elapsed: 0,
    session: 1,
    currentImageIndex: 0,
  };
}

export function advanceTimerStateAfterCompletion(
  timer: TimerState,
  settings: UserSettings,
  totalImages: number,
): CompletionStep {
  const completedMode = timer.mode;

  if (completedMode === "work") {
    const completedCycle = timer.session >= settings.longBreakInterval;
    const nextMode: TimerMode = completedCycle ? "long-break" : "short-break";
    const nextSession = completedCycle ? 1 : timer.session + 1;

    return {
      completedMode,
      next: {
        ...timer,
        mode: nextMode,
        duration: getDurationMsForMode(nextMode, settings),
        elapsed: 0,
        startedAt: null,
        session: nextSession,
        currentImageIndex:
          totalImages > 0 ? (timer.currentImageIndex + 1) % totalImages : 0,
      },
    };
  }

  return {
    completedMode,
    next: {
      ...timer,
      mode: "work",
      duration: getDurationMsForMode("work", settings),
      elapsed: 0,
      startedAt: null,
    },
  };
}

export function reconcileRunningTimer(
  timer: TimerState,
  settings: UserSettings,
  totalImages: number,
  now: number,
): ReconcileResult {
  if (timer.status !== "running" || timer.startedAt === null) {
    return {
      next: timer,
      completedSessions: 0,
      completedWorkSessions: 0,
      lastCompletedMode: null,
    };
  }

  let carriedElapsed = timer.elapsed + Math.max(0, now - timer.startedAt);
  let workingTimer = { ...timer };
  let completedSessions = 0;
  let completedWorkSessions = 0;
  let lastCompletedMode: TimerMode | null = null;

  while (carriedElapsed >= workingTimer.duration) {
    carriedElapsed -= workingTimer.duration;
    const step = advanceTimerStateAfterCompletion(
      workingTimer,
      settings,
      totalImages,
    );
    workingTimer = step.next;
    lastCompletedMode = step.completedMode;
    completedSessions += 1;

    if (step.completedMode === "work") {
      completedWorkSessions += 1;
    }
  }

  if (completedSessions === 0) {
    return {
      next: timer,
      completedSessions: 0,
      completedWorkSessions: 0,
      lastCompletedMode: null,
    };
  }

  return {
    next: {
      ...workingTimer,
      duration: getDurationMsForMode(workingTimer.mode, settings),
      elapsed: carriedElapsed,
      startedAt: now,
      status: "running",
    },
    completedSessions,
    completedWorkSessions,
    lastCompletedMode,
  };
}

export function modeLabel(mode: TimerMode): string {
  if (mode === "work") {
    return "집중";
  }

  if (mode === "short-break") {
    return "짧은 휴식";
  }

  return "긴 휴식";
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}
