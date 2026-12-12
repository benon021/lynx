import { Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { LogoMark } from '@/components/icons/LogoMark';
import { BackwardIcon, ForwardIcon, PauseIcon, PlayIcon } from '@/components/icons/Transport';
import { Artwork } from '@/components/music/Artwork';
import { formatDuration } from '@/components/music/links';
import { useLyrics } from '@/lyrics/useLyrics';
import { sizedArtwork } from '@/lib/artwork';
import { useHighResArtwork } from '@/lib/highResArtwork';
import { getPlayhead, usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

function useClockParts(): { main: string; period: string } {
  const getParts = () => {
    const now = new Date();
    const h24 = now.getHours();
    const period = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    const min = String(now.getMinutes()).padStart(2, '0');
    return { main: `${h12}:${min}`, period };
  };
  const [parts, setParts] = useState(getParts);
  useEffect(() => {
    const id = setInterval(() => setParts(getParts()), 15_000);
    return () => clearInterval(id);
  }, []);
  return parts;
}

/**
 * Stacked folder-notch Now Playing widget adapted to Apple's Light ("White")
 * and Dark system colour tokens (`tokens.css`) with Apple Music crimson accents.
 */
export function NowPlayingWidget() {
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const setFullScreen = useUi((s) => s.setFullScreen);
  const lyricsQuery = useLyrics();
  const clock = useClockParts();
  const [elapsed, setElapsed] = useState(0);

  const duration = nowPlaying?.durationSec ?? 0;
  const artworkUrl = useHighResArtwork(nowPlaying?.title, nowPlaying?.artist, nowPlaying?.artworkUrl);

  useEffect(() => {
    if (!nowPlaying) return;
    const sync = () => setElapsed(getPlayhead()?.sec ?? 0);
    sync();
    const id = setInterval(sync, 250);
    return () => clearInterval(id);
  }, [nowPlaying?.videoId, playing]);

  const lyricWindow = useMemo(() => {
    const lines = lyricsQuery.data?.lines.filter((l) => l.text.trim().length > 0) ?? [];
    if (!lines.length || !lyricsQuery.data?.synced) return null;
    const ms = elapsed * 1000;
    let activeIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.timeMs <= ms) activeIdx = i;
      else break;
    }
    return {
      prev: activeIdx > 0 ? lines[activeIdx - 1]!.text : '',
      current: lines[activeIdx]?.text ?? '',
      next: activeIdx + 1 < lines.length ? lines[activeIdx + 1]!.text : '',
    };
  }, [lyricsQuery.data, elapsed]);

  if (!nowPlaying) return null;

  const pct = duration > 0 ? Math.min(100, Math.max(0, (elapsed / duration) * 100)) : 0;

  const seekClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    usePlayer.getState().seek(ratio * duration);
  };

  return (
    <div className="mx-(--body-gutter) mt-3 mb-8 w-[min(326px,calc(100%-2*var(--body-gutter)))] px-2.5 select-none">
      <div className="relative pt-1">
        {/* Top-right recessed Apple Music red clock tab */}
        <div
          className="absolute top-[11px] right-0 z-0 flex h-[44px] w-[142px] items-start justify-end rounded-tr-[24px] rounded-tl-[12px] bg-key-bg pt-2 pr-4 shadow-[0_6px_22px_rgba(var(--keyColor-rgb),0.4)]"
        >
          <span className="type-[700_13px/15px] tracking-tight tabular-nums text-white">
            {clock.main}
            <sup className="ml-0.5 text-[8.5px] font-bold">{clock.period}</sup>
          </span>
        </div>

        {/* Sculpted folder-notch card silhouette adapting automatically to Light & Dark */}
        <div className="relative z-1">
          <svg
            aria-hidden="true"
            viewBox="0 0 320 264"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_18px_38px_var(--dialogShadowColor)]"
          >
            <path
              d="
                M 28 0
                L 158 0
                C 178 0, 186 42, 206 42
                L 292 42
                C 308 42, 320 54, 320 70
                L 320 236
                C 320 251.5, 307.5 264, 292 264
                L 28 264
                C 12.5 264, 0 251.5, 0 236
                L 0 28
                C 0 12.5, 12.5 0, 28 0
                Z
              "
              fill="var(--systemGray6)"
              stroke="var(--labelDivider)"
              strokeWidth="1"
            />
          </svg>

          <div className="relative z-1 flex flex-col pt-3 pb-4">
            {/* Top-left shoulder: Lynx mark & wordmark */}
            <div className="mb-3 flex h-8 w-[54%] items-center gap-2 pl-5">
              <LogoMark size={24} className="shrink-0 text-key" />
              <span className="type-[700_17px/20px] tracking-tight text-key">lynx</span>
            </div>

            {/* Protruding middle Apple frosted-glass capsule */}
            <button
              type="button"
              onClick={() => setFullScreen(true)}
              className="-mx-2.5 flex items-center gap-3 rounded-[22px] border border-[color-mix(in_srgb,var(--glassMaterialInnerStroke)_22%,transparent)] bg-[var(--glassMaterialBackground)] p-2.5 text-left shadow-[0_12px_30px_var(--glassMaterialShadowColor),inset_0_1px_0_rgba(255,255,255,0.35)] [backdrop-filter:blur(28px)_saturate(180%)] transition hover:brightness-105"
            >
              <div className="size-[66px] shrink-0 overflow-hidden rounded-[14px] bg-quinary shadow-sm">
                <Artwork
                  src={artworkUrl ? (sizedArtwork(artworkUrl, 160) ?? artworkUrl) : null}
                  displayWidth={66}
                  radius="14px"
                />
              </div>

              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="type-[700_9.5px/12px] tracking-[0.06em] text-secondary uppercase">
                    • Now Playing
                  </span>
                  <span className="grid size-4 shrink-0 place-items-center rounded-full bg-key-bg text-white">
                    <Check size={10} strokeWidth={3.2} />
                  </span>
                </div>

                {/* 3-line live synced lyric stack */}
                <div className="mt-1 flex flex-col leading-tight">
                  <span className="truncate type-[500_10.5px/14px] text-tertiary">
                    {lyricWindow ? lyricWindow.prev || '\u00A0' : nowPlaying.artist || '\u00A0'}
                  </span>
                  <span className="truncate type-[600_12.5px/16px] text-key">
                    {lyricWindow ? lyricWindow.current || nowPlaying.title : nowPlaying.title}
                  </span>
                  <span className="truncate type-[500_10.5px/14px] text-tertiary">
                    {lyricWindow ? lyricWindow.next || '\u00A0' : 'Synced on Lynx'}
                  </span>
                </div>
              </div>
            </button>

            {/* Bottom song title, artist, scrubber knob, and transport */}
            <div className="px-5 pt-3.5 text-center">
              <p className="truncate type-[700_14px/18px] text-primary">{nowPlaying.title}</p>
              {nowPlaying.artist && (
                <p className="mt-0.5 truncate type-[400_11.5px/15px] text-secondary">{nowPlaying.artist}</p>
              )}

              {/* Seekbar with glowing dot knob */}
              <div className="mt-2.5">
                <div
                  onClick={seekClick}
                  className="relative flex h-3.5 cursor-pointer items-center"
                  role="slider"
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={Math.floor(duration)}
                  aria-valuenow={Math.floor(elapsed)}
                >
                  <div className="relative h-[3px] w-full rounded-full bg-quaternary">
                    <div
                      className="h-full rounded-full bg-key-bg"
                      style={{ width: `${pct}%` }}
                    />
                    <span
                      className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-key-bg shadow-[0_0_8px_rgba(var(--keyColor-rgb),0.75)]"
                      style={{ left: `${pct}%` }}
                    />
                  </div>
                </div>
                <div className="-mt-0.5 flex justify-between type-[500_10px/12px] tabular-nums text-tertiary">
                  <span>{formatDuration(Math.floor(elapsed))}</span>
                  <span>{duration > 0 ? formatDuration(Math.floor(duration)) : '--:--'}</span>
                </div>
              </div>

              {/* Transport */}
              <div className="mt-2 flex items-center justify-center gap-6">
                <button
                  type="button"
                  aria-label="Previous"
                  onClick={() => usePlayer.getState().previous()}
                  className="grid size-8 place-items-center rounded-full text-secondary transition hover:bg-quinary hover:text-primary active:scale-90"
                >
                  <BackwardIcon size={18} />
                </button>
                <button
                  type="button"
                  aria-label={playing ? 'Pause' : 'Play'}
                  onClick={() => usePlayer.getState().togglePlay()}
                  className="grid size-10 place-items-center rounded-full bg-key-bg text-white shadow-[0_4px_16px_rgba(var(--keyColor-rgb),0.45)] transition hover:brightness-110 active:scale-90"
                >
                  {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
                </button>
                <button
                  type="button"
                  aria-label="Next"
                  onClick={() => usePlayer.getState().next()}
                  className="grid size-8 place-items-center rounded-full text-secondary transition hover:bg-quinary hover:text-primary active:scale-90"
                >
                  <ForwardIcon size={18} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
