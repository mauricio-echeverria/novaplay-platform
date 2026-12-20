import { beforeEach, describe, expect, it } from 'vitest';
import { migrateProgress, pickPlayTarget, saveProgress, useProgressMap, type ProgressEntry } from '../src/state/progress';
import { getProgress } from '../src/state/progress';

void useProgressMap;
const entry = (episodeId: string, over: Partial<ProgressEntry> = {}): ProgressEntry => ({
  episodeId, seriesId: 's', seriesName: 'S', season: 1, number: 1, title: 't',
  position: 100, duration: 1000, updatedAt: 10, completed: false, ...over,
});

describe('pickPlayTarget', () => {
  const eps = [
    { id: 'e1', season: 1, number: 1, nextEpisodeId: 'e2' },
    { id: 'e2', season: 1, number: 2, nextEpisodeId: null },
  ];
  it('sin historial: Reproducir el primero', () => expect(pickPlayTarget(eps, {})).toEqual({ episodeId: 'e1', label: 'Reproducir' }));
  it('en curso: Continuar', () => expect(pickPlayTarget(eps, { e2: entry('e2', { season: 1, number: 2 }) })?.label).toMatch(/^Continuar/));
  it('terminado: el siguiente', () => expect(pickPlayTarget(eps, { e1: entry('e1', { completed: true }) })?.episodeId).toBe('e2'));
  it('sin episodios: null', () => expect(pickPlayTarget([], {})).toBeNull());
});

describe('migrateProgress', () => {
  beforeEach(() => localStorage.clear());
  it('mueve solo el progreso anterior a la reorganización y solo una vez', async () => {
    saveProgress(entry('old', { updatedAt: 50 }));
    saveProgress(entry('keep', { updatedAt: 500 })); // guardado después: su ID ya es el nuevo
    const migrations = [{ id: 'm1', appliedAt: 100, map: { old: 'new', keep: 'other' } }];
    const moved = await migrateProgress(migrations, async () => ({ seriesId: 's', seriesName: 'S', season: 2, number: 3, title: 'Nuevo' }));
    expect(moved).toBe(1);
    expect(getProgress('old')).toBeUndefined();
    expect(getProgress('new')).toMatchObject({ season: 2, number: 3, title: 'Nuevo', position: 100 });
    expect(getProgress('keep')).toBeDefined();
    expect(await migrateProgress(migrations, async () => null)).toBe(0);
  });
});
