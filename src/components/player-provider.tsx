"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import {
  ClockTracker,
  computePlayheadMs,
  getOrCreateDeviceId,
  getPartyWebSocketUrl,
} from "@/lib/party/clock";
import type {
  PartyChatMessage,
  PartyMemberView,
  PartySnapshot,
  PartyStateWire,
  PartyTrack,
} from "@/lib/party/types";
import { loadYouTubeIframeApi, type YTPlayerInstance } from "@/lib/youtube-iframe";
import {
  measurePlayerSurface,
  type PlayerRectSnapshot,
  type PlayerSurfaceKind,
} from "@/lib/player-morph";

export type Track = {
  id: string;
  title: string;
  artist: string;
  durationSeconds: number;
  genre?: { name: string } | string;
  sourceType?: string;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
  addedBy?: string | null;
  votes?: number;
  votedBy?: string[];
};

type PartyCreds = { code: string; token: string };

export type RepeatMode = "off" | "all" | "one";

function pickNextIndex(
  curIdx: number,
  len: number,
  isShuffle: boolean,
  mode: RepeatMode,
  isManualNext: boolean,
): number {
  if (len <= 0) return -1;
  if (mode === "one" && !isManualNext) return curIdx >= 0 ? curIdx : 0;
  if (isShuffle) {
    if (len === 1) return mode === "all" ? 0 : -1;
    let r = Math.floor(Math.random() * (len - 1));
    if (r >= curIdx) r++;
    return r;
  }
  if (curIdx + 1 < len) return curIdx + 1;
  if (mode === "all") return 0;
  return -1;
}

function pickPrevIndex(curIdx: number, len: number, isShuffle: boolean, mode: RepeatMode): number {
  if (len <= 0) return -1;
  if (curIdx > 0) return curIdx - 1;
  if (mode === "all") return len - 1;
  if (isShuffle && len > 1) {
    let r = Math.floor(Math.random() * (len - 1));
    if (r >= curIdx) r++;
    return r;
  }
  return -1;
}

type PlayerContextValue = {
  current: Track | null;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  setVolume: (value: number) => void;
  shuffle: boolean;
  repeatMode: RepeatMode;
  radioAutoplay: boolean;
  radioLoading: boolean;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  toggleRadioAutoplay: () => void;
  fullScreenOpen: boolean;
  setFullScreenOpen: (open: boolean) => void;
  play: (track: Track) => void;
  playQueue: (tracks: Track[], startIndex?: number) => void;
  playQueueIndex: (index: number) => void;
  addToQueue: (track: Track) => void;
  addManyToQueue: (tracks: Track[], addedByLabel?: string) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  voteQueueItem: (index: number) => void;
  clearQueue: () => void;
  next: () => void;
  previous: () => void;
  toggle: () => void;
  seek: (value: number) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
  heroCardRef: RefObject<HTMLElement | null>;
  heroCoverRef: RefObject<HTMLDivElement | null>;
  captureMorphSurface: (
    kind: PlayerSurfaceKind,
    barEl: HTMLElement | null,
    coverEl: HTMLElement | null,
  ) => void;
  consumeMorphSource: (targetKind: PlayerSurfaceKind) => PlayerRectSnapshot | null;

  // Listen Together / Party Sync
  party: PartySnapshot | null;
  partyMember: PartyMemberView | null;
  partyConnected: boolean;
  partyError: string;
  partyChat: PartyChatMessage[];
  clockRttMs: number | null;
  createParty: (maxMembers?: number) => Promise<string | null>;
  joinParty: (rawCode: string, existingToken?: string) => Promise<boolean>;
  leaveParty: () => Promise<void>;
  sendPartyControl: (action: string, payload?: Record<string, unknown>) => void;
  sendPartyChat: (message: string) => boolean;
};

const PARTY_STORAGE_KEY = "soniccloud_active_party";
const RADIO_STORAGE_KEY = "soniccloud_radio_autoplay";
const EXPLICIT_DRIFT_TOLERANCE_SEC = 0.75;
const AUDIO_HEARTBEAT_DRIFT_SEC = 1.25;
const YT_HEARTBEAT_DRIFT_SEC = 2.5;
const HEARTBEAT_LOAD_GRACE_MS = 6_000;
const HEARTBEAT_SEEK_COOLDOWN_MS = 12_000;

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function usePlayer() {
  const value = useContext(PlayerContext);
  if (!value) throw new Error("usePlayer must be used inside PlayerProvider");
  return value;
}

function getTrackVideoId(track: Track | null): string {
  if (!track) return "";
  if (track.youtubeVideoId) return track.youtubeVideoId;
  if (track.id.startsWith("yt:")) return track.id.slice(3);
  return "";
}

function isYouTubeTrack(track: Track | null): boolean {
  if (!track) return false;
  return track.sourceType === "YOUTUBE" || Boolean(getTrackVideoId(track));
}

function toPartyTrack(track: Track): PartyTrack {
  const genre = typeof track.genre === "string" ? track.genre : track.genre?.name ?? null;
  const videoId = getTrackVideoId(track);
  return {
    songId: track.id,
    sourceType: videoId ? "YOUTUBE" : "UPLOAD",
    videoId: videoId || null,
    title: track.title,
    artist: track.artist,
    genre,
    thumbnailUrl: track.thumbnailUrl ?? (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null),
    durationMs: track.durationSeconds > 0 ? track.durationSeconds * 1000 : null,
    addedBy: track.addedBy ?? null,
  };
}

