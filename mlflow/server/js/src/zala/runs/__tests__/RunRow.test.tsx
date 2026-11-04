/**
 * Строка списка (§3.5): цвет дельты по направлению метрики (D8, §3.8).
 */
import { describe, it, expect } from '@jest/globals';

import { rowDeltaTone } from '../RunRow';

describe('rowDeltaTone (D8 — цвет по направлению, а не по знаку)', () => {
  it('up: рост — лучше, падение — хуже', () => {
    expect(rowDeltaTone('up', 0.2)).toBe('better');
    expect(rowDeltaTone('up', -0.2)).toBe('worse');
  });

  it('down: рост — хуже, падение — лучше', () => {
    expect(rowDeltaTone('down', 0.2)).toBe('worse');
    expect(rowDeltaTone('down', -0.2)).toBe('better');
  });

  it('ноль, пустая дельта и метрика без направления — без подсветки', () => {
    expect(rowDeltaTone('up', 0)).toBe('equal');
    expect(rowDeltaTone('up', null)).toBe('equal');
    expect(rowDeltaTone('none', 0.2)).toBe('equal');
  });
});
