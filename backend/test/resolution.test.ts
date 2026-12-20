import { describe, expect, it } from 'vitest';
import { resolutionBucket, resolutionCounts } from '../src/library/resolution.js';
import { sanitizeMetadata } from '../src/library/metadata/local.js';

describe('resolución por FFprobe', () => {
  it('clasifica por altura equivalente 16:9', () => {
    expect(resolutionBucket(704, 528)).toBe('480p');
    expect(resolutionBucket(640, 480)).toBe('480p');
    expect(resolutionBucket(1280, 720)).toBe('720p');
    expect(resolutionBucket(1920, 800)).toBe('1080p'); // barras de cine
    expect(resolutionBucket(1920, 1080)).toBe('1080p');
    expect(resolutionBucket(2560, 1440)).toBe('1440p');
    expect(resolutionBucket(3840, 2160)).toBe('4K');
    expect(resolutionBucket(null, null)).toBe('unknown');
  });
  it('cuenta solo episodios disponibles; sin análisis = unknown', () => {
    expect(resolutionCounts([
      { available: true, media: { width: 1280, height: 720 } },
      { available: true, media: { width: 1920, height: 1080 } },
      { available: true, media: null },
      { available: false, media: { width: 1920, height: 1080 } },
    ])).toEqual({ '720p': 1, '1080p': 1, unknown: 1 });
  });
  it('contentType solo admite valores conocidos', () => {
    expect(sanitizeMetadata({ contentType: 'anime' }).contentType).toBe('anime');
    expect(sanitizeMetadata({ contentType: 'western-animation' }).contentType).toBe('western-animation');
    expect(sanitizeMetadata({ contentType: 'cartoon' }).contentType).toBeUndefined();
  });
});
