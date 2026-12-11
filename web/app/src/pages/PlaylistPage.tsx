import { useCallback } from 'react';
import { useParams } from 'react-router';
import { DetailHeader } from '@/components/music/DetailHeader';
import { DownloadCollectionButton } from '@/components/music/DownloadCollectionButton';
import { playList, shuffleList } from '@/components/music/play';
import { LoadError, LoadMoreError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { usePlaylist, useYouTubeReady } from '@/data/music/queries';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { collectionIdFor, useOffline } from '@/offline/manager';
import { PlaylistSkeleton } from '@/skeletons/PageSkeletons';
import { detailFooter } from './pageStyles';

/** A playlist (report §14): header, then the artwork track list, loading on as you scroll. */
export default function PlaylistPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const { missing } = useYouTubeReady();
  const playlist = usePlaylist(id);
  const offlineCol = useOffline((s) => s.collections[collectionIdFor('playlist', id)]);
  const offlineTracksMap = useOffline((s) => s.tracks);
  const offlineTracks = offlineCol
    ? offlineCol.trackIds.map((vid) => offlineTracksMap[vid]?.track).filter((t): t is NonNullable<typeof t> => !!t)
    : [];

  const header = playlist.data?.pages[0]?.header ?? null;
  usePageTint(useArtworkColor(header?.thumbnail ?? offlineCol?.info.thumbnail));

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = playlist;
  const onNearEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  if (!header && offlineCol && offlineTracks.length > 0 && (missing || playlist.isError || (typeof navigator !== 'undefined' && !navigator.onLine))) {
    const context = { source: { title: offlineCol.info.title, type: 'playlist' as const, id } };
    return (
      <>
        <DetailHeader
          info={offlineCol.info}
          canPlay={offlineTracks.length > 0}
          onPlay={() => playList(offlineTracks, 0, context)}
          onShuffle={() => shuffleList(offlineTracks, context)}
          extra={
            <DownloadCollectionButton
              kind="playlist"
              sourceId={id}
              info={offlineCol.info}
              tracks={offlineTracks}
              fallbackArtwork={offlineCol.info.thumbnail}
            />
          }
        />
        <TrackList tracks={offlineTracks} variant="playlist" source={context.source} />
      </>
    );
  }

  if (missing) return <NeedsExtension />;
  if (playlist.isError && !playlist.data) return <LoadError error={playlist.error} onRetry={() => void playlist.refetch()} />;
  if (!playlist.data || !header) return <PlaylistSkeleton />;

  const tracks = playlist.data.pages.flatMap((page) => page.tracks);
  const context = { source: { title: header.title, type: 'playlist' as const, id } };
  return (
    <>
      <DetailHeader
        info={header}
        canPlay={tracks.length > 0}
        onPlay={() => playList(tracks, 0, context)}
        onShuffle={() => shuffleList(tracks, context)}
        extra={
          <DownloadCollectionButton
            kind="playlist"
            sourceId={id}
            info={header}
            tracks={tracks}
            fallbackArtwork={header.thumbnail}
          />
        }
      />
      <TrackList tracks={tracks} variant="playlist" onNearEnd={onNearEnd} source={context.source} />
      {isFetchingNextPage && <div className="flex justify-center py-5 type-callout text-secondary">Loading more songs…</div>}
      {playlist.isFetchNextPageError && <LoadMoreError onRetry={() => void fetchNextPage()} />}
      <footer className={detailFooter}>
        <p>{header.meta}</p>
      </footer>
    </>
  );
}
