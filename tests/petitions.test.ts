/** P8 内容 2.0：请愿模板 × 槽位的规模与合规。 */

import { describe, expect, it } from 'vitest';
import { makeEngine, makeWorld } from './helpers';
import {
  allPetitions,
  petitionCandidates,
  petitionInstanceCount,
  petitionTemplateCount,
} from '../src/systems/agenda/petitions';
import { agendasOf } from '../src/systems/agenda/AgendaSystem';

describe('请愿模板', () => {
  it('模板 ≥60、实例 ≥200', () => {
    const world = makeWorld('petitions');
    expect(petitionTemplateCount()).toBeGreaterThanOrEqual(60);
    expect(petitionInstanceCount(world)).toBeGreaterThanOrEqual(200);
    expect(allPetitions(world).length).toBe(petitionInstanceCount(world));
  });

  it('每条请愿都合规：正文 ≤60、标题 ≤16、选项 ≤12 字、期限有限', () => {
    const world = makeWorld('petitions-shape');
    for (const item of allPetitions(world)) {
      expect([...item.body].length).toBeLessThanOrEqual(60);
      expect([...item.title].length).toBeLessThanOrEqual(16);
      expect(item.dueIn).toBeGreaterThan(0);
      expect(item.options.length).toBeGreaterThanOrEqual(2);
      for (const option of item.options) {
        expect([...option.label].length).toBeLessThanOrEqual(12);
        expect(option.hint.length).toBeGreaterThan(4);
        expect(option.days).toBeGreaterThan(0);
      }
    }
  });

  it('每月最多摆两条，且不会重复同一个「要什么 × 地区」', () => {
    const engine = makeEngine('petitions-month');
    const picked = petitionCandidates(engine.state, () => 0.5);
    expect(picked.length).toBeLessThanOrEqual(2);
    const keys = picked.map((item) => `${item.title}|${item.from.id}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('出现在真正摆上桌的议程里', () => {
    const engine = makeEngine('petitions-live');
    let seen = 0;
    for (let month = 0; month < 12 && seen === 0; month += 1) {
      for (const agenda of agendasOf(engine.state)) {
        if (
          agenda.body.includes('的几位乡老') ||
          agenda.body.includes('的行商') ||
          agenda.body.includes('的书吏') ||
          agenda.body.includes('的一群人')
        ) {
          seen += 1;
        }
      }
      engine.advanceDays(30);
    }
    expect(seen).toBeGreaterThan(0);
  });
});
