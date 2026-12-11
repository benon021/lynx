import { ArrowDownToLine, Check, Loader2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ArtistRef, HeaderInfo, Track } from '@/data/music/types';
import {
  cancelDownload,
  collectionIdFor,
  downloadCollection,
  removeDownloadedCollection,
  useOffline,
} from '@/offline/manager';
import { detailButton } from './DetailHeader';

interface DownloadCollectionButtonProps {
  kind: 'album' | 'playlist';
  sourceId: string;
  info: HeaderInfo;
  tracks: Track[];
  fallbackArtwork?: string | null | undefined;
  fallbackArtists?: ArtistRef[] | undefined;
}

export function DownloadCollectionButton({
  kind,
  sourceId,
  info,
  tracks,
  fallbackArtwork,
  fallbackArtists,
}: DownloadCollectionButtonProps) {
  const playable = tracks.filter((t) => !t.unavailable && t.videoId && !t.videoId.startsWith('spotify:'));
  const colId = collectionIdFor(kind, sourceId);
  const downloadedTracks = useOffline((s) => s.tracks);
  const jobs = useOffline((s) => s.jobs);
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (!playable.length) return null;

  let doneCount = 0;
  let activeCount = 0;
  for (const t of playable) {
    if (downloadedTracks[t.videoId]) doneCount++;
    else {
      const job = jobs[t.videoId];
      if (job && (job.status === 'queued' || job.status === 'downloading')) activeCount++;
    }
  }

  const allDone = doneCount === playable.length;
  const isDownloading = activeCount > 0;
  const noun = kind === 'album' ? 'Album' : 'Playlist';

  if (isDownloading) {
    return (
      <button
        className={`${detailButton.circle} w-auto gap-1.5 px-3 type-callout-emphasized text-key`}
        aria-label={`Downloading ${doneCount} of ${playable.length} songs. Click to cancel`}
        title={`Downloading ${doneCount} of ${playable.length} — click to stop`}
        onClick={() => {
          for (const t of playable) {
            if (jobs[t.videoId]) cancelDownload(t.videoId);
          }
        }}
      >
        <Loader2 size={16} className="animate-spin" />
        <span className="tabular-nums">
          {doneCount}/{playable.length}
        </span>
      </button>
    );
  }

  if (allDone) {
    return (
      <button
        className={
          confirmRemove
            ? `${detailButton.pill} bg-key-bg text-white`
            : `${detailButton.circle} border-key/40 text-key`
        }
        aria-label={confirmRemove ? `Confirm remove downloaded ${noun.toLowerCase()}` : `${noun} downloaded offline`}
        title={confirmRemove ? `Remove downloaded ${noun.toLowerCase()}?` : `Downloaded offline (${playable.length} songs) — click to remove`}
        onClick={() => {
          if (confirmRemove) {
            setConfirmRemove(false);
            void removeDownloadedCollection(colId, true);
          } else {
            setConfirmRemove(true);
          }
        }}
        onBlur={() => setConfirmRemove(false)}
      >
        {confirmRemove ? <Trash2 size={16} strokeWidth={2.2} /> : <Check size={18} strokeWidth={2.5} />}
        {confirmRemove && <span>Remove Offline</span>}
      </button>
    );
  }

  const partial = doneCount > 0;
  return (
    <button
      className={partial ? `${detailButton.circle} w-auto gap-1.5 px-3 type-callout-emphasized` : detailButton.circle}
      aria-label={partial ? `Resume downloading (${doneCount} of ${playable.length} saved)` : `Download ${noun} for offline playback`}
      title={partial ? `${doneCount} of ${playable.length} saved — click to finish downloading` : `Download ${noun} (audio + lyrics)`}
      onClick={() =>
        void downloadCollection({
          kind,
          sourceId,
          info,
          tracks: playable,
          fallbackArtwork,
          fallbackArtists,
        })
      }
    >
      <ArrowDownToLine size={18} strokeWidth={2.2} />
      {partial && (
        <span className="tabular-nums">
          {doneCount}/{playable.length}
        </span>
      )}
    </button>
  );
}
