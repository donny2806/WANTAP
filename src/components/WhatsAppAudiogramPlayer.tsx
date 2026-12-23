import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Mic, Music2, Pause, Play } from 'lucide-react';

interface WhatsAppAudiogramPlayerProps {
  messageId: string;
  src?: string;
  loading?: boolean;
  error?: string;
  isVoiceNote: boolean;
  fromMe: boolean;
  durationSec?: number | null;
  waveform?: number[] | null;
  avatarUrl?: string | null;
  onRequestLoad: () => void;
  loadingLabel: string;
  playLabel: string;
}

const BAR_COUNT = 32;
let activeAudioEl: HTMLAudioElement | null = null;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function buildFallbackWaveform(seedStr: string, count = BAR_COUNT): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i += 1) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i += 1) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    const n = ((hash >>> 0) % 1000) / 1000;
    const envelope = Math.sin((i / (count - 1)) * Math.PI) * 0.52 + 0.48;
    const height = Math.round(Math.max(18, Math.min(98, (22 + n * 76) * envelope)));
    bars.push(height);
  }
  return bars;
}

function normalizeWaveform(raw: number[] | null | undefined, seedStr: string): number[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return buildFallbackWaveform(seedStr, BAR_COUNT);
  }
  const nums = raw.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0);
  if (nums.length < 4) return buildFallbackWaveform(seedStr, BAR_COUNT);
  const maxVal = Math.max(...nums, 1);
  const out: number[] = [];
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const start = Math.floor((i * nums.length) / BAR_COUNT);
    const end = Math.max(start + 1, Math.floor(((i + 1) * nums.length) / BAR_COUNT));
    let sum = 0;
    for (let j = start; j < Math.min(end, nums.length); j += 1) {
      sum += nums[j];
    }
    const avg = sum / Math.max(1, Math.min(end, nums.length) - start);
    const pct = Math.round(Math.max(16, Math.min(100, (avg / maxVal) * 100)));
    out.push(pct);
  }
  return out;
}

const SPEEDS = [1, 1.5, 2] as const;

