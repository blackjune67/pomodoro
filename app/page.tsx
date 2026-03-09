"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import Image from "next/image";
import {
  addBackgroundImage,
  deleteBackgroundImage,
  listBackgroundImages,
  updateBackgroundImageOrders,
  type BackgroundImage,
} from "@/lib/background-db";
import {
  createInitialTimerState,
  DEFAULT_SETTINGS,
  formatTime,
  getDurationMsForMode,
  modeLabel,
  reconcileRunningTimer,
  type TimerMode,
  type TimerState,
  type UserSettings,
} from "@/lib/pomodoro-core";
import {
  loadSettings,
  loadTimerState,
  saveSettings,
  saveTimerState,
} from "@/lib/local-storage";

interface BackgroundImageWithUrl extends BackgroundImage {
  url: string;
}

const MAX_IMAGE_COUNT = 20;
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
const CROSSFADE_MS = 1_800;
const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export default function Home() {
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [timer, setTimer] = useState<TimerState>(() =>
    createInitialTimerState(DEFAULT_SETTINGS),
  );
  const [images, setImages] = useState<BackgroundImageWithUrl[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [ready, setReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [imagePanelOpen, setImagePanelOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);
  const [backgroundLayers, setBackgroundLayers] = useState<{
    current: string | null;
    previous: string | null;
  }>({
    current: null,
    previous: null,
  });

  const audioContextRef = useRef<AudioContext | null>(null);
  const imageUrlRef = useRef<string[]>([]);

  const cleanupObjectUrls = useCallback(() => {
    imageUrlRef.current.forEach((url) => URL.revokeObjectURL(url));
    imageUrlRef.current = [];
  }, []);

  const showFlashMessage = useCallback((message: string) => {
    setFlashMessage(message);
  }, []);

  const playCompletionSound = useCallback(() => {
    if (typeof window === "undefined") {
      return;
    }

    try {
      const context =
        audioContextRef.current ??
        new window.AudioContext({
          sampleRate: 44_100,
        });
      audioContextRef.current = context;

      const oscillator = context.createOscillator();
      const gainNode = context.createGain();

      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, context.currentTime);
      gainNode.gain.setValueAtTime(0.0001, context.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(
        0.18,
        context.currentTime + 0.03,
      );
      gainNode.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.35);

      oscillator.connect(gainNode);
      gainNode.connect(context.destination);

      oscillator.start();
      oscillator.stop(context.currentTime + 0.38);
    } catch {
      showFlashMessage("사운드 재생에 실패했습니다.");
    }
  }, [showFlashMessage]);

  const sendCompletionNotification = useCallback(
    (currentSettings: UserSettings, body: string) => {
      if (!currentSettings.notificationEnabled || typeof window === "undefined") {
        return;
      }

      if (!("Notification" in window)) {
        showFlashMessage("이 브라우저는 알림 API를 지원하지 않습니다.");
        return;
      }

      if (Notification.permission !== "granted") {
        return;
      }

      new Notification("Pomodoro 완료", { body });
    },
    [showFlashMessage],
  );

  const emitCompletionFeedback = useCallback(
    (
      currentSettings: UserSettings,
      completedSessions: number,
      lastCompletedMode: TimerMode | null,
      nextMode: TimerMode,
    ) => {
      if (completedSessions <= 0) {
        return;
      }

      if (currentSettings.soundEnabled) {
        playCompletionSound();
      }

      if (completedSessions === 1 && lastCompletedMode) {
        sendCompletionNotification(
          currentSettings,
          `${modeLabel(lastCompletedMode)} 완료. 다음: ${modeLabel(nextMode)}`,
        );
        return;
      }

      sendCompletionNotification(
        currentSettings,
        `${completedSessions}개 세션이 진행됨. 현재 모드: ${modeLabel(nextMode)}`,
      );
    },
    [playCompletionSound, sendCompletionNotification],
  );

  const loadImages = useCallback(async (): Promise<BackgroundImageWithUrl[]> => {
    try {
      const records = await listBackgroundImages();
      cleanupObjectUrls();

      const rows = records.map((row) => ({
        ...row,
        url: URL.createObjectURL(row.blob),
      }));

      imageUrlRef.current = rows.map((row) => row.url);
      setImages(rows);
      return rows;
    } catch {
      setImages([]);
      showFlashMessage("이미지 목록을 불러오지 못했습니다.");
      return [];
    }
  }, [cleanupObjectUrls, showFlashMessage]);

  useEffect(() => {
    let mounted = true;

    const initialize = async () => {
      const restoredSettings = loadSettings();
      const restoredTimer = loadTimerState(restoredSettings);
      const loadedImages = await loadImages();

      if (!mounted) {
        return;
      }

      const imageCount = loadedImages.length;
      const normalizedTimer: TimerState = {
        ...restoredTimer,
        duration: getDurationMsForMode(restoredTimer.mode, restoredSettings),
        currentImageIndex:
          imageCount > 0 ? restoredTimer.currentImageIndex % imageCount : 0,
      };

      const reconciled = reconcileRunningTimer(
        normalizedTimer,
        restoredSettings,
        imageCount,
        Date.now(),
      );

      setSettings(restoredSettings);
      setTimer(reconciled.next);
      setNowTick(Date.now());
      setReady(true);

      if (reconciled.completedSessions > 0) {
        emitCompletionFeedback(
          restoredSettings,
          reconciled.completedSessions,
          reconciled.lastCompletedMode,
          reconciled.next.mode,
        );
      }
    };

    void initialize();

    return () => {
      mounted = false;
      cleanupObjectUrls();
      audioContextRef.current?.close().catch(() => undefined);
    };
  }, [cleanupObjectUrls, emitCompletionFeedback, loadImages]);

  useEffect(() => {
    if (!flashMessage) {
      return;
    }

    const timeoutId = window.setTimeout(() => setFlashMessage(null), 3_200);
    return () => window.clearTimeout(timeoutId);
  }, [flashMessage]);

  useEffect(() => {
    if (!ready) {
      return;
    }

    saveSettings(settings);
  }, [ready, settings]);

  useEffect(() => {
    if (!ready) {
      return;
    }

    saveTimerState(timer);
  }, [ready, timer]);

  useEffect(() => {
    if (!ready || timer.status !== "running") {
      return;
    }

    const intervalId = window.setInterval(() => {
      const now = Date.now();
      setNowTick(now);

      setTimer((previous) => {
        const reconciled = reconcileRunningTimer(previous, settings, images.length, now);

        if (reconciled.completedSessions > 0) {
          emitCompletionFeedback(
            settings,
            reconciled.completedSessions,
            reconciled.lastCompletedMode,
            reconciled.next.mode,
          );
        }

        return reconciled.next;
      });
    }, 250);

    return () => window.clearInterval(intervalId);
  }, [emitCompletionFeedback, images.length, ready, settings, timer.status]);

  useEffect(() => {
    if (!ready) {
      return;
    }

    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        return;
      }

      const now = Date.now();
      setNowTick(now);

      setTimer((previous) => {
        const reconciled = reconcileRunningTimer(previous, settings, images.length, now);

        if (reconciled.completedSessions > 0) {
          emitCompletionFeedback(
            settings,
            reconciled.completedSessions,
            reconciled.lastCompletedMode,
            reconciled.next.mode,
          );
        }

        return reconciled.next;
      });
    };

    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [emitCompletionFeedback, images.length, ready, settings]);

  useEffect(() => {
    setTimer((previous) => {
      const boundedImageIndex =
        images.length > 0
          ? Math.min(previous.currentImageIndex, images.length - 1)
          : 0;

      if (boundedImageIndex === previous.currentImageIndex) {
        return previous;
      }

      return {
        ...previous,
        currentImageIndex: boundedImageIndex,
      };
    });
  }, [images.length]);

  const activeBackgroundUrl = useMemo(() => {
    if (images.length === 0) {
      return null;
    }

    return images[timer.currentImageIndex % images.length]?.url ?? null;
  }, [images, timer.currentImageIndex]);

  useEffect(() => {
    if (!activeBackgroundUrl) {
      setBackgroundLayers({
        current: null,
        previous: null,
      });
      return;
    }

    setBackgroundLayers((previous) => {
      if (!previous.current) {
        return { current: activeBackgroundUrl, previous: null };
      }

      if (previous.current === activeBackgroundUrl) {
        return previous;
      }

      return {
        current: activeBackgroundUrl,
        previous: previous.current,
      };
    });

    const timeoutId = window.setTimeout(() => {
      setBackgroundLayers((previous) => ({
        current: previous.current,
        previous: null,
      }));
    }, CROSSFADE_MS);

    return () => window.clearTimeout(timeoutId);
  }, [activeBackgroundUrl]);

  const remainingMs = useMemo(() => {
    const runningElapsed =
      timer.status === "running" && timer.startedAt !== null
        ? timer.elapsed + Math.max(0, nowTick - timer.startedAt)
        : timer.elapsed;

    return Math.max(0, timer.duration - runningElapsed);
  }, [nowTick, timer.duration, timer.elapsed, timer.startedAt, timer.status]);

  const applySettingsPatch = useCallback((patch: Partial<UserSettings>) => {
    setSettings((previousSettings) => {
      const nextSettings: UserSettings = {
        ...previousSettings,
        ...patch,
      };

      setTimer((previousTimer) => {
        const nextDuration = getDurationMsForMode(previousTimer.mode, nextSettings);

        if (nextDuration === previousTimer.duration) {
          return previousTimer;
        }

        return {
          ...previousTimer,
          duration: nextDuration,
          elapsed: Math.min(previousTimer.elapsed, nextDuration),
          session: Math.min(previousTimer.session, nextSettings.longBreakInterval),
        };
      });

      return nextSettings;
    });
  }, []);

  const handleTimerToggle = useCallback(() => {
    const now = Date.now();

    setNowTick(now);
    setTimer((previous) => {
      if (previous.status === "running") {
        return {
          ...previous,
          status: "paused",
          startedAt: null,
          elapsed:
            previous.startedAt !== null
              ? previous.elapsed + Math.max(0, now - previous.startedAt)
              : previous.elapsed,
        };
      }

      if (previous.status === "paused") {
        return {
          ...previous,
          status: "running",
          startedAt: now,
        };
      }

      return {
        ...previous,
        status: "running",
        startedAt: now,
        elapsed: 0,
      };
    });
  }, []);

  const handleReset = useCallback(() => {
    setNowTick(Date.now());
    setTimer((previous) => ({
      ...createInitialTimerState(settings),
      currentImageIndex: previous.currentImageIndex,
    }));
  }, [settings]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      showFlashMessage("이 브라우저에서는 알림을 지원하지 않습니다.");
      applySettingsPatch({ notificationEnabled: false });
      return;
    }

    const permission = await Notification.requestPermission();

    if (permission !== "granted") {
      showFlashMessage("알림 권한이 거부되어 알림을 비활성화했습니다.");
      applySettingsPatch({ notificationEnabled: false });
      return;
    }

    applySettingsPatch({ notificationEnabled: true });
    showFlashMessage("브라우저 알림을 활성화했습니다.");
  }, [applySettingsPatch, showFlashMessage]);

  const uploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);

      if (files.length === 0) {
        return;
      }

      if (images.length >= MAX_IMAGE_COUNT) {
        showFlashMessage("이미지는 최대 20장까지 저장할 수 있습니다.");
        return;
      }

      setUploading(true);

      const acceptedFiles: File[] = [];
      const errors: string[] = [];
      const availableSlots = MAX_IMAGE_COUNT - images.length;
      let savedCount = 0;

      files.forEach((file) => {
        if (!ACCEPTED_TYPES.has(file.type)) {
          errors.push(`${file.name}: JPEG/PNG/WebP만 업로드 가능합니다.`);
          return;
        }

        if (file.size > MAX_IMAGE_SIZE_BYTES) {
          errors.push(`${file.name}: 5MB를 초과했습니다.`);
          return;
        }

        if (acceptedFiles.length >= availableSlots) {
          errors.push(`${file.name}: 최대 20장 제한으로 제외되었습니다.`);
          return;
        }

        acceptedFiles.push(file);
      });

      if (acceptedFiles.length === 0) {
        setUploading(false);
        showFlashMessage(errors[0] ?? "업로드 가능한 이미지가 없습니다.");
        return;
      }

      try {
        const baseOrder = images.length;

        for (const [index, file] of acceptedFiles.entries()) {
          await addBackgroundImage(file, baseOrder + index);
        }

        savedCount = acceptedFiles.length;
        await loadImages();
      } catch {
        showFlashMessage("이미지 저장 중 오류가 발생했습니다.");
      } finally {
        setUploading(false);

        if (errors.length > 0) {
          if (savedCount > 0) {
            showFlashMessage(`${savedCount}개 저장됨, 일부 제외: ${errors[0]}`);
          } else {
            showFlashMessage(errors[0]);
          }
        } else if (savedCount > 0) {
          showFlashMessage(`${savedCount}개 이미지를 저장했습니다.`);
        }
      }
    },
    [images.length, loadImages, showFlashMessage],
  );

  const handleDropUpload = useCallback(
    async (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setDropActive(false);
      await uploadFiles(event.dataTransfer.files);
    },
    [uploadFiles],
  );

  const handleDeleteImage = useCallback(
    async (id: string) => {
      try {
        await deleteBackgroundImage(id);

        const remaining = images.filter((image) => image.id !== id);
        await updateBackgroundImageOrders(
          remaining.map((image, index) => ({ id: image.id, order: index })),
        );

        await loadImages();
      } catch {
        showFlashMessage("이미지 삭제에 실패했습니다.");
      }
    },
    [images, loadImages, showFlashMessage],
  );

  const handleImageDropReorder = useCallback(
    async (targetId: string) => {
      if (!draggingId || draggingId === targetId) {
        setDraggingId(null);
        return;
      }

      const sourceIndex = images.findIndex((image) => image.id === draggingId);
      const targetIndex = images.findIndex((image) => image.id === targetId);

      if (sourceIndex < 0 || targetIndex < 0) {
        setDraggingId(null);
        return;
      }

      const nextImages = [...images];
      const [moved] = nextImages.splice(sourceIndex, 1);
      nextImages.splice(targetIndex, 0, moved);

      setImages(
        nextImages.map((image, index) => ({
          ...image,
          order: index,
        })),
      );

      setDraggingId(null);

      try {
        await updateBackgroundImageOrders(
          nextImages.map((image, index) => ({ id: image.id, order: index })),
        );
      } catch {
        showFlashMessage("순서 변경 저장에 실패했습니다.");
        await loadImages();
      }
    },
    [draggingId, images, loadImages, showFlashMessage],
  );

  const primaryButtonText =
    timer.status === "running"
      ? "일시정지"
      : timer.status === "paused"
        ? "재개"
        : "시작";

  return (
    <div className="pomodoro-app">
      <div className="background-fallback" />

      {backgroundLayers.previous && (
        <div
          className="background-layer"
          style={{
            backgroundImage: `url(${backgroundLayers.previous})`,
            opacity: 0,
            transitionDuration: `${CROSSFADE_MS}ms`,
          }}
        />
      )}

      {backgroundLayers.current && (
        <div
          className="background-layer"
          style={{
            backgroundImage: `url(${backgroundLayers.current})`,
            opacity: 1,
            transitionDuration: `${CROSSFADE_MS}ms`,
          }}
        />
      )}

      <div className="overlay-gradient" />

      <main className="content-shell">
        <section className="timer-card">
          <p className="mode-text">{modeLabel(timer.mode)}</p>
          <h1 className="time-text">{formatTime(remainingMs)}</h1>
          <p className="session-text">
            세션 {timer.session}/{settings.longBreakInterval}
          </p>

          <div className="timer-actions">
            <button className="action-btn action-btn-primary" onClick={handleTimerToggle}>
              {primaryButtonText}
            </button>
            <button className="action-btn" onClick={handleReset}>
              초기화
            </button>
          </div>

          {!ready && <p className="hint-text">상태를 복원하는 중...</p>}
        </section>

        <section className="fab-wrap">
          <button
            className="fab-btn"
            onClick={() => setSettingsOpen((previous) => !previous)}
          >
            설정
          </button>
          <button
            className="fab-btn"
            onClick={() => setImagePanelOpen((previous) => !previous)}
          >
            이미지
          </button>
        </section>
      </main>

      {settingsOpen && (
        <aside className="panel settings-panel">
          <h2>타이머 설정</h2>

          <label>
            집중 시간(분)
            <input
              type="number"
              min={1}
              value={settings.workDuration}
              onChange={(event) =>
                applySettingsPatch({
                  workDuration: Math.max(1, Number(event.target.value) || 1),
                })
              }
            />
          </label>

          <label>
            짧은 휴식(분)
            <input
              type="number"
              min={1}
              value={settings.shortBreakDuration}
              onChange={(event) =>
                applySettingsPatch({
                  shortBreakDuration: Math.max(1, Number(event.target.value) || 1),
                })
              }
            />
          </label>

          <label>
            긴 휴식(분)
            <input
              type="number"
              min={1}
              value={settings.longBreakDuration}
              onChange={(event) =>
                applySettingsPatch({
                  longBreakDuration: Math.max(1, Number(event.target.value) || 1),
                })
              }
            />
          </label>

          <label>
            긴 휴식 주기
            <input
              type="number"
              min={2}
              value={settings.longBreakInterval}
              onChange={(event) =>
                applySettingsPatch({
                  longBreakInterval: Math.max(2, Number(event.target.value) || 2),
                })
              }
            />
          </label>

          <label className="switch-row">
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(event) =>
                applySettingsPatch({
                  soundEnabled: event.target.checked,
                })
              }
            />
            완료 사운드
          </label>

          <label className="switch-row">
            <input
              type="checkbox"
              checked={settings.notificationEnabled}
              onChange={async (event) => {
                if (event.target.checked) {
                  await requestNotificationPermission();
                  return;
                }

                applySettingsPatch({ notificationEnabled: false });
              }}
            />
            브라우저 알림
          </label>
        </aside>
      )}

      {imagePanelOpen && (
        <aside className="panel image-panel">
          <h2>배경 이미지 관리</h2>
          <p className="meta-text">
            {images.length}/{MAX_IMAGE_COUNT}장 사용 중 · JPEG/PNG/WebP · 최대 5MB
          </p>

          <label
            className={`upload-zone ${dropActive ? "upload-zone-active" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDropActive(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setDropActive(false);
            }}
            onDrop={async (event) => {
              event.stopPropagation();
              await handleDropUpload(event);
            }}
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploading}
              onChange={async (event) => {
                if (!event.target.files) {
                  return;
                }

                await uploadFiles(event.target.files);
                event.currentTarget.value = "";
              }}
            />
            {uploading ? "업로드 중..." : "파일 선택 또는 여기에 드래그"}
          </label>

          <ul className="image-list">
            {images.length === 0 && (
              <li className="empty-item">등록된 이미지가 없습니다.</li>
            )}

            {images.map((image, index) => (
              <li
                key={image.id}
                draggable
                className="image-item"
                onDragStart={() => setDraggingId(image.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={async () => {
                  await handleImageDropReorder(image.id);
                }}
                onDragEnd={() => setDraggingId(null)}
              >
                <Image
                  src={image.url}
                  alt={`배경 ${index + 1}`}
                  width={60}
                  height={44}
                  unoptimized
                />
                <div className="image-item-meta">
                  <span>{index + 1}번</span>
                  <button onClick={() => handleDeleteImage(image.id)}>삭제</button>
                </div>
              </li>
            ))}
          </ul>
        </aside>
      )}

      {flashMessage && <div className="flash-message">{flashMessage}</div>}
    </div>
  );
}
