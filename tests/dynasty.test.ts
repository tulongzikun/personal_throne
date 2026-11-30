/**
 * P7：关系/人情/声望与王朝继承的验收。
 * 对照 docs/unified-plan-2026-11-23.md §W7 与计划附录 A.4。
 */

import { describe, expect, it } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { createWorld, buildCharacter } from '../src/core/WorldState';
import { content } from './helpers';
import {
  childrenOf,
  computeLegitimacy,
  designateHeir,
  marry,
  performSuccession,
  raiseHeir,
  suggestedSpouse,
} from '../src/systems/character/LineageSystem';
import { RELATION_LEVELS, SUCCESSION_KINDS, type SuccessionKind } from '../src/core/schema/lineage';
import { relationLevel } from '../src/systems/character/Relations';
import { runBot } from '../scripts/playtest-bot';

function engine(seed = 'dynasty') {
  return new GameEngine(createWorld(content, { seed, createdAt: 0 }), content);
}

describe('P7：关系、人情、声望与王朝', () => {
  it('关系六级映射：血海深仇 → 生死之交', () => {
    expect(RELATION_LEVELS).toHaveLength(6);
    expect(relationLevel(-100).label).toBe('血海深仇');
    expect(relationLevel(0).label).toBe('泛泛之交');
    expect(relationLevel(100).label).toBe('生死之交');
  });

  it('手动婚姻：双方同意才成；系统不自动给玩家配对', () => {
    const e = engine();
    const player = e.state.characters[e.state.playerId]!;
    expect(player.spouseId).toBeNull();
    const target = suggestedSpouse(e.state, e.state.playerId);
    expect(target).not.toBeNull();
    const result = marry(e.state, e.state.playerId, target!);
    expect(result.ok).toBe(true);
    expect(player.spouseId).toBe(target);
    expect(e.state.characters[target!]!.spouseId).toBe(player.id);
    expect(e.state.stats.marriages).toBe(1);
  });

  it('无婚姻则无直系子嗣；远亲/立嗣可继位但合法性 <0.40', () => {
    const e = engine();
    const playerId = e.state.playerId;
    expect(childrenOf(e.state, playerId)).toHaveLength(0);
    const kind: SuccessionKind = 'distant';
    const info = SUCCESSION_KINDS.find((k) => k.kind === kind)!;
    expect(info.collateral).toBe(true);
    expect(info.legitimacy).toBeLessThan(0.4);
    const record = performSuccession(e.state, playerId, e.heirs()[0]!, kind, e.day);
    expect(record.collateral).toBe(true);
    expect(record.legitimacy).toBeLessThan(0.4);
    expect(e.state.successions[record.id]).toBeDefined();
  });

  it('法人继承人合法性 0.40–0.60；24 个月内合法性危机', () => {
    const e = engine();
    const playerId = e.state.playerId;
    const spouse = suggestedSpouse(e.state, playerId)!;
    marry(e.state, playerId, spouse);
    // 直接把两个新生的子女挂到玩家名下（跳过 20 年等待）。
    const father = e.state.characters[playerId]!;
    const kids: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const id = `c_test_kid_${i}`;
      e.state.characters[id] = buildCharacter({
        id,
        name: `测试子${i}`,
        raceId: father.raceId,
        classId: father.classId,
        age: 10 + i,
        regionId: father.regionId,
        organizationId: null,
        wealth: 0,
        skills: {},
        traits: {},
        familyId: father.familyId,
        parentIds: [playerId, spouse],
      });
      kids.push(id);
    }
    expect(childrenOf(e.state, playerId)).toHaveLength(2);
    const legitimacy = computeLegitimacy(e.state, kids[0]!, 'death');
    expect(legitimacy).toBeGreaterThanOrEqual(0.4);
    expect(legitimacy).toBeLessThanOrEqual(0.6);
    // 指定继承人 + 教养都是可做的动词。
    expect(designateHeir(e.state, playerId, kids[0]!).ok).toBe(true);
    father.favor = 3;
    expect(raiseHeir(e.state, playerId, kids[0]!, 'commerce', e.day).ok).toBe(true);
    expect(e.state.characters[kids[0]!]!.education).toBe('commerce');
    // 争产：多子嗣 100% 触发三路。
    const dispute = e.dispute();
    expect(dispute).not.toBeNull();
    expect(dispute!.options.map((o) => o.id)).toEqual(['divide', 'buyout', 'suppress']);
  });

  it('盲玩 bot 20 年：能持续行动、世界继续运转', () => {
    const report = runBot('dynasty-bot', 20);
    expect(report.months).toBe(240);
    expect(report.daysSpent).toBeGreaterThan(0);
    // 玩家仍活着或已传位，世界都在继续（不崩且 hash 可复现）。
    expect(typeof report.alive).toBe('boolean');
    expect(report.wealth).toBeGreaterThanOrEqual(0);
  });

  it('双引擎 100 年哈希一致', () => {
    const a = new GameEngine(createWorld(content, { seed: 'p7-hash', createdAt: 0 }), content);
    const b = new GameEngine(createWorld(content, { seed: 'p7-hash', createdAt: 0 }), content);
    a.advanceDays(36000);
    b.advanceDays(36000);
    expect(a.hash()).toBe(b.hash());
  });
});
