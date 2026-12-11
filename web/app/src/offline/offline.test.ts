import { describe, expect, it } from 'vitest';
import { artworkAtPixels, registerOfflineArtworkBlob, sizedArtwork, unregisterOfflineArtworkKey } from '@/lib/artwork';
import { artworkStorageKey } from './db';
import { collectionIdFor, useOffline } from './manager';

describe('offline downloads & artwork', () => {
  it('normalizes googleusercontent URLs so all display sizes share one stored cover blob', () => {
    const u1 = 'https://lh3.googleusercontent.com/abc123=w120-h120-l90-rj';
    const u2 = 'https://lh3.googleusercontent.com/abc123=w544-h544-l90-rj';
    expect(artworkStorageKey(u1)).toBe('https://lh3.googleusercontent.com/abc123');
    expect(artworkStorageKey(u2)).toBe(artworkStorageKey(u1));
  });

  it('serves local blob URLs from sizedArtwork and artworkAtPixels once registered', () => {
    const key = 'https://lh3.googleusercontent.com/testcover';
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    registerOfflineArtworkBlob(key, blob);
    try {
      const resolved = sizedArtwork(`${key}=w60-h60-l90-rj`, 270);
      expect(resolved.startsWith('blob:')).toBe(true);
      expect(artworkAtPixels(`${key}=w120-h120`, 60)).toBe(resolved);
    } finally {
      unregisterOfflineArtworkKey(key);
    }
  });

  it('persists fast vs high download quality preference and builds stable collection IDs', () => {
    expect(collectionIdFor('album', 'MPREb_123')).toBe('album:MPREb_123');
    expect(collectionIdFor('playlist', 'VLPL_456')).toBe('playlist:VLPL_456');
    useOffline.getState().setQuality('fast');
    expect(useOffline.getState().quality).toBe('fast');
    useOffline.getState().setQuality('high');
    expect(useOffline.getState().quality).toBe('high');
  });
});