function fromPartyTrack(pt: PartyTrack): Track {
  return {
    id: pt.songId,
    title: pt.title,
    artist: pt.artist,
    durationSeconds: pt.durationMs ? Math.round(pt.durationMs / 1000) : 0,
    genre: pt.genre ?? undefined,
    sourceType: pt.sourceType || (pt.videoId ? "YOUTUBE" : "UPLOAD"),
    youtubeVideoId: pt.videoId ?? null,
    thumbnailUrl: pt.thumbnailUrl ?? null,
    addedBy: pt.addedBy ?? null,
    votes: pt.votes ?? 0,
    votedBy: pt.votedBy ?? [],
  };
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const pendingYtLoadRef = useRef<{ videoId: string; startSec: number; autoplay: boolean } | null>(null);

  const [current, setCurrent] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.85);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [radioAutoplay, setRadioAutoplay] = useState(false);
  const [radioLoading, setRadioLoading] = useState(false);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const lastSaved = useRef("");
  const heroCardRef = useRef<HTMLElement | null>(null);
  const heroCoverRef = useRef<HTMLDivElement | null>(null);
  const lastSurfaceRectsRef = useRef<PlayerRectSnapshot | null>(null);
  const volumeRef = useRef(0.85);
  const shuffleRef = useRef(false);
  const repeatModeRef = useRef<RepeatMode>("off");
  const radioAutoplayRef = useRef(false);
  const radioLoadingRef = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        if (localStorage.getItem(RADIO_STORAGE_KEY) === "1") {
          setRadioAutoplay(true);
          radioAutoplayRef.current = true;
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    shuffleRef.current = shuffle;
  }, [shuffle]);

  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);

  useEffect(() => {
    radioAutoplayRef.current = radioAutoplay;
  }, [radioAutoplay]);

  const toggleShuffle = useCallback(() => {
    setShuffle((prev) => !prev);
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((prev) => (prev === "off" ? "all" : prev === "all" ? "one" : "off"));
  }, []);

  const toggleRadioAutoplay = useCallback(() => {
    setRadioAutoplay((prev) => {
      const nextVal = !prev;
      try {
        localStorage.setItem(RADIO_STORAGE_KEY, nextVal ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return nextVal;
    });
  }, []);

  // Party sync state
  const [party, setParty] = useState<PartySnapshot | null>(null);
  const [partyMember, setPartyMember] = useState<PartyMemberView | null>(null);
  const [partyConnected, setPartyConnected] = useState(false);
  const [partyError, setPartyError] = useState("");
  const [partyChat, setPartyChat] = useState<PartyChatMessage[]>([]);
  const [clockRttMs, setClockRttMs] = useState<number | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const credsRef = useRef<PartyCreds | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const intentionalCloseRef = useRef(false);
  const connectPartySocketRef = useRef<(code: string, token: string) => void>(() => {});
  const clockRef = useRef(new ClockTracker());
  const lastSeqRef = useRef(-1);
  const lastQueueSeqRef = useRef(-1);
  const leadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeMediaKeyRef = useRef<string>("");
  const lastExplicitSyncAtRef = useRef(0);
  const lastDriftSeekAtRef = useRef(0);
  const ytActiveVideoIdRef = useRef("");
  const ytFallbackMapRef = useRef<Map<string, string>>(new Map());
  const ytFailedByTrackRef = useRef<Map<string, Set<string>>>(new Map());
  const ytCandidatesByTrackRef = useRef<Map<string, string[]>>(new Map());
  const ytFallbackBusyRef = useRef(false);
  const handleYouTubeErrorRef = useRef<(code: number) => void>(() => {});

  const currentRef = useRef<Track | null>(null);
  const queueRef = useRef<Track[]>([]);
  const queueIndexRef = useRef<number>(-1);
  const partyRef = useRef<PartySnapshot | null>(null);
  const partyConnectedRef = useRef(false);
  const partyMemberRef = useRef<PartyMemberView | null>(null);

  useEffect(() => {
    currentRef.current = current;
  }, [current]);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    queueIndexRef.current = queueIndex;
  }, [queueIndex]);
  useEffect(() => {
    partyRef.current = party;
  }, [party]);
  useEffect(() => {
    partyConnectedRef.current = partyConnected;
  }, [partyConnected]);
  useEffect(() => {
    partyMemberRef.current = partyMember;
  }, [partyMember]);

  const sendRawWS = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  const sendPartyControl = useCallback(
    (action: string, payload: Record<string, unknown> = {}) => {
      if (!sendRawWS({ type: "control", action, ...payload })) {
        setPartyError("Koneksi party belum siap.");
      }
    },
    [sendRawWS],
  );

  const sendPartyChat = useCallback(
    (message: string) => {
      const trimmed = message.trim();
      if (!trimmed) return false;
      if (!sendRawWS({ type: "chat", message: trimmed })) {
        setPartyError("Koneksi party belum siap untuk mengirim pesan.");
        return false;
      }
      return true;
    },
    [sendRawWS],
  );

  const getActiveTimeSec = useCallback((track: Track | null = currentRef.current): number => {
    if (isYouTubeTrack(track) && ytPlayerRef.current && ytReadyRef.current) {
      return ytPlayerRef.current.getCurrentTime() || 0;
    }
    return audioRef.current?.currentTime || 0;
  }, []);

  const saveHistory = useCallback(
    (track: Track | null = currentRef.current) => {
      if (!track) return;
      const videoId = getTrackVideoId(track);
      if (!videoId) return;
      const sec = getActiveTimeSec(track);
      if (sec < 3 || lastSaved.current === track.id) return;
      lastSaved.current = track.id;
      const genre = typeof track.genre === "string" ? track.genre : track.genre?.name ?? "YouTube Music";
      fetch("/api/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          songId: track.id,
          videoId,
          title: track.title,
          artist: track.artist,
          durationSeconds: track.durationSeconds,
          thumbnailUrl: track.thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          genre,
          listenedSeconds: Math.floor(sec),
        }),
      }).catch(() => undefined);
    },
    [getActiveTimeSec],
  );

  const playLocalTrack = useCallback(
    (track: Track) => {
      if (currentRef.current && currentRef.current.id !== track.id) saveHistory(currentRef.current);
      lastSaved.current = "";
      setCurrent(track);
      setIsPlaying(true);
      setCurrentTime(0);
    },
    [saveHistory],
  );

  const replayCurrentTrack = useCallback(() => {
    const cur = currentRef.current;
    if (!cur) return;
    setCurrentTime(0);
    setIsPlaying(true);
    if (isYouTubeTrack(cur) && ytPlayerRef.current && ytReadyRef.current) {
      ytPlayerRef.current.seekTo(0, true);
      ytPlayerRef.current.playVideo();
    } else if (audioRef.current) {
      audioRef.current.currentTime = 0;
      void audioRef.current.play().catch(() => {});
    }
  }, []);

  const fetchAndPlayRadioNext = useCallback(
    async (seedTrack: Track) => {
      if (radioLoadingRef.current) return;
      radioLoadingRef.current = true;
      setRadioLoading(true);
      try {
        const excludeIds = queueRef.current
          .slice(-25)
          .map((t) => getTrackVideoId(t))
          .filter(Boolean);
        const params = new URLSearchParams();
        const seedVideoId = getTrackVideoId(seedTrack);
        if (seedVideoId) params.set("videoId", seedVideoId);
        if (seedTrack.title) params.set("title", seedTrack.title);
        if (seedTrack.artist) params.set("artist", seedTrack.artist);
        if (excludeIds.length) params.set("exclude", excludeIds.join(","));

        const res = await fetch(`/api/youtube/radio?${params.toString()}`);
        if (!res.ok) {
          setIsPlaying(false);
          return;
        }
        const items = (await res.json()) as Array<{
          videoId: string;
          title: string;
          artist: string;
          durationSeconds: number;
          thumbnailUrl: string;
        }>;
        if (!Array.isArray(items) || items.length === 0) {
          setIsPlaying(false);
          return;
        }
        const existingIds = new Set(queueRef.current.map((t) => getTrackVideoId(t) || t.id));
        const chosen = items.find((it) => !existingIds.has(it.videoId)) ?? items[0];
        const nextTrack: Track = {
          id: `yt:${chosen.videoId}`,
          title: chosen.title,
          artist: chosen.artist,
          durationSeconds: chosen.durationSeconds,
          sourceType: "YOUTUBE",
          youtubeVideoId: chosen.videoId,
          thumbnailUrl: chosen.thumbnailUrl,
          genre: "YouTube",
        };

        if (partyRef.current && partyConnectedRef.current) {
          if (partyMemberRef.current?.isHost) {
            const nextQueue = [...queueRef.current, nextTrack];
            sendPartyControl("setQueue", {
              queue: nextQueue.map(toPartyTrack),
              startIndex: nextQueue.length - 1,
              play: true,
            });
          }
          return;
        }

        const nextQueue = [...queueRef.current, nextTrack];
        const nextIdx = nextQueue.length - 1;
        setQueue(nextQueue);
        setQueueIndex(nextIdx);
        playLocalTrack(nextTrack);
      } catch {
        setIsPlaying(false);
      } finally {
        radioLoadingRef.current = false;
        setRadioLoading(false);
      }
    },
    [playLocalTrack, sendPartyControl],
  );

  const handleTrackEnded = useCallback(() => {
    const cur = currentRef.current;
    saveHistory(cur);
    if (partyRef.current && partyConnectedRef.current) {
      if (partyMemberRef.current?.isHost) {
        if (queueIndexRef.current + 1 < queueRef.current.length) {
          sendPartyControl("next");
        } else if (radioAutoplayRef.current && cur) {
          void fetchAndPlayRadioNext(cur);
        } else {
          setIsPlaying(false);
        }
      } else {
        setIsPlaying(false);
      }
      return;
    }
    if (repeatModeRef.current === "one" && cur) {
      replayCurrentTrack();
      return;
    }
    const nextIdx = pickNextIndex(
      queueIndexRef.current,
      queueRef.current.length,
      shuffleRef.current,
      repeatModeRef.current,
      false,
    );
    if (nextIdx >= 0) {
      if (nextIdx === queueIndexRef.current) {
        replayCurrentTrack();
      } else {
        setQueueIndex(nextIdx);
        playLocalTrack(queueRef.current[nextIdx]);
      }
    } else if (radioAutoplayRef.current && cur) {
      void fetchAndPlayRadioNext(cur);
    } else {
      setIsPlaying(false);
    }
  }, [fetchAndPlayRadioNext, playLocalTrack, replayCurrentTrack, saveHistory, sendPartyControl]);

  const handleYouTubeError = useCallback(
    async (errorCode: number) => {
      // 101 / 150: embed disabled by owner; 100: removed/private; 5/2: HTML5/param playback error
      if (![2, 5, 100, 101, 150].includes(errorCode)) return;
      if (ytFallbackBusyRef.current) return;

      const cur = currentRef.current;
      const origVideoId = getTrackVideoId(cur);
      if (!cur || !origVideoId) return;

      const failedSet = ytFailedByTrackRef.current.get(origVideoId) ?? new Set<string>();
      const failedVid = ytActiveVideoIdRef.current || origVideoId;
      failedSet.add(failedVid);
      failedSet.add(origVideoId);
      ytFailedByTrackRef.current.set(origVideoId, failedSet);

      const MAX_ALT_TRIES = 3;
      const trySkipOrStop = () => {
        setIsPlaying(false);
        const inParty = Boolean(partyRef.current && partyConnectedRef.current);
        const canAdvance = !inParty || Boolean(partyMemberRef.current?.isHost);
        if (canAdvance && queueIndexRef.current + 1 < queueRef.current.length) {
          handleTrackEnded();
        } else {
          setPartyError("Lagu ini dibatasi embed oleh YouTube dan belum ditemukan versi alternatifnya.");
        }
      };

      if (failedSet.size > MAX_ALT_TRIES + 1) {
        trySkipOrStop();
        return;
      }

      ytFallbackBusyRef.current = true;
      try {
        let candidates = ytCandidatesByTrackRef.current.get(origVideoId);
        if (!candidates) {
          const query = `${cur.title} ${cur.artist} lyrics audio`.trim();
          const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(query)}&mode=all`);
          if (res.ok) {
            const items = (await res.json()) as Array<{
              videoId?: string;
              durationSeconds?: number;
            }>;
            if (Array.isArray(items)) {
              const targetDur = cur.durationSeconds || 0;
              const preferred: string[] = [];
              const secondary: string[] = [];
              const seen = new Set<string>();
              for (const item of items) {
                const vid = (item.videoId || "").trim();
                if (!vid || seen.has(vid) || failedSet.has(vid)) continue;
                seen.add(vid);
                const d = item.durationSeconds || 0;
                if (targetDur > 0 && d > 0 && Math.abs(d - targetDur) <= 50) {
                  preferred.push(vid);
                } else {
                  secondary.push(vid);
                }
              }
              candidates = [...preferred, ...secondary];
              ytCandidatesByTrackRef.current.set(origVideoId, candidates);
            }
          }
        }

        // Abort if user switched tracks while fetching fallback
        if (getTrackVideoId(currentRef.current) !== origVideoId) return;

        const nextAlt = (candidates ?? []).find((vid) => !failedSet.has(vid));
        if (!nextAlt || !ytPlayerRef.current || !ytReadyRef.current) {
          trySkipOrStop();
          return;
        }

        ytFallbackMapRef.current.set(origVideoId, nextAlt);
        ytActiveVideoIdRef.current = nextAlt;
        lastExplicitSyncAtRef.current = Date.now();

        let startSec = 0;
        if (partyRef.current && partyConnectedRef.current && partyRef.current.state.track) {
          startSec =
            computePlayheadMs(partyRef.current.state, clockRef.current.serverNow()) / 1000;
        }
        ytPlayerRef.current.loadVideoById({ videoId: nextAlt, startSeconds: Math.max(0, startSec) });
      } catch {
        trySkipOrStop();
      } finally {
        ytFallbackBusyRef.current = false;
      }
    },
    [handleTrackEnded],
  );

  useEffect(() => {
    handleYouTubeErrorRef.current = (code) => {
      void handleYouTubeError(code);
    };
  }, [handleYouTubeError]);

  const ensureYouTubePlayer = useCallback(
    (videoId: string, startSec: number, autoplay: boolean) => {
      pendingYtLoadRef.current = { videoId, startSec, autoplay };
      ytActiveVideoIdRef.current = videoId;
      lastExplicitSyncAtRef.current = Date.now();

      if (ytPlayerRef.current && ytReadyRef.current) {
        if (autoplay) {
          ytPlayerRef.current.loadVideoById({ videoId, startSeconds: startSec });
        } else {
          ytPlayerRef.current.cueVideoById({ videoId, startSeconds: startSec });
        }
        pendingYtLoadRef.current = null;
        return;
      }

      if (ytPlayerRef.current) return;

      loadYouTubeIframeApi()
        .then((YT) => {
          if (!ytContainerRef.current || ytPlayerRef.current) return;
          const mount = document.createElement("div");
          ytContainerRef.current.innerHTML = "";
          ytContainerRef.current.appendChild(mount);

          const initial = pendingYtLoadRef.current ?? { videoId, startSec, autoplay };
          ytActiveVideoIdRef.current = initial.videoId;
          const playerVars: Record<string, string | number> = {
            autoplay: initial.autoplay ? 1 : 0,
            controls: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            start: Math.floor(initial.startSec),
          };
          if (typeof window !== "undefined" && window.location.origin) {
            playerVars.origin = window.location.origin;
          }

          ytPlayerRef.current = new YT.Player(mount, {
            width: 220,
            height: 124,
            videoId: initial.videoId,
            playerVars,
            events: {
              onReady: () => {
                ytReadyRef.current = true;
                lastExplicitSyncAtRef.current = Date.now();
                ytPlayerRef.current?.setVolume(Math.round(volumeRef.current * 100));
                const pending = pendingYtLoadRef.current;
                pendingYtLoadRef.current = null;
                if (pending && ytPlayerRef.current) {
                  const sameVideo =
                    pending.videoId === initial.videoId &&
                    pending.autoplay === initial.autoplay &&
                    Math.abs(pending.startSec - initial.startSec) < 1.5;
                  if (!sameVideo) {
                    ytActiveVideoIdRef.current = pending.videoId;
                    if (pending.autoplay) {
                      ytPlayerRef.current.loadVideoById({
                        videoId: pending.videoId,
                        startSeconds: pending.startSec,
                      });
                    } else {
                      ytPlayerRef.current.cueVideoById({
                        videoId: pending.videoId,
                        startSeconds: pending.startSec,
                      });
                    }
                  } else if (pending.autoplay && ytPlayerRef.current.getPlayerState?.() !== 1) {
                    ytPlayerRef.current.playVideo();
                  }
                }
              },
              onStateChange: (event) => {
                if (event.data === 1) {
                  setIsPlaying(true);
                  setPartyError("");
                  const d = ytPlayerRef.current?.getDuration() || 0;
                  if (d > 0) setDuration(d);
                } else if (event.data === 2 || event.data === 5) {
                  setIsPlaying(false);
                } else if (event.data === 0) {
                  handleTrackEnded();
                }
              },
              onError: (event) => {
                handleYouTubeErrorRef.current(event.data);
              },
            },
          });
        })
        .catch(() => setPartyError("Gagal memuat YouTube Player."));
    },
    [handleTrackEnded],
  );

  // Poll YouTube player progress while active
  useEffect(() => {
    if (!isYouTubeTrack(current)) return;
    const timer = setInterval(() => {
      const player = ytPlayerRef.current;
      if (!player || !ytReadyRef.current) return;
      const t = player.getCurrentTime();
      const d = player.getDuration();
      if (Number.isFinite(t)) setCurrentTime(t);
      if (Number.isFinite(d) && d > 0) setDuration(d);
    }, 300);
    return () => clearInterval(timer);
  }, [current]);

  const clearLeadTimer = () => {
    if (leadTimerRef.current) {
      clearTimeout(leadTimerRef.current);
      leadTimerRef.current = null;
    }
  };

  const pauseAllEngines = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      ytPlayerRef.current.pauseVideo();
    }
  }, []);

  const applyAuthoritativeState = useCallback(
    (state: PartyStateWire, isHeartbeat = false) => {
      // Never let a periodic 5s heartbeat cancel a pending lead-time scheduled start.
      if (isHeartbeat && leadTimerRef.current !== null) {
        return;
      }

      if (!isHeartbeat) {
        clearLeadTimer();
        lastExplicitSyncAtRef.current = Date.now();
      }

      const audio = audioRef.current;

      if (!state.track) {
        clearLeadTimer();
        activeMediaKeyRef.current = "";
        setCurrent(null);
        setIsPlaying(false);
        setCurrentTime(0);
        pauseAllEngines();
        if (audio) audio.removeAttribute("src");
        return;
      }

      const mapped = fromPartyTrack(state.track);
      const trackChanged = currentRef.current?.id !== mapped.id;
      if (!isHeartbeat || trackChanged) {
        setCurrent(mapped);
      }
      if (queueIndexRef.current !== state.queueIndex) {
        setQueueIndex(state.queueIndex);
      }

      const connectedCount =
        partyRef.current?.members?.filter((m) => m.connected).length ?? 1;
      const isSoloParty = connectedCount <= 1;
      const nowMs = Date.now();
      const serverNow = clockRef.current.serverNow();
      const ytVideoId = getTrackVideoId(mapped);

      if (ytVideoId) {
        if (audio && !audio.paused) audio.pause();
        const mediaKey = `yt:${ytVideoId}`;
        const changed = activeMediaKeyRef.current !== mediaKey;
        activeMediaKeyRef.current = mediaKey;
        const playableVideoId = ytFallbackMapRef.current.get(ytVideoId) || ytVideoId;

        const ytPlayer = ytPlayerRef.current;
        const ytReady = Boolean(ytPlayer && ytReadyRef.current);
        const rawYtDur = ytReady && ytPlayer ? ytPlayer.getDuration() : 0;
        const ytActualDurMs = Number.isFinite(rawYtDur) && rawYtDur > 0 ? Math.round(rawYtDur * 1000) : null;
        const targetSec = computePlayheadMs(state, serverNow, ytActualDurMs) / 1000;

        // Periodic heartbeat for the same YouTube track: avoid keyframe-snap rewind loops.
        if (isHeartbeat && !changed) {
          if (!ytReady || !ytPlayer) return;
          const ytState = ytPlayer.getPlayerState?.();

          if (!state.isPlaying) {
            if (ytState === 1) {
              ytPlayer.pauseVideo();
              setIsPlaying(false);
            }
            return;
          }

          // When alone in the room (e.g. solo Host), never fight local playback with heartbeat seeks.
          if (isSoloParty) {
            if (ytState === 2) {
              ytPlayer.playVideo();
            }
            return;
          }

          // Multi-listener room: skip drift checks during buffering/unstarted/cued/ended or grace/cooldown windows.
          const inGrace = nowMs - lastExplicitSyncAtRef.current < HEARTBEAT_LOAD_GRACE_MS;
          const inCooldown = nowMs - lastDriftSeekAtRef.current < HEARTBEAT_SEEK_COOLDOWN_MS;
          if (
            ytState === 3 ||
            ytState === -1 ||
            ytState === 5 ||
            ytState === 0 ||
            inGrace ||
            inCooldown
          ) {
            return;
          }

          const curSec = ytPlayer.getCurrentTime() || 0;
          if (Math.abs(curSec - targetSec) > YT_HEARTBEAT_DRIFT_SEC) {
            lastDriftSeekAtRef.current = nowMs;
            ytPlayer.seekTo(targetSec, true);
          }
          if (ytState !== 1) {
            ytPlayer.playVideo();
          }
          return;
        }

        if (!state.isPlaying) {
          if (changed) {
            ensureYouTubePlayer(playableVideoId, targetSec, false);
          } else if (ytReady && ytPlayer) {
            ytPlayer.pauseVideo();
            if (Math.abs((ytPlayer.getCurrentTime() || 0) - targetSec) > EXPLICIT_DRIFT_TOLERANCE_SEC) {
              lastDriftSeekAtRef.current = nowMs;
              ytPlayer.seekTo(targetSec, true);
            }
          }
          setCurrentTime(targetSec);
          setIsPlaying(false);
          return;
        }

        const waitMs = state.anchorMs - serverNow;
        const startYt = () => {
          const player = ytPlayerRef.current;
          const ready = Boolean(player && ytReadyRef.current);
          const dur = ready && player ? player.getDuration() : 0;
          const durMs = Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : null;
          const freshTarget = computePlayheadMs(state, clockRef.current.serverNow(), durMs) / 1000;
          if (changed || !ready || !player) {
            ensureYouTubePlayer(playableVideoId, freshTarget, true);
          } else {
            if (Math.abs((player.getCurrentTime() || 0) - freshTarget) > EXPLICIT_DRIFT_TOLERANCE_SEC) {
              lastDriftSeekAtRef.current = Date.now();
              player.seekTo(freshTarget, true);
            }
            if (player.getPlayerState?.() !== 1) {
              player.playVideo();
            }
          }
          setIsPlaying(true);
        };

        if (waitMs > 30) {
          if (changed) ensureYouTubePlayer(playableVideoId, targetSec, false);
          else if (ytReady && ytPlayer) ytPlayer.pauseVideo();
          setCurrentTime(targetSec);
          leadTimerRef.current = setTimeout(startYt, waitMs);
        } else {
          startYt();
        }
        return;
      }

      // UPLOAD MP3 playback path
      if (ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.pauseVideo();
      }
      if (!audio) return;

      const mediaKey = `upload:${state.track.songId}`;
      const audioChanged = activeMediaKeyRef.current !== mediaKey;
      const audioDurMs =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? Math.round(audio.duration * 1000)
          : null;
      const targetSec = computePlayheadMs(state, serverNow, audioDurMs) / 1000;

      if (isHeartbeat && !audioChanged) {
        if (!state.isPlaying) {
          if (!audio.paused) {
            audio.pause();
            setIsPlaying(false);
          }
          return;
        }
        if (isSoloParty) {
          return;
        }
        const inGrace = nowMs - lastExplicitSyncAtRef.current < HEARTBEAT_LOAD_GRACE_MS;
        const inCooldown = nowMs - lastDriftSeekAtRef.current < HEARTBEAT_SEEK_COOLDOWN_MS;
        if (audio.seeking || audio.readyState < 3 || inGrace || inCooldown) {
          return;
        }
        if (Math.abs(audio.currentTime - targetSec) > AUDIO_HEARTBEAT_DRIFT_SEC) {
          lastDriftSeekAtRef.current = nowMs;
          audio.currentTime = targetSec;
        }
        if (audio.paused) {
          audio
            .play()
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        }
        return;
      }

      if (audioChanged) {
        activeMediaKeyRef.current = mediaKey;
        audio.src = `/api/songs/${state.track.songId}/stream`;
        audio.load();
      }

      if (!state.isPlaying) {
        audio.pause();
        if (Math.abs(audio.currentTime - targetSec) > EXPLICIT_DRIFT_TOLERANCE_SEC) {
          lastDriftSeekAtRef.current = nowMs;
          audio.currentTime = targetSec;
        }
        setCurrentTime(targetSec);
        setIsPlaying(false);
        return;
      }

      const waitMs = state.anchorMs - serverNow;
      const startAudio = () => {
        const durMs =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? Math.round(audio.duration * 1000)
            : null;
        const freshTarget = computePlayheadMs(state, clockRef.current.serverNow(), durMs) / 1000;
        if (Math.abs(audio.currentTime - freshTarget) > EXPLICIT_DRIFT_TOLERANCE_SEC) {
          lastDriftSeekAtRef.current = Date.now();
          audio.currentTime = freshTarget;
        }
        audio
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      };

      if (waitMs > 25) {
        audio.pause();
        audio.currentTime = targetSec;
        setCurrentTime(targetSec);
        leadTimerRef.current = setTimeout(startAudio, waitMs);
      } else {
        startAudio();
      }
    },
    [ensureYouTubePlayer, pauseAllEngines],
  );

  const disconnectPartySocket = useCallback(() => {
    clearLeadTimer();
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    intentionalCloseRef.current = true;
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    setPartyConnected(false);
  }, []);

  const connectPartySocket = useCallback(
    (code: string, token: string) => {
      disconnectPartySocket();
      intentionalCloseRef.current = false;
      credsRef.current = { code, token };
      lastSeqRef.current = -1;
      lastQueueSeqRef.current = -1;
      setPartyError("");

      clockRef.current.syncOnce().then(() => setClockRttMs(clockRef.current.rttMs));

      const wsUrl = getPartyWebSocketUrl(code);
      const ws = new WebSocket(wsUrl, ["soniccloud.v1", `soniccloud.token.${token}`]);
      wsRef.current = ws;

      let pingTimer: ReturnType<typeof setInterval> | null = null;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        setPartyConnected(true);
        setPartyError("");
        ws.send(JSON.stringify({ type: "ping", clientMs: Date.now() }));
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping", clientMs: Date.now() }));
          }
        }, 15_000);
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = String(msg.type || "");
        if (type === "pong") {
          const clientMs = Number(msg.clientMs);
          const serverMs = Number(msg.serverMs);
          if (Number.isFinite(clientMs) && Number.isFinite(serverMs)) {
            clockRef.current.recordSample(clientMs, serverMs, Date.now());
            setClockRttMs(clockRef.current.rttMs);
          }
          return;
        }

        if (type === "welcome") {
          const snap = msg.party as PartySnapshot;
          const you = msg.you as PartyMemberView;
          const serverMs = Number(msg.serverMs);
          if (Number.isFinite(serverMs)) {
            clockRef.current.seedOffset(serverMs);
          }
          lastSeqRef.current = snap.state.seq;
          lastQueueSeqRef.current = snap.state.queueSeq;
          partyRef.current = snap;
          setParty(snap);
          setPartyMember(you);
          setPartyChat(snap.chat ?? []);
          setQueue(snap.queue.map(fromPartyTrack));
          setQueueIndex(snap.state.queueIndex);
          applyAuthoritativeState(snap.state, false);
          return;
        }

        if (type === "chat") {
          const chatMsg = msg.chat as PartyChatMessage | undefined;
          if (chatMsg && chatMsg.id) {
            setPartyChat((prev) => {
              if (prev.some((m) => m.id === chatMsg.id)) return prev;
              const nextList = [...prev, chatMsg];
              return nextList.length > 100 ? nextList.slice(-100) : nextList;
            });
          }
          return;
        }

        if (type === "state") {
          const state = msg.state as PartyStateWire;
          if (state.seq < lastSeqRef.current) return;
          const isHeartbeat = state.seq === lastSeqRef.current;
          lastSeqRef.current = state.seq;
          if (state.queueSeq !== lastQueueSeqRef.current) {
            ws.send(JSON.stringify({ type: "syncQueue" }));
          }
          if (!isHeartbeat) {
            setParty((prev) => (prev ? { ...prev, state } : prev));
          }
          applyAuthoritativeState(state, isHeartbeat);
          return;
        }

        if (type === "queue") {
          const q = (msg.queue as PartyTrack[]) || [];
          const qIdx = Number(msg.queueIndex ?? -1);
          const qSeq = Number(msg.queueSeq ?? 0);
          lastQueueSeqRef.current = qSeq;
          setQueue(q.map(fromPartyTrack));
          setQueueIndex(qIdx);
          setParty((prev) => (prev ? { ...prev, queue: q } : prev));
          return;
        }

        if (type === "members") {
          const members = (msg.members as PartyMemberView[]) || [];
          const hostMemberId = String(msg.hostMemberId || "");
          const hostOnlyControl = Boolean(msg.hostOnlyControl);
          const maxMembers = Number(msg.maxMembers || 5);
          setParty((prev) =>
            prev ? { ...prev, members, hostMemberId, hostOnlyControl, maxMembers } : prev,
          );
          setPartyMember((prev) => {
            if (!prev) return prev;
            return members.find((m) => m.memberId === prev.memberId) || prev;
          });
          return;
        }

        if (type === "error") {
          setPartyError(String(msg.message || "Terjadi kesalahan party."));
          return;
        }

        if (type === "bye") {
          const reason = String(msg.reason || "");
          if (reason === "kicked" || reason === "expired" || reason === "left") {
            window.sessionStorage.removeItem(PARTY_STORAGE_KEY);
            credsRef.current = null;
            setParty(null);
            setPartyMember(null);
            setPartyChat([]);
            if (reason === "kicked") setPartyError("Kamu dikeluarkan dari party oleh host.");
            if (reason === "expired") setPartyError("Party telah berakhir.");
          }
        }
      };

      ws.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (wsRef.current === ws) wsRef.current = null;
        setPartyConnected(false);

        if (!intentionalCloseRef.current && credsRef.current) {
          const creds = credsRef.current;
          const attempt = reconnectAttemptRef.current++;
          const delay = Math.min(10_000, 1000 * Math.pow(2, attempt));
          reconnectTimerRef.current = setTimeout(() => {
            if (!intentionalCloseRef.current && credsRef.current?.code === creds.code) {
              connectPartySocketRef.current(creds.code, creds.token);
            }
          }, delay);
        }
      };
    },
    [applyAuthoritativeState, disconnectPartySocket],
  );

  useEffect(() => {
    connectPartySocketRef.current = connectPartySocket;
  }, [connectPartySocket]);

  useEffect(() => {
    const saved = window.sessionStorage.getItem(PARTY_STORAGE_KEY);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved) as PartyCreds;
      if (parsed.code && parsed.token) {
        fetch(`/api/parties/${encodeURIComponent(parsed.code)}`, {
          headers: { Authorization: `Bearer ${parsed.token}` },
        })
          .then(async (res) => {
            if (!res.ok) {
              window.sessionStorage.removeItem(PARTY_STORAGE_KEY);
              return;
            }
            const data = (await res.json()) as { you: PartyMemberView; party: PartySnapshot };
            setParty(data.party);
            setPartyMember(data.you);
            setPartyChat(data.party.chat ?? []);
            connectPartySocket(parsed.code, parsed.token);
          })
          .catch(() => undefined);
      }
    } catch {
      window.sessionStorage.removeItem(PARTY_STORAGE_KEY);
    }
    return () => disconnectPartySocket();
  }, [connectPartySocket, disconnectPartySocket]);

  const createParty = useCallback(
    async (maxMembers?: number): Promise<string | null> => {
      setPartyError("");
      const deviceId = getOrCreateDeviceId();
      const res = await fetch("/api/parties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, maxMembers }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPartyError(data.error || "Gagal membuat party.");
        return null;
      }
      window.sessionStorage.setItem(
        PARTY_STORAGE_KEY,
        JSON.stringify({ code: data.code, token: data.token }),
      );
      setParty(data.party);
      setPartyMember(data.you);
      setPartyChat(data.party.chat ?? []);
      connectPartySocket(data.code, data.token);
      return data.code as string;
    },
    [connectPartySocket],
  );

  const joinParty = useCallback(
    async (rawCode: string, existingToken?: string): Promise<boolean> => {
      setPartyError("");
      const code = rawCode.trim().toUpperCase();
      if (!code) {
        setPartyError("Kode party wajib diisi.");
        return false;
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (existingToken) headers.Authorization = `Bearer ${existingToken}`;

      const res = await fetch(`/api/parties/${encodeURIComponent(code)}/join`, {
        method: "POST",
        headers,
        body: JSON.stringify({ deviceId: getOrCreateDeviceId() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPartyError(data.error || "Gagal bergabung ke party.");
        return false;
      }
      window.sessionStorage.setItem(
        PARTY_STORAGE_KEY,
        JSON.stringify({ code: data.code, token: data.token }),
      );
      setParty(data.party);
      setPartyMember(data.you);
      setPartyChat(data.party.chat ?? []);
      connectPartySocket(data.code, data.token);
      return true;
    },
    [connectPartySocket],
  );

  const leaveParty = useCallback(async () => {
    const creds = credsRef.current;
    if (creds) {
      await fetch(`/api/parties/${encodeURIComponent(creds.code)}/leave`, {
        method: "POST",
        headers: { Authorization: `Bearer ${creds.token}` },
      }).catch(() => undefined);
    }
    window.sessionStorage.removeItem(PARTY_STORAGE_KEY);
    credsRef.current = null;
    disconnectPartySocket();
    setParty(null);
    setPartyMember(null);
    setPartyChat([]);
  }, [disconnectPartySocket]);

  const play = useCallback(
    (track: Track) => {
      if (party && partyConnected) {
        sendPartyControl("setTrack", { track: toPartyTrack(track), play: true });
        return;
      }
      setQueue([track]);
      setQueueIndex(0);
      playLocalTrack(track);
    },
    [party, partyConnected, playLocalTrack, sendPartyControl],
  );

  const playQueue = useCallback(
    (tracks: Track[], startIndex = 0) => {
      if (!tracks.length) return;
      const idx = Math.max(0, Math.min(startIndex, tracks.length - 1));
      if (party && partyConnected) {
        sendPartyControl("setQueue", {
          queue: tracks.map(toPartyTrack),
          startIndex: idx,
          play: true,
        });
        return;
      }
      setQueue(tracks);
      setQueueIndex(idx);
      playLocalTrack(tracks[idx]);
    },
    [party, partyConnected, playLocalTrack, sendPartyControl],
  );

  const addToQueue = useCallback(
    (track: Track) => {
      if (party && partyConnected) {
        sendPartyControl("queueAdd", { track: toPartyTrack(track) });
        return;
      }
      if (!current) {
        setQueue([track]);
        setQueueIndex(0);
        playLocalTrack(track);
        return;
      }
      setQueue((prev) => [...prev, track]);
    },
    [current, party, partyConnected, playLocalTrack, sendPartyControl],
  );

  const addManyToQueue = useCallback(
    (tracks: Track[], addedByLabel?: string) => {
      if (!tracks.length) return;
      const tagged = addedByLabel
        ? tracks.map((t) => ({ ...t, addedBy: t.addedBy || addedByLabel }))
        : tracks;
      if (party && partyConnected) {
        sendPartyControl("queueAddBatch", {
          queue: tagged.map(toPartyTrack),
          play: !current,
        });
        return;
      }
      if (!current) {
        setQueue(tagged);
        setQueueIndex(0);
        playLocalTrack(tagged[0]);
        return;
      }
      setQueue((prev) => [...prev, ...tagged]);
    },
    [current, party, partyConnected, playLocalTrack, sendPartyControl],
  );

  const next = useCallback(() => {
    if (party && partyConnected) {
      if (queueIndex + 1 >= queue.length && radioAutoplay && current && partyMember?.isHost) {
        void fetchAndPlayRadioNext(current);
        return;
      }
      sendPartyControl("next");
      return;
    }
    const nextIdx = pickNextIndex(queueIndex, queue.length, shuffle, repeatMode, true);
    if (nextIdx >= 0) {
      if (nextIdx === queueIndex) {
        replayCurrentTrack();
      } else {
        setQueueIndex(nextIdx);
        playLocalTrack(queue[nextIdx]);
      }
    } else if (radioAutoplay && current) {
      void fetchAndPlayRadioNext(current);
    }
  }, [
    current,
    fetchAndPlayRadioNext,
    party,
    partyConnected,
    partyMember?.isHost,
    playLocalTrack,
    queue,
    queueIndex,
    radioAutoplay,
    repeatMode,
    replayCurrentTrack,
    sendPartyControl,
    shuffle,
  ]);

  const previous = useCallback(() => {
    if (party && partyConnected) {
      sendPartyControl("previous");
      return;
    }
    if (getActiveTimeSec(current) > 3) {
      if (isYouTubeTrack(current) && ytPlayerRef.current && ytReadyRef.current) {
        ytPlayerRef.current.seekTo(0, true);
      } else if (audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      return;
    }
    const prevIdx = pickPrevIndex(queueIndex, queue.length, shuffle, repeatMode);
    if (prevIdx >= 0) {
      if (prevIdx === queueIndex) {
        replayCurrentTrack();
      } else {
        setQueueIndex(prevIdx);
        playLocalTrack(queue[prevIdx]);
      }
    }
  }, [current, getActiveTimeSec, party, partyConnected, playLocalTrack, queue, queueIndex, repeatMode, replayCurrentTrack, sendPartyControl, shuffle]);

  // Local (non-party) track loading
  useEffect(() => {
    if (party && partyConnected) return;
    if (!current) return;

    const ytVideoId = getTrackVideoId(current);
    if (ytVideoId) {
      if (audioRef.current) audioRef.current.pause();
      const mediaKey = `yt:${ytVideoId}`;
      if (activeMediaKeyRef.current !== mediaKey) {
        activeMediaKeyRef.current = mediaKey;
        setDuration(current.durationSeconds || 0);
        const playableVideoId = ytFallbackMapRef.current.get(ytVideoId) || ytVideoId;
        ensureYouTubePlayer(playableVideoId, 0, true);
      }
      return;
    }

    if (ytPlayerRef.current && ytReadyRef.current) {
      ytPlayerRef.current.pauseVideo();
    }
    const audio = audioRef.current;
    if (!audio) return;
    const mediaKey = `upload:${current.id}`;
    if (activeMediaKeyRef.current !== mediaKey) {
      activeMediaKeyRef.current = mediaKey;
      audio.src = `/api/songs/${current.id}/stream`;
      audio.load();
    }
    audio
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => setIsPlaying(false));
  }, [current, ensureYouTubePlayer, party, partyConnected]);

  const toggle = useCallback(() => {
    if (!current) return;
    if (party && partyConnected) {
      if (isPlaying) {
        const curPosMs = Math.round(getActiveTimeSec(current) * 1000);
        sendPartyControl("pause", curPosMs > 0 ? { positionMs: curPosMs } : {});
      } else {
        sendPartyControl("play");
      }
      return;
    }
    if (isYouTubeTrack(current)) {
      const player = ytPlayerRef.current;
      if (!player || !ytReadyRef.current) return;
      if (isPlaying) {
        saveHistory(current);
        player.pauseVideo();
      } else {
        player.playVideo();
      }
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    } else {
      saveHistory(current);
      audio.pause();
    }
  }, [current, getActiveTimeSec, isPlaying, party, partyConnected, saveHistory, sendPartyControl]);

  const seek = useCallback(
    (value: number) => {
      if (party && partyConnected) {
        sendPartyControl("seek", { positionMs: Math.round(value * 1000) });
        return;
      }
      if (isYouTubeTrack(current)) {
        if (ytPlayerRef.current && ytReadyRef.current) {
          ytPlayerRef.current.seekTo(value, true);
          setCurrentTime(value);
        }
        return;
      }
      if (audioRef.current) audioRef.current.currentTime = value;
    },
    [current, party, partyConnected, sendPartyControl],
  );

  const captureMorphSurface = useCallback(
    (kind: PlayerSurfaceKind, barEl: HTMLElement | null, coverEl: HTMLElement | null) => {
      const snap = measurePlayerSurface(kind, barEl, coverEl);
      if (snap) {
        lastSurfaceRectsRef.current = snap;
      }
    },
    [],
  );

  const consumeMorphSource = useCallback(
    (targetKind: PlayerSurfaceKind): PlayerRectSnapshot | null => {
      const snap = lastSurfaceRectsRef.current;
      if (!snap || snap.kind === targetKind) return null;
      lastSurfaceRectsRef.current = null;
      return snap;
    },
    [],
  );

  const setVolume = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    volumeRef.current = clamped;
    setVolumeState(clamped);
    if (audioRef.current) audioRef.current.volume = clamped;
    if (ytPlayerRef.current && ytReadyRef.current) {
      ytPlayerRef.current.setVolume(Math.round(clamped * 100));
    }
  }, []);

  const playQueueIndex = useCallback(
    (index: number) => {
      if (index < 0 || index >= queue.length) return;
      if (party && partyConnected) {
        sendPartyControl("setQueue", {
          queue: queue.map(toPartyTrack),
          startIndex: index,
          play: true,
        });
        return;
      }
      setQueueIndex(index);
      playLocalTrack(queue[index]);
    },
    [party, partyConnected, playLocalTrack, queue, sendPartyControl],
  );

  const removeFromQueue = useCallback(
    (index: number) => {
      if (index < 0 || index >= queue.length) return;
      if (party && partyConnected) {
        sendPartyControl("queueRemove", { index, songId: queue[index].id });
        return;
      }
      setQueue((prev) => {
        if (index < 0 || index >= prev.length) return prev;
        const nextList = prev.filter((_, idx) => idx !== index);
        return nextList;
      });
      setQueueIndex((prevIdx) => {
        if (queue.length <= 1) return -1;
        if (index < prevIdx) return prevIdx - 1;
        if (index === prevIdx) return Math.min(prevIdx, queue.length - 2);
        return prevIdx;
      });
    },
    [party, partyConnected, queue, sendPartyControl],
  );

  const moveQueueItem = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= queue.length ||
        toIndex >= queue.length ||
        fromIndex === toIndex
      ) {
        return;
      }
      if (party && partyConnected) {
        sendPartyControl("queueMove", {
          fromIndex,
          toIndex,
          songId: queue[fromIndex].id,
        });
        return;
      }
      setQueue((prev) => {
        const copy = [...prev];
        const [moved] = copy.splice(fromIndex, 1);
        copy.splice(toIndex, 0, moved);
        return copy;
      });
      setQueueIndex((prevIdx) => {
        if (prevIdx === fromIndex) return toIndex;
        if (fromIndex < prevIdx && toIndex >= prevIdx) return prevIdx - 1;
        if (fromIndex > prevIdx && toIndex <= prevIdx) return prevIdx + 1;
        return prevIdx;
      });
    },
    [party, partyConnected, queue, sendPartyControl],
  );

  const voteQueueItem = useCallback(
    (index: number) => {
      if (!party || !partyConnected) return;
      if (index <= queueIndex || index >= queue.length) return;
      sendPartyControl("queueVote", { index, songId: queue[index].id });
    },
    [party, partyConnected, queue, queueIndex, sendPartyControl],
  );

  const clearQueue = useCallback(() => {
    if (party && partyConnected) {
      sendPartyControl("queueClear");
      return;
    }
    if (current) {
      setQueue([current]);
      setQueueIndex(0);
    } else {
      setQueue([]);
      setQueueIndex(-1);
    }
  }, [current, party, partyConnected, sendPartyControl]);

  return (
    <PlayerContext.Provider
      value={{
        current,
        queue,
        queueIndex,
        isPlaying,
        currentTime,
        duration,
        volume,
        setVolume,
        shuffle,
        repeatMode,
        radioAutoplay,
        radioLoading,
        toggleShuffle,
        cycleRepeat,
        toggleRadioAutoplay,
        fullScreenOpen,
        setFullScreenOpen,
        play,
        playQueue,
        playQueueIndex,
        addToQueue,
        addManyToQueue,
        removeFromQueue,
        moveQueueItem,
        voteQueueItem,
        clearQueue,
        next,
        previous,
        toggle,
        seek,
        audioRef,
        heroCardRef,
        heroCoverRef,
        captureMorphSurface,
        consumeMorphSource,
        party,
        partyMember,
        partyConnected,
        partyError,
        partyChat,
        clockRttMs,
        createParty,
        joinParty,
        leaveParty,
        sendPartyControl,
        sendPartyChat,
      }}
    >
      {children}
      {/* Hidden YouTube audio engine (no visible YouTube video popup) */}
      <div
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-[124px] w-[220px] opacity-0"
        aria-hidden="true"
      >
        <div ref={ytContainerRef} />
      </div>
      <audio
        ref={audioRef}
        onTimeUpdate={(event) => {
          if (!isYouTubeTrack(currentRef.current)) setCurrentTime(event.currentTarget.currentTime);
        }}
        onLoadedMetadata={(event) => {
          if (!isYouTubeTrack(currentRef.current)) setDuration(event.currentTarget.duration || 0);
        }}
        onPlay={() => {
          if (!isYouTubeTrack(currentRef.current)) setIsPlaying(true);
        }}
        onPause={() => {
          if (!isYouTubeTrack(currentRef.current)) setIsPlaying(false);
        }}
        onEnded={() => {
          if (!isYouTubeTrack(currentRef.current)) handleTrackEnded();
        }}
      />
    </PlayerContext.Provider>
  );
}
