import { ArrowDownCircle, Menu, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { LiquidGlass } from '@/components/LiquidGlass';
import { HomeIcon, IdentifyIcon, SearchIcon } from '@/components/icons/NavIcons';
import { PauseIcon, PlayIcon } from '@/components/icons/Transport';
import { sizedArtwork } from '@/lib/artwork';
import { useHighResArtwork } from '@/lib/highResArtwork';
import { usePlayer } from '@/state/player';
import { useUi } from '@/state/ui';

const TABS = [
  { to: '/home', label: 'Home', Icon: HomeIcon },
  { to: '/search', label: 'Search', Icon: SearchIcon },
  { to: '/identify', label: 'Identify', Icon: IdentifyIcon },
  {
    to: '/downloaded',
    label: 'Offline',
    Icon: ({ size = 16, className = '' }: { size?: number; className?: string }) => (
      <ArrowDownCircle size={size} strokeWidth={1.9} className={className} />
    ),
  },
] as const;

export function MobileLiquidDock() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const setDrawerOpen = useUi((s) => s.setDrawerOpen);
  const setFullScreen = useUi((s) => s.setFullScreen);
  const nowPlaying = usePlayer((s) => s.nowPlaying);
  const playing = usePlayer((s) => s.status === 'playing' || s.status === 'buffering');
  const miniArt = useHighResArtwork(nowPlaying?.title, nowPlaying?.artist, nowPlaying?.artworkUrl);

  const [expanded, setExpanded] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [wobble, setWobble] = useState(false);

  // Drag state for the Liquid Droplet lens
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragPct, setDragPct] = useState<number | null>(null);
  const [dragStretch, setDragStretch] = useState(0);
  const lastX = useRef(0);
  const dragging = useRef(false);

  const routeIndex = Math.max(
    0,
    TABS.findIndex((t) => pathname.startsWith(t.to)),
  );
  const [activeIndex, setActiveIndex] = useState(routeIndex);

  useEffect(() => {
    setActiveIndex(routeIndex);
  }, [routeIndex]);

  // Subtle scroll reactivity: scale dock to 0.98 while feed scrolls
  useEffect(() => {
    const scroller = document.getElementById('scrollable-page');
    if (!scroller) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      setScrolling(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setScrolling(false), 160);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (timer) clearTimeout(timer);
    };
  }, []);

  const selectTab = (idx: number) => {
    setActiveIndex(idx);
    setWobble(true);
    setTimeout(() => setWobble(false), 320);
    navigate(TABS[idx]!.to);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    lastX.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const rel = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const maxStart = 75; // 100% - 25% tab width
    setDragPct(Math.max(0, Math.min(maxStart, rel * 100 - 12.5)));
    const vx = Math.abs(e.clientX - lastX.current);
    lastX.current = e.clientX;
    setDragStretch(Math.min(1, vx / 28));
  };

  const onPointerUp = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (dragPct !== null) {
      const snapped = Math.max(0, Math.min(3, Math.round(dragPct / 25)));
      setDragPct(null);
      setDragStretch(0);
      selectTab(snapped);
    }
  };

  const lensLeft = dragPct !== null ? `${dragPct}%` : `${activeIndex * 25}%`;
  const scaleX = dragPct !== null ? 1.12 + dragStretch * 0.24 : wobble ? 1.24 : 1;
  const scaleY = dragPct !== null ? 0.92 - dragStretch * 0.11 : wobble ? 0.84 : 1;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-3 z-(--z-web-chrome) mx-auto hidden h-[106px] max-w-[540px] px-4 transition-transform duration-200 ease-out max-sm:block"
      style={{ transform: `scale(${scrolling ? 0.98 : 1})` }}
    >
      {/* Top / Lifted row: Left utility button, Center mini-bar, Right '+' button */}
      <div
        className="pointer-events-auto absolute inset-x-4 bottom-0 flex items-center justify-between gap-2.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ transform: expanded ? 'translateY(-60px)' : 'translateY(0)' }}
      >
        <button
          type="button"
          aria-label="Open menu"
          onClick={() => setDrawerOpen(true)}
          className="shrink-0 transition-transform active:scale-85"
        >
          <LiquidGlass borderRadius={21} className="grid size-[42px] place-items-center">
            <Menu size={18} className="text-white" />
          </LiquidGlass>
        </button>

        <LiquidGlass
          borderRadius={21}
          className="flex h-[42px] min-w-0 flex-1 items-center px-2.5"
        >
          {nowPlaying ? (
            <div className="flex h-full w-full items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setFullScreen(true)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                {miniArt && (
                  <img
                    src={sizedArtwork(miniArt, 64) ?? miniArt}
                    alt=""
                    className="size-7 shrink-0 rounded-[8px] object-cover"
                  />
                )}
                <div className="min-w-0">
                  <p className="truncate type-[600_12px/14px] text-white">{nowPlaying.title}</p>
                  {nowPlaying.artist && (
                    <p className="truncate type-[400_10px/12px] text-white/70">{nowPlaying.artist}</p>
                  )}
                </div>
              </button>
              <button
                type="button"
                aria-label={playing ? 'Pause' : 'Play'}
                onClick={() => usePlayer.getState().togglePlay()}
                className="grid size-7 shrink-0 place-items-center rounded-full text-white hover:bg-white/10"
              >
                {playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/home')}
              className="flex h-full w-full items-center justify-center type-[600_13px/16px] text-white/85"
            >
              lynx
            </button>
          )}
        </LiquidGlass>

        <button
          type="button"
          aria-label="Open navigation dock"
          onClick={() => setExpanded(true)}
          className={`shrink-0 transition-all duration-200 active:scale-82 ${
            expanded ? 'pointer-events-none scale-75 opacity-0' : 'scale-100 opacity-100'
          }`}
        >
          <LiquidGlass borderRadius={21} className="grid size-[42px] place-items-center">
            <Plus size={19} className="text-white" />
          </LiquidGlass>
        </button>
      </div>

      {/* Expanded 4-tab Liquid Glass pill with draggable Liquid Droplet lens */}
      <div
        className={`pointer-events-auto absolute inset-x-4 bottom-0 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          expanded ? 'translate-y-0 scale-100 opacity-100' : 'pointer-events-none translate-y-2 scale-90 opacity-0'
        }`}
      >
        <LiquidGlass borderRadius={22} className="flex h-[46px] w-full items-center gap-1 px-1.5">
          <div
            ref={trackRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="relative flex h-[38px] flex-1 touch-none items-center p-[3px] select-none"
          >
            {/* Wobbly Liquid Droplet Active Lens */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[1px] bottom-[1px] w-1/4 overflow-hidden rounded-[24px] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                left: lensLeft,
                transform: `scale(${scaleX}, ${scaleY})`,
                backgroundColor: 'rgba(255, 255, 255, 0.14)',
                backgroundImage:
                  'linear-gradient(135deg, rgba(255,255,255,0.46) 0%, rgba(250,36,60,0.10) 55%, rgba(255,255,255,0.22) 100%)',
                borderTop: '1.5px solid rgba(255,255,255,0.75)',
                borderLeft: '1px solid rgba(255,255,255,0.55)',
                borderBottom: '1px solid rgba(250,36,60,0.22)',
                borderRight: '1px solid rgba(250,36,60,0.18)',
                boxShadow: '0 3px 10px rgba(250, 36, 60, 0.16)',
              }}
            >
              <div
                className="h-[45%] w-full"
                style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.72) 0%, transparent 100%)' }}
              />
            </div>

            {TABS.map(({ to, label, Icon }, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={to}
                  type="button"
                  onClick={() => selectTab(idx)}
                  className={`relative z-1 flex flex-1 flex-col items-center justify-center gap-0.5 transition-opacity duration-200 ${
                    expanded ? 'opacity-100' : 'opacity-0'
                  } ${active ? 'text-[#FA243C]' : 'text-white/80'}`}
                >
                  <Icon size={16} />
                  <span className="type-[600_9.5px/11px]">{label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="Collapse navigation dock"
            onClick={() => setExpanded(false)}
            className="grid size-8 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10"
          >
            <Minus size={16} />
          </button>
        </LiquidGlass>
      </div>
    </div>
  );
}
