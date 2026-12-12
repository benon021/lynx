import { ExternalLink, LayoutGrid, List, Mic, RotateCcw, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { LogoMark } from '@/components/icons/LogoMark';
import { PauseIcon, PlayIcon } from '@/components/icons/Transport';
import { Artwork } from '@/components/music/Artwork';
import { detailButton } from '@/components/music/DetailHeader';
import { FavoriteButton } from '@/components/music/FavoriteButton';
import { TrackMenu } from '@/components/music/TrackMenu';
import { albumHref } from '@/components/music/links';
import { playTrack } from '@/components/music/play';
import { useYouTubeReady } from '@/data/music/queries';
import type { Track } from '@/data/music/types';
import { captureMicSample } from '@/recognition/audioCapture';
import { identifyWithAudD, useRecognitionSettings, type RecognizedSong } from '@/recognition/audd';
import {
  matchRecognizedToLynx,
  useRecognitionHistory,
  type RecognitionHistoryEntry,
} from '@/recognition/matchAndHistory';
import { usePlayer } from '@/state/player';

type Phase = 'idle' | 'listening' | 'identifying' | 'matched' | 'not-found' | 'error';

const LISTEN_MS = 7500;
const BAR_COUNT = 32;
const ZERO_BARS = new Array<number>(BAR_COUNT).fill(0);
const RING_RADIUS = 76;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function formatWhen(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function searchHref(song: RecognizedSong): string {
  const q = `${song.title} ${song.artist}`.trim();
  return `/search?q=${encodeURIComponent(q)}`;
}

const rowBase = [
  'group/row relative grid h-[56px] items-center rounded-[12px] px-2.5',
  'grid-cols-[minmax(0,40fr)_minmax(0,26fr)_minmax(0,22fr)_auto] gap-x-3',
  'max-md:grid-cols-[minmax(0,1fr)_auto]',
  'hover:bg-tracklist-hover data-current:bg-[color-mix(in_srgb,var(--systemPrimary)_12%,transparent)]',
  'before:pointer-events-none before:absolute before:inset-x-2.5 before:top-0 before:border-t-[0.5px] before:border-t-divider',
  'first:before:border-t-transparent hover:before:border-t-transparent data-current:before:border-t-transparent',
  '[&:hover+&]:before:border-t-transparent [&[data-current]+&]:before:border-t-transparent',
].join(' ');

export default function IdentifyPage() {
  const { ready: ytReady } = useYouTubeReady();
  const apiToken = useRecognitionSettings((s) => s.apiToken);
  const setApiToken = useRecognitionSettings((s) => s.setApiToken);
  const history = useRecognitionHistory((s) => s.entries);
  const addEntry = useRecognitionHistory((s) => s.addEntry);
  const removeEntry = useRecognitionHistory((s) => s.removeEntry);
  const clearHistory = useRecognitionHistory((s) => s.clearHistory);

  const [phase, setPhase] = useState<Phase>('idle');
  const [bars, setBars] = useState<number[]>(ZERO_BARS);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recognized, setRecognized] = useState<RecognizedSong | null>(null);
  const [matchedTrack, setMatchedTrack] = useState<Track | null>(null);
  const [matchingCatalog, setMatchingCatalog] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showKeyBox, setShowKeyBox] = useState(false);
  const [keyDraft, setKeyDraft] = useState(apiToken);
  const [historyView, setHistoryView] = useState<'grid' | 'list'>('grid');

  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setKeyDraft(apiToken);
  }, [apiToken]);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  const stopListening = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setPhase('idle');
    setBars(ZERO_BARS);
    setElapsedMs(0);
  };

  const startRecognition = async () => {
    controllerRef.current?.abort();
    const ctrl = new AbortController();
    controllerRef.current = ctrl;

    setRecognized(null);
    setMatchedTrack(null);
    setErrorMessage(null);
    setElapsedMs(0);
    setShowKeyBox(false);
    setPhase('listening');

    // Pause active Lynx playback so the mic listens cleanly to the room.
    const player = usePlayer.getState();
    if (player.status === 'playing' || player.status === 'buffering') {
      player.togglePlay();
    }

    try {
      const wavBlob = await captureMicSample({
        durationMs: LISTEN_MS,
        signal: ctrl.signal,
        onLevel: (levels, elapsed) => {
          setBars(levels);
          setElapsedMs(elapsed);
        },
      });
      if (ctrl.signal.aborted) return;

      setPhase('identifying');
      setBars(ZERO_BARS);

      const song = await identifyWithAudD(wavBlob, useRecognitionSettings.getState().apiToken, ctrl.signal);
      if (ctrl.signal.aborted) return;

      if (!song) {
        setPhase('not-found');
        return;
      }

      setRecognized(song);
      setPhase('matched');

      let track: Track | null = null;
      if (ytReady) {
        setMatchingCatalog(true);
        try {
          track = await matchRecognizedToLynx(song);
        } finally {
          setMatchingCatalog(false);
        }
      }
      if (ctrl.signal.aborted) return;

      setMatchedTrack(track);
      addEntry(song, track);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setPhase('idle');
        return;
      }
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setPhase('error');
    } finally {
      if (controllerRef.current === ctrl) controllerRef.current = null;
    }
  };

  const isListening = phase === 'listening';
  const isIdentifying = phase === 'identifying';
  const isBusy = isListening || isIdentifying;
  const progress = Math.min(1, Math.max(0, elapsedMs / LISTEN_MS));
  const remainingSec = Math.max(1, Math.ceil((LISTEN_MS - elapsedMs) / 1000));
  const albumLink = matchedTrack?.album?.id ? albumHref(matchedTrack.album.id) : null;
  const matchedArt = matchedTrack?.thumbnail ?? recognized?.artworkUrl ?? null;

  return (
    <>
      <PageHeader title="Identify Music" />

      <section className="mx-(--body-gutter) pt-6 pb-10">
        {phase === 'matched' && recognized ? (
          /* Matched Spotlight — styled after Lynx's DetailHeader */
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-8 gap-y-5 py-4 max-md:grid-cols-1 max-md:justify-items-center max-md:text-center">
            <div className="relative w-[196px] rounded-artwork-lg shadow-[0_14px_32px_0_var(--radiosityShadowColor)] max-md:w-[min(210px,62vw)]">
              {matchedArt && (
                <div className="absolute inset-0 -z-1 scale-90 opacity-35 blur-[24px] saturate-200" aria-hidden="true">
                  <Artwork src={matchedArt} displayWidth={80} radius="var(--radius-artwork-large)" />
                </div>
              )}
              <Artwork
                src={matchedArt}
                displayWidth={196}
                radius="var(--radius-artwork-large)"
                eager
              />
            </div>

            <div className="flex min-w-0 flex-col max-md:items-center">
              <h2 className="truncate type-large-title-emphasized leading-tight text-primary max-w-full">
                {recognized.title}
              </h2>
              <p className="mt-1 truncate type-title-2 text-secondary max-w-full">{recognized.artist}</p>
              {recognized.album && (
                <p className="mt-1 truncate type-callout text-tertiary max-w-full">
                  {albumLink ? (
                    <PrefetchLink to={albumLink} className="hover:underline">
                      {recognized.album}
                    </PrefetchLink>
                  ) : (
                    recognized.album
                  )}
                  {recognized.releaseDate ? ` · ${recognized.releaseDate.slice(0, 4)}` : ''}
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center gap-2.5 max-md:justify-center">
                {matchingCatalog ? (
                  <button className={detailButton.pill} disabled>
                    Matching…
                  </button>
                ) : matchedTrack ? (
                  <>
                    <button className={detailButton.pill} onClick={() => playTrack(matchedTrack)}>
                      <PlayIcon size={16} />
                      <span>Play</span>
                    </button>
                    <FavoriteButton
                      videoId={matchedTrack.videoId}
                      className={detailButton.circle}
                      size={17}
                    />
                    <TrackMenu track={matchedTrack} className={detailButton.circle} />
                  </>
                ) : (
                  <Link to={searchHref(recognized)} className={detailButton.pill}>
                    <Search size={15} />
                    <span>Search in Lynx</span>
                  </Link>
                )}

                <button
                  className={detailButton.circle}
                  aria-label="Identify another song"
                  title="Identify another song"
                  onClick={() => void startRecognition()}
                >
                  <RotateCcw size={15} />
                </button>

                {recognized.songLink && (
                  <a
                    href={recognized.songLink}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open external song link"
                    title="Open external song link"
                    className={detailButton.circle}
                  >
                    <ExternalLink size={15} />
                  </a>
                )}
              </div>

              {!matchingCatalog && !matchedTrack && (
                <p className="mt-2.5 type-footnote text-tertiary">
                  Not directly matched in YouTube Music. Use Search in Lynx to pick a version.
                </p>
              )}
            </div>
          </div>
        ) : (
          /* Tactile Listen Stage */
          <div className="flex flex-col items-center py-6 text-center">
            <div className="relative grid size-[176px] place-items-center">
              {isListening && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-1 animate-pulse rounded-full bg-key-bg/20 blur-xl"
                />
              )}

              {/* Thin circular progress / spinner ring */}
              <svg
                className={`pointer-events-none absolute inset-0 size-full -rotate-90 ${
                  isIdentifying ? 'animate-spin [animation-duration:1.4s]' : ''
                }`}
                viewBox="0 0 176 176"
                aria-hidden="true"
              >
                {isListening && (
                  <>
                    <circle
                      cx="88"
                      cy="88"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="text-quinary"
                    />
                    <circle
                      cx="88"
                      cy="88"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      strokeDashoffset={RING_CIRCUMFERENCE * (1 - progress)}
                      className="text-key transition-[stroke-dashoffset] duration-100 ease-linear"
                    />
                  </>
                )}
                {isIdentifying && (
                  <circle
                    cx="88"
                    cy="88"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray={`${RING_CIRCUMFERENCE * 0.28} ${RING_CIRCUMFERENCE}`}
                    className="text-key"
                  />
                )}
              </svg>

              <button
                type="button"
                onClick={() => (isBusy ? stopListening() : void startRecognition())}
                aria-label={isBusy ? 'Stop listening' : 'Tap to identify music'}
                className={`relative z-1 grid size-[132px] place-items-center rounded-full bg-gradient-to-b from-[#ff3850] via-[#fa233b] to-[#c91026] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_18px_44px_-8px_rgba(250,35,59,0.52)] transition-transform duration-200 active:scale-95 ${
                  isListening ? 'scale-[1.03]' : 'hover:scale-[1.04]'
                }`}
              >
                <LogoMark size={48} className="text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.25)]" />
              </button>
            </div>

            {/* Clean status & live hairline equalizer */}
            <div className="mt-5 flex min-h-[76px] flex-col items-center justify-start">
              {isListening ? (
                <>
                  <div className="mb-3 flex h-7 items-center justify-center gap-[3px]" aria-hidden="true">
                    {bars.map((level, idx) => {
                      const pct = Math.max(12, Math.round(level * 100));
                      return (
                        <span
                          key={idx}
                          className="w-[2.5px] rounded-full bg-key transition-[height] duration-75"
                          style={{ height: `${pct}%`, opacity: 0.45 + level * 0.55 }}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2 type-callout text-secondary">
                    <span className="size-1.5 animate-pulse rounded-full bg-key-bg" />
                    <Mic size={13} className="text-key" />
                    <span className="tabular-nums text-primary">Listening · {remainingSec}s</span>
                    <span aria-hidden="true">·</span>
                    <button className="text-secondary hover:text-primary" onClick={stopListening}>
                      Cancel
                    </button>
                  </div>
                </>
              ) : isIdentifying ? (
                <div className="flex items-center gap-2 pt-2 type-callout text-secondary">
                  <span>Identifying song…</span>
                  <span aria-hidden="true">·</span>
                  <button className="hover:text-primary" onClick={stopListening}>
                    Cancel
                  </button>
                </div>
              ) : phase === 'not-found' ? (
                <div className="flex max-w-[420px] flex-col items-center">
                  <p className="type-title-3-emphasized text-primary">No match found</p>
                  <p className="mt-1 type-callout text-secondary">
                    Hold closer to the audio source and avoid background noise.
                  </p>
                  <button className={`mt-4 ${detailButton.pill}`} onClick={() => void startRecognition()}>
                    Try Again
                  </button>
                </div>
              ) : phase === 'error' && errorMessage ? (
                <div className="flex max-w-[460px] flex-col items-center">
                  <p className="type-title-3-emphasized text-key">Couldn’t identify song</p>
                  <p className="mt-1 type-callout text-secondary">{errorMessage}</p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    <button className={detailButton.pill} onClick={() => void startRecognition()}>
                      Try Again
                    </button>
                    <button
                      className="rounded-pill bg-quinary px-4 py-2 type-callout-emphasized text-primary hover:bg-quaternary"
                      onClick={() => setShowKeyBox((v) => !v)}
                    >
                      API Key
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="type-title-3-emphasized text-primary">Tap to listen</p>
                  <p className="mt-1 type-callout text-secondary">Identify music playing around you</p>
                </>
              )}
            </div>
          </div>
        )}

        {showKeyBox && (
          <div className="mx-auto mt-2 mb-4 max-w-[520px] rounded-[14px] bg-quinary p-4">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="type-body-emphasized text-primary">AudD Free Tier API Key</span>
              <button
                className="grid size-6 place-items-center rounded-full text-secondary hover:bg-quaternary"
                aria-label="Close key settings"
                onClick={() => setShowKeyBox(false)}
              >
                <X size={14} />
              </button>
            </div>
            <p className="mb-3 type-callout text-secondary">
              Get up to 300 free scans (no credit card) at{' '}
              <a className="text-key hover:underline" href="https://dashboard.audd.io/" target="_blank" rel="noreferrer">
                dashboard.audd.io
              </a>{' '}
              and paste your key below (stored only in your browser).
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                className="min-w-0 flex-1 rounded-[10px] border border-divider bg-page px-3 py-2 type-body text-primary"
                placeholder="Paste AudD api_token (leave empty for test mode)"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.currentTarget.value)}
                autoComplete="off"
              />
              <button
                className="rounded-[10px] bg-key-bg px-4 py-2 type-callout-emphasized text-white hover:opacity-90"
                onClick={() => {
                  setApiToken(keyDraft);
                  setShowKeyBox(false);
                }}
              >
                Save
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Recently Identified — Full-width Lynx TrackList rhythm */}
      <section className="mx-(--body-gutter) pb-14" aria-label="Recently identified">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="type-title-2-emphasized text-primary">Recently Identified</h2>
          <div className="flex items-center gap-2">
            {history.length > 0 && (
              <>
                <div className="inline-flex rounded-pill bg-quinary p-0.5">
                  <button
                    type="button"
                    aria-label="Grid view"
                    onClick={() => setHistoryView('grid')}
                    className={`grid size-7 place-items-center rounded-full transition-colors ${
                      historyView === 'grid' ? 'bg-key-bg text-white' : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <LayoutGrid size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label="List view"
                    onClick={() => setHistoryView('list')}
                    className={`grid size-7 place-items-center rounded-full transition-colors ${
                      historyView === 'list' ? 'bg-key-bg text-white' : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <List size={14} />
                  </button>
                </div>
                <button
                  className="type-callout text-secondary transition-colors hover:text-key"
                  onClick={clearHistory}
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>

        {history.length === 0 ? (
          <p className="border-t-[0.5px] border-t-divider pt-4 type-body text-secondary">
            Songs you identify will appear here.
          </p>
        ) : historyView === 'grid' ? (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {history.map((entry) => (
              <HistoryCard key={entry.id} entry={entry} onRemove={() => removeEntry(entry.id)} />
            ))}
          </ul>
        ) : (
          <ul className="flex flex-col">
            {history.map((entry) => (
              <HistoryRow key={entry.id} entry={entry} onRemove={() => removeEntry(entry.id)} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function HistoryRow({ entry, onRemove }: { entry: RecognitionHistoryEntry; onRemove: () => void }) {
  const { recognized, matchedTrack, recognizedAt } = entry;
  const activeVideoId = usePlayer((s) => s.nowPlaying?.videoId);
  const playerStatus = usePlayer((s) => s.status);
  const isCurrent = Boolean(matchedTrack && activeVideoId === matchedTrack.videoId);
  const isPlaying = isCurrent && (playerStatus === 'playing' || playerStatus === 'buffering');
  const albumLink = matchedTrack?.album?.id ? albumHref(matchedTrack.album.id) : null;

  return (
    <li
      data-current={isCurrent ? '' : undefined}
      onClick={(e) => {
        if (!matchedTrack) return;
        if ((e.target as HTMLElement).closest('a,button')) return;
        playTrack(matchedTrack);
      }}
      className={`${rowBase} ${matchedTrack ? 'cursor-pointer' : ''}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="relative size-10 shrink-0">
          <Artwork
            src={matchedTrack?.thumbnail ?? recognized.artworkUrl}
            displayWidth={40}
            radius="var(--radius-artwork-small)"
          />
          {matchedTrack && (
            <button
              type="button"
              className={`absolute inset-0 grid place-items-center rounded-artwork-sm bg-lockup-hover text-white transition-opacity ${
                isCurrent ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100'
              }`}
              aria-label={isPlaying ? `Playing ${recognized.title}` : `Play ${recognized.title}`}
              onClick={() => playTrack(matchedTrack)}
            >
              {isPlaying ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
            </button>
          )}
        </div>
        <div className="flex min-w-0 flex-col">
          <span className={`truncate type-body ${isCurrent ? 'font-medium text-key' : 'text-primary'}`}>
            {recognized.title}
          </span>
          <span className="truncate type-callout text-secondary md:hidden">{recognized.artist}</span>
        </div>
      </div>
      <span className="truncate type-body text-secondary max-md:hidden">{recognized.artist}</span>
      <span className="truncate type-body text-secondary max-md:hidden">
        {recognized.album ? (
          albumLink ? (
            <PrefetchLink to={albumLink} className="hover:underline">
              {recognized.album}
            </PrefetchLink>
          ) : (
            recognized.album
          )
        ) : (
          '—'
        )}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="mr-1 type-footnote tabular-nums text-tertiary max-sm:hidden">
          {formatWhen(recognizedAt)}
        </span>
        {matchedTrack ? (
          <>
            <FavoriteButton
              videoId={matchedTrack.videoId}
              className="grid size-7 place-items-center rounded-full text-secondary opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-quaternary hover:text-key max-md:opacity-100"
              size={15}
            />
            <TrackMenu
              track={matchedTrack}
              className="grid size-7 place-items-center rounded-full text-key opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-quaternary max-md:opacity-100"
            />
          </>
        ) : (
          <Link
            to={searchHref(recognized)}
            className="inline-flex items-center gap-1 rounded-pill bg-quaternary px-2.5 py-1 type-footnote text-primary hover:bg-tertiary/30"
          >
            <Search size={11} />
            <span>Search</span>
          </Link>
        )}
        <button
          type="button"
          className="grid size-7 place-items-center rounded-full text-tertiary opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-quaternary hover:text-primary max-md:opacity-100"
          aria-label={`Remove ${recognized.title} from history`}
          onClick={onRemove}
        >
          <X size={14} />
        </button>
      </div>
    </li>
  );
}

function HistoryCard({ entry, onRemove }: { entry: RecognitionHistoryEntry; onRemove: () => void }) {
  const { recognized, matchedTrack } = entry;
  const activeVideoId = usePlayer((s) => s.nowPlaying?.videoId);
  const playerStatus = usePlayer((s) => s.status);
  const isCurrent = Boolean(matchedTrack && activeVideoId === matchedTrack.videoId);
  const isPlaying = isCurrent && (playerStatus === 'playing' || playerStatus === 'buffering');

  return (
    <li className="group/card flex flex-col overflow-hidden rounded-[16px] bg-quinary p-2.5 transition-colors hover:bg-quaternary/60">
      <div className="relative aspect-square w-full overflow-hidden rounded-[12px] bg-page">
        <Artwork
          src={matchedTrack?.thumbnail ?? recognized.artworkUrl}
          displayWidth={300}
          radius="12px"
        />
        {matchedTrack && (
          <button
            type="button"
            className="absolute inset-0 grid place-items-center bg-black/25 text-white transition-opacity hover:bg-black/40"
            aria-label={isPlaying ? `Playing ${recognized.title}` : `Play ${recognized.title}`}
            onClick={() => playTrack(matchedTrack)}
          >
            <span className="grid size-11 place-items-center rounded-full bg-black/55 backdrop-blur-sm">
              {isPlaying ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
            </span>
          </button>
        )}
        <button
          type="button"
          className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-black/50 text-white/80 opacity-0 transition-opacity group-hover/card:opacity-100 hover:bg-black/75 hover:text-white"
          aria-label={`Remove ${recognized.title} from history`}
          onClick={onRemove}
        >
          <X size={13} />
        </button>
      </div>

      <div className="mt-2.5 min-w-0 flex-1">
        <p className={`truncate type-body-emphasized ${isCurrent ? 'text-key' : 'text-primary'}`}>
          {recognized.title}
        </p>
        <p className="truncate type-callout text-secondary">{recognized.artist}</p>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        {matchedTrack ? (
          <>
            <button
              type="button"
              onClick={() => playTrack(matchedTrack)}
              className="rounded-pill bg-quaternary px-2.5 py-1 type-footnote text-primary hover:bg-key-bg hover:text-white"
            >
              Lynx
            </button>
            <div className="flex items-center gap-0.5">
              <FavoriteButton
                videoId={matchedTrack.videoId}
                className="grid size-7 place-items-center rounded-full text-secondary hover:bg-quaternary hover:text-key"
                size={14}
              />
              <TrackMenu
                track={matchedTrack}
                className="grid size-7 place-items-center rounded-full text-secondary hover:bg-quaternary hover:text-primary"
              />
            </div>
          </>
        ) : (
          <Link
            to={searchHref(recognized)}
            className="inline-flex items-center gap-1 rounded-pill bg-quaternary px-2.5 py-1 type-footnote text-primary hover:bg-tertiary/30"
          >
            <Search size={11} />
            <span>Search</span>
          </Link>
        )}
      </div>
    </li>
  );
}
