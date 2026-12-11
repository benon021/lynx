import { useParams } from 'react-router';
import { DetailHeader } from '@/components/music/DetailHeader';
import { DownloadCollectionButton } from '@/components/music/DownloadCollectionButton';
import { playList, shuffleList } from '@/components/music/play';
import { Shelves } from '@/components/music/ShelfView';
import { LoadError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { useAlbumMotion } from '@/data/apple/motionArt';
import { useAlbum, useYouTubeReady } from '@/data/music/queries';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { collectionIdFor, useOffline } from '@/offline/manager';
import { AlbumSkeleton } from '@/skeletons/PageSkeletons';
import { detailFooter } from './pageStyles';

/** An album (report §3): header, numbered tracks, footer, "more" shelves. Falls back to offline copy if saved. */
export default function AlbumPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const { missing } = useYouTubeReady();
  const album = useAlbum(id);
  const offlineCol = useOffline((s) => s.collections[collectionIdFor('album', id)]);
  const offlineTracksMap = useOffline((s) => s.tracks);
  const offlineTracks = offlineCol
    ? offlineCol.trackIds.map((vid) => offlineTracksMap[vid]?.track).filter((t): t is NonNullable<typeof t> => !!t)
    : [];

  const thumbnail = album.data?.thumbnail ?? offlineCol?.info.thumbnail;
  usePageTint(useArtworkColor(thumbnail));
  const motion = useAlbumMotion(
    album.data?.title ?? offlineCol?.info.title,
    (album.data?.artists ?? offlineCol?.info.artists)?.map((a) => a.name).join(', '),
  );

  if (!album.data && offlineCol && offlineTracks.length > 0 && (missing || album.isError || (typeof navigator !== 'undefined' && !navigator.onLine))) {
    const context = {
      source: { title: offlineCol.info.title, type: 'album' as const, id },
      fallbackArtwork: offlineCol.info.thumbnail,
      fallbackArtists: offlineCol.info.artists,
    };
    return (
      <>
        <DetailHeader
          info={offlineCol.info}
          canPlay={offlineTracks.length > 0}
          onPlay={() => playList(offlineTracks, 0, context)}
          onShuffle={() => shuffleList(offlineTracks, context)}
          extra={
            <DownloadCollectionButton
              kind="album"
              sourceId={id}
              info={offlineCol.info}
              tracks={offlineTracks}
              fallbackArtwork={offlineCol.info.thumbnail}
              fallbackArtists={offlineCol.info.artists}
            />
          }
        />
        <TrackList
          tracks={offlineTracks}
          variant="album"
          fallbackArtwork={offlineCol.info.thumbnail}
          fallbackArtists={offlineCol.info.artists}
          source={context.source}
        />
      </>
    );
  }

  if (missing) return <NeedsExtension />;
  if (album.isError) return <LoadError error={album.error} onRetry={() => void album.refetch()} />;
  if (!album.data) return <AlbumSkeleton />;

  const data = album.data;
  const artists = data.artists.map((a) => a.name).join(', ');
  const tracks = data.tracks;
  // Album tracks carry no artist or artwork of their own; the queue credits the album's.
  const context = {
    source: { title: data.title, type: 'album' as const, id: data.id },
    fallbackArtwork: data.thumbnail,
    fallbackArtists: data.artists,
  };
  return (
    <>
      <DetailHeader
        info={data}
        canPlay={tracks.length > 0}
        motion={motion}
        onPlay={() => playList(tracks, 0, context)}
        onShuffle={() => shuffleList(tracks, context)}
        extra={
          <DownloadCollectionButton
            kind="album"
            sourceId={data.id}
            info={data}
            tracks={tracks}
            fallbackArtwork={data.thumbnail}
            fallbackArtists={data.artists}
          />
        }
      />
      <TrackList
        tracks={tracks}
        variant="album"
        fallbackArtwork={data.thumbnail}
        fallbackArtists={data.artists}
        source={context.source}
      />
      <footer className={detailFooter}>
        <p>{data.subtitle}</p>
        <p>{data.meta}</p>
        {artists && <p>{artists}</p>}
      </footer>
      {data.more.length > 0 && (
        // "More By" and friends sit on the alternate shelf background (report §3, section--alternate).
        <div className="bg-shelf pb-5">
          <Shelves shelves={data.more} />
        </div>
      )}
    </>
  );
}