export const WhatsAppAudiogramPlayer: React.FC<WhatsAppAudiogramPlayerProps> = ({
  messageId,
  src,
  loading = false,
  error,
  isVoiceNote,
  fromMe,
  durationSec,
  waveform,
  avatarUrl,
  onRequestLoad,
  loadingLabel,
  playLabel,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const autoPlayAfterLoadRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [metaDuration, setMetaDuration] = useState<number>(durationSec && durationSec > 0 ? durationSec : 0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const bars = useMemo(() => normalizeWaveform(waveform, messageId), [waveform, messageId]);
  const totalDuration = metaDuration > 0 ? metaDuration : durationSec && durationSec > 0 ? durationSec : 0;
  const progress = totalDuration > 0 ? Math.min(1, Math.max(0, currentTime / totalDuration)) : 0;
  const speed = SPEEDS[speedIdx];

  useEffect(() => {
    if (durationSec && durationSec > 0 && metaDuration <= 0) {
      setMetaDuration(durationSec);
    }
  }, [durationSec, metaDuration]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = speed;
  }, [speed, src]);

  useEffect(() => {
    const el = audioRef.current;
    if (src && el && autoPlayAfterLoadRef.current) {
      autoPlayAfterLoadRef.current = false;
      if (activeAudioEl && activeAudioEl !== el) {
        activeAudioEl.pause();
      }
      activeAudioEl = el;
      el.play().catch(() => {});
    }
  }, [src]);

  useEffect(() => {
    return () => {
      if (audioRef.current && activeAudioEl === audioRef.current) {
        activeAudioEl = null;
      }
    };
  }, []);

  const handleTogglePlay = () => {
    if (!src) {
      autoPlayAfterLoadRef.current = true;
      onRequestLoad();
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      if (activeAudioEl && activeAudioEl !== el) {
        activeAudioEl.pause();
      }
      activeAudioEl = el;
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const handleSeek = (clientX: number) => {
    const el = audioRef.current;
    const track = trackRef.current;
    if (!el || !track || !totalDuration) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextTime = ratio * totalDuration;
    el.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const cycleSpeed = () => {
    setSpeedIdx((prev) => (prev + 1) % SPEEDS.length);
  };

  return (
    <div className="mb-1 min-w-[235px] max-w-[300px] sm:min-w-[265px] select-none">
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setMetaDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(0);
          }}
          className="hidden"
        />
      )}

      <div className="flex items-center gap-2.5 py-0.5">
        {/* Play / Pause Button */}
        <button
          type="button"
          onClick={handleTogglePlay}
          disabled={loading}
          title={isPlaying ? 'Pause' : playLabel}
          aria-label={isPlaying ? 'Pause' : playLabel}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#e9edef] transition hover:bg-white/10 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-5 w-5 animate-spin text-[#00a884]" />
          ) : isPlaying ? (
            <Pause className="h-5 w-5 fill-current" />
          ) : (
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          )}
        </button>

        {/* Audiogram Waveform + Duration Row */}
        <div className="min-w-0 flex-1 space-y-1">
          <div
            ref={trackRef}
            onClick={(e) => {
              if (!src) {
                handleTogglePlay();
                return;
              }
              handleSeek(e.clientX);
            }}
            role="slider"
            tabIndex={0}
            aria-label="Audiogram"
            aria-valuemin={0}
            aria-valuemax={Math.round(totalDuration)}
            aria-valuenow={Math.round(currentTime)}
            onKeyDown={(e) => {
              const el = audioRef.current;
              if (!el || !totalDuration) return;
              if (e.key === 'ArrowRight') {
                el.currentTime = Math.min(totalDuration, el.currentTime + 2);
              } else if (e.key === 'ArrowLeft') {
                el.currentTime = Math.max(0, el.currentTime - 2);
              }
            }}
            className="relative flex h-8 cursor-pointer items-center gap-[2px]"
          >
            {bars.map((heightPct, i) => {
              const barRatio = (i + 0.5) / bars.length;
              const isPlayed = progress > 0 && barRatio <= progress;
              return (
                <span
                  key={i}
                  className={`flex-1 rounded-full transition-colors duration-100 ${
                    isPlayed
                      ? fromMe
                        ? 'bg-[#53bdeb]'
                        : 'bg-[#00a884]'
                      : fromMe
                        ? 'bg-white/35'
                        : 'bg-[#8696a0]/55'
                  }`}
                  style={{ height: `${heightPct}%`, minHeight: '4px' }}
                />
              );
            })}
            {/* Progress Dot */}
            <span
              className={`pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm transition-all duration-75 ${
                fromMe ? 'bg-[#53bdeb]' : 'bg-[#00a884]'
              }`}
              style={{ left: `${progress * 100}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[10.5px] leading-none text-[#ffffff99] tabular-nums">
            <span>
              {loading
                ? loadingLabel
                : isPlaying || currentTime > 0
                  ? formatAudioTime(currentTime)
                  : totalDuration > 0
                    ? formatAudioTime(totalDuration)
                    : '0:00'}
            </span>
            {src && (
              <button
                type="button"
                onClick={cycleSpeed}
                className="rounded-full bg-black/25 px-1.5 py-0.5 text-[10px] font-bold text-[#e9edef] transition hover:bg-black/40"
                title="Playback speed"
              >
                {speed}x
              </button>
            )}
          </div>
        </div>

        {/* Authentic WA Avatar + Mic / Music badge */}
        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#374248]/90 text-[#e9edef]">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="h-10 w-10 rounded-full object-cover"
            />
          ) : isVoiceNote ? (
            <Mic className="h-4.5 w-4.5 text-[#aebac1]" />
          ) : (
            <Music2 className="h-4.5 w-4.5 text-[#aebac1]" />
          )}
          <span
            className={`absolute -bottom-0.5 -left-0.5 flex h-4 w-4 items-center justify-center rounded-full shadow ${
              isPlaying || progress > 0 ? 'bg-[#53bdeb] text-[#0b141a]' : 'bg-[#00a884] text-[#0b141a]'
            }`}
          >
            {isVoiceNote ? <Mic className="h-2.5 w-2.5" /> : <Music2 className="h-2.5 w-2.5" />}
          </span>
        </div>
      </div>

      {error && <p className="mt-1 text-[11px] text-red-300">{error}</p>}
    </div>
  );
};
