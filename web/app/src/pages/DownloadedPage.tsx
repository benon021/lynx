import { ArrowDownCircle, ArrowLeft, CheckCircle2, FileText, Loader2, Shuffle, Trash2, WifiOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { PlayIcon } from '@/components/icons/Transport';
import { Artwork } from '@/components/music/Artwork';
import { DetailHeader, detailButton } from '@/components/music/DetailHeader';
import { DownloadCollectionButton } from '@/components/music/DownloadCollectionButton';
import { playList, shuffleList } from '@/components/music/play';
import { EmptyState } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import type { OfflineCollection } from '@/offline/db';
import {
  cancelAllDownloads,
  cancelDownload,
  downloadTrack,
  useOffline,
  type DownloadJob,
  type DownloadQuality,
} from '@/offline/manager';

function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

function ActiveQueue({ jobs }: { jobs: DownloadJob[] }) {
  if (!jobs.length) return null;
  return (
    <section className="mx-(--body-gutter) mb-7 rounded-[12px] bg-quinary p-4" aria-label="Active downloads">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 type-title-3-emphasized">
          <Loader2 size={16} className="animate-spin text-key" />
          <span>Downloading ({jobs.length})</span>
        </div>
        <button
          className="inline-flex items-center gap-1 rounded-pill bg-quaternary px-3 py-1 type-callout-emphasized text-secondary hover:text-primary"
          onClick={cancelAllDownloads}
        >
          <X size={13} />
          <span>Cancel All</span>
        </button>
      </div>
      <ul className="flex flex-col gap-2.5">
        {jobs.slice(0, 8).map((job) => {
          const pct = Math.round(job.progress * 100);
          return (
            <li key={job.videoId} className="flex items-center gap-3">
              <div className="w-9 shrink-0">
                <Artwork src={job.track.thumbnail} displayWidth={36} radius="var(--radius-artwork-small)" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center justify-between gap-2 type-callout">
                  <span className="truncate text-primary">{job.track.title}</span>
                  <span className="shrink-0 tabular-nums text-secondary">
                    {job.status === 'error'
                      ? 'Failed'
                      : job.status === 'queued'
                        ? 'Queued'
                        : job.totalBytes > 0
                          ? `${formatBytes(job.receivedBytes)} / ${formatBytes(job.totalBytes)} (${pct}%)`
                          : `${pct}%`}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-pill bg-quaternary">
                  <div
                    className="h-full origin-left bg-key-bg transition-[width] duration-150"
                    style={{ width: `${job.status === 'error' ? 100 : pct}%`, opacity: job.status === 'error' ? 0.35 : 1 }}
                  />
                </div>
                {job.error && <span className="truncate type-footnote text-key">{job.error}</span>}
              </div>
              {job.status === 'error' && (
                <button
                  className="rounded-pill bg-key-bg px-2.5 py-1 type-callout-emphasized text-white"
                  onClick={() => {
                    cancelDownload(job.videoId);
                    downloadTrack(job.track);
                  }}
                >
                  Retry
                </button>
              )}
              <button
                className="grid size-7 shrink-0 place-items-center rounded-full text-secondary hover:bg-quaternary hover:text-primary"
                aria-label={`Cancel ${job.track.title}`}
                onClick={() => cancelDownload(job.videoId)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          );
        })}
        {jobs.length > 8 && (
          <li className="type-callout text-secondary">+ {jobs.length - 8} more queued…</li>
        )}
      </ul>
    </section>
  );
}

function QualityBar({
  quality,
  onQuality,
  songCount,
  lyricsCount,
  totalBytes,
  online,
}: {
  quality: DownloadQuality;
  onQuality: (q: DownloadQuality) => void;
  songCount: number;
  lyricsCount: number;
  totalBytes: number;
  online: boolean;
}) {
  const seg = (active: boolean) =>
    `rounded-[7px] px-3 py-1.5 type-callout-emphasized transition-colors ${
      active ? 'bg-key-bg text-white' : 'text-secondary hover:text-primary'
    }`;

  return (
    <div className="mx-(--body-gutter) mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-quinary px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-callout text-secondary">
        {!online && (
          <span className="inline-flex items-center gap-1.5 rounded-pill bg-key-bg/15 px-2.5 py-0.5 type-callout-emphasized text-key">
            <WifiOff size={13} />
            Offline Mode
          </span>
        )}
        <span>
          <strong className="text-primary">{songCount}</strong> {songCount === 1 ? 'song' : 'songs'}
        </span>
        <span>·</span>
        <span className="inline-flex items-center gap-1">
          <FileText size={13} />
          {lyricsCount} with synced lyrics
        </span>
        <span>·</span>
        <span>{formatBytes(totalBytes)} stored</span>
      </div>

      <div className="flex items-center gap-2">
        <span className="type-callout text-secondary">Download speed / size:</span>
        <div className="inline-flex rounded-[9px] bg-quaternary p-0.5" role="group" aria-label="Download quality">
          <button
            className={seg(quality === 'fast')}
            onClick={() => onQuality('fast')}
            title="Best for slow internet: ~55 kbps (~1.4 MB per song, 3× faster)"
          >
            Fast · ~1.4 MB
          </button>
          <button
            className={seg(quality === 'high')}
            onClick={() => onQuality('high')}
            title="Full quality: ~140 kbps (~3.8 MB per song)"
          >
            High · ~3.8 MB
          </button>
        </div>
      </div>
    </div>
  );
}

function CollectionCard({ collection }: { collection: OfflineCollection }) {
  const tracksMap = useOffline((s) => s.tracks);
  const savedTracks = collection.trackIds
    .map((id) => tracksMap[id]?.track)
    .filter((t): t is NonNullable<typeof t> => !!t);
  const href = `/downloaded/${encodeURIComponent(collection.id)}`;
  const artists = collection.info.artists.map((a) => a.name).join(', ');
  const complete = savedTracks.length === collection.trackIds.length && collection.trackIds.length > 0;

  return (
    <div className="flex min-w-0 flex-col">
      <div className="group/art relative rounded-artwork-md">
        <Artwork src={collection.info.thumbnail} displayWidth={220} aspect={1} radius="var(--radius-artwork-medium)" />
        <PrefetchLink to={href} className="absolute inset-0 z-1 rounded-[inherit]" aria-label={collection.info.title} />
        <div className="pointer-events-none absolute inset-0 z-2 rounded-[inherit] bg-lockup-hover opacity-0 transition-opacity duration-100 ease-in group-hover/art:opacity-100">
          {savedTracks.length > 0 && (
            <button
              className="pointer-events-auto absolute bottom-2.5 left-2.5 grid size-[30px] place-items-center rounded-full bg-key-bg text-white shadow-glass"
              aria-label={`Play ${collection.info.title}`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                playList(savedTracks, 0, {
                  source: { title: collection.info.title, type: collection.kind, id: collection.sourceId },
                  fallbackArtwork: collection.info.thumbnail,
                  fallbackArtists: collection.info.artists,
                });
              }}
            >
              <PlayIcon size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="mt-2 flex min-w-0 flex-col gap-px">
        <div className="flex min-w-0 items-center gap-1 type-callout">
          <PrefetchLink to={href} className="truncate text-primary hover:underline">
            {collection.info.title}
          </PrefetchLink>
          {complete && <CheckCircle2 size={12} className="shrink-0 text-key" />}
        </div>
        <div className="truncate type-callout text-secondary">
          {artists ? `${artists} · ` : ''}
          {savedTracks.length}/{collection.trackIds.length} songs
        </div>
      </div>
    </div>
  );
}

function OfflineCollectionDetail({ id }: { id: string }) {
  const navigate = useNavigate();
  const collection = useOffline((s) => s.collections[id]);
  const tracksMap = useOffline((s) => s.tracks);
  const jobsMap = useOffline((s) => s.jobs);

  const tracks = collection
    ? collection.trackIds
        .map((vid) => tracksMap[vid]?.track ?? jobsMap[vid]?.track)
        .filter((t): t is NonNullable<typeof t> => !!t)
    : [];
  const playable = collection
    ? collection.trackIds
        .map((vid) => tracksMap[vid]?.track)
        .filter((t): t is NonNullable<typeof t> => !!t)
    : [];

  usePageTint(useArtworkColor(collection?.info.thumbnail));

  if (!collection) {
    return (
      <EmptyState
        title="Album or playlist not found"
        detail="It may have been removed from your offline downloads."
      />
    );
  }

  const context = {
    source: { title: collection.info.title, type: collection.kind, id: collection.sourceId },
    fallbackArtwork: collection.info.thumbnail,
    fallbackArtists: collection.info.artists,
  };

  const info = {
    ...collection.info,
    meta: `${playable.length} of ${collection.trackIds.length} songs available offline`,
  };

  return (
    <>
      <div className="mx-(--body-gutter) pt-5">
        <button
          className="inline-flex items-center gap-1.5 type-body-emphasized text-key hover:underline"
          onClick={() => navigate('/downloaded')}
        >
          <ArrowLeft size={16} />
          <span>Downloaded</span>
        </button>
      </div>
      <DetailHeader
        info={info}
        canPlay={playable.length > 0}
        onPlay={() => playList(playable, 0, context)}
        onShuffle={() => shuffleList(playable, context)}
        extra={
          <DownloadCollectionButton
            kind={collection.kind}
            sourceId={collection.sourceId}
            info={collection.info}
            tracks={tracks}
            fallbackArtwork={collection.info.thumbnail}
            fallbackArtists={collection.info.artists}
          />
        }
      />
      <TrackList
        tracks={tracks}
        variant={collection.kind === 'album' ? 'album' : 'playlist'}
        fallbackArtwork={collection.info.thumbnail}
        fallbackArtists={collection.info.artists}
        source={context.source}
      />
    </>
  );
}

export default function DownloadedPage() {
  const paramId = useParams().id;
  const online = useOnlineStatus();
  const quality = useOffline((s) => s.quality);
  const setQuality = useOffline((s) => s.setQuality);
  const tracksRecord = useOffline((s) => s.tracks);
  const collectionsRecord = useOffline((s) => s.collections);
  const jobsRecord = useOffline((s) => s.jobs);

  if (paramId) {
    return <OfflineCollectionDetail id={decodeURIComponent(paramId)} />;
  }

  const metas = Object.values(tracksRecord).sort((a, b) => b.downloadedAt - a.downloadedAt);
  const tracks = metas.map((m) => m.track);
  const collections = Object.values(collectionsRecord).sort((a, b) => b.savedAt - a.savedAt);
  const jobs = Object.values(jobsRecord);

  const totalBytes = metas.reduce((sum, m) => sum + m.sizeBytes, 0);
  const lyricsCount = metas.filter((m) => m.hasLyrics).length;
  const source = { title: 'Downloaded', type: 'playlist' as const, id: 'offline:all' };

  return (
    <>
      <PageHeader title="Downloaded" />
      <QualityBar
        quality={quality}
        onQuality={setQuality}
        songCount={metas.length}
        lyricsCount={lyricsCount}
        totalBytes={totalBytes}
        online={online}
      />
      <ActiveQueue jobs={jobs} />

      {metas.length === 0 && collections.length === 0 && jobs.length === 0 ? (
        <EmptyState
          title="No offline music yet"
          detail="Open any album or playlist and tap the download button, or open a song’s ⋯ menu and choose Download Offline. Audio, cover art, and synced lyrics are saved inside Lynx so everything plays without internet."
        />
      ) : (
        <>
          {collections.length > 0 && (
            <section className="mb-9" aria-label="Downloaded Albums and Playlists">
              <h2 className="mx-(--body-gutter) mb-3.5 type-title-2-emphasized">Albums & Playlists</h2>
              <div className="mx-(--body-gutter) grid grid-cols-5 gap-5 max-lg:grid-cols-4 max-md:grid-cols-3 max-sm:grid-cols-2">
                {collections.map((col) => (
                  <CollectionCard key={col.id} collection={col} />
                ))}
              </div>
            </section>
          )}

          {tracks.length > 0 && (
            <section aria-label="Downloaded Songs">
              <div className="mx-(--body-gutter) mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 type-title-2-emphasized">
                  <ArrowDownCircle size={19} className="text-key" />
                  <span>Songs</span>
                </h2>
                <div className="flex items-center gap-2.5">
                  <button
                    className={detailButton.circle}
                    aria-label="Shuffle downloaded songs"
                    title="Shuffle all downloaded songs"
                    onClick={() => shuffleList(tracks, { source })}
                  >
                    <Shuffle size={17} strokeWidth={2.2} />
                  </button>
                  <button
                    className={`${detailButton.pill} bg-key-bg text-white`}
                    onClick={() => playList(tracks, 0, { source })}
                  >
                    <PlayIcon size={18} />
                    <span>Play All</span>
                  </button>
                </div>
              </div>
              <TrackList tracks={tracks} variant="playlist" source={source} />
            </section>
          )}
        </>
      )}
    </>
  );
}
