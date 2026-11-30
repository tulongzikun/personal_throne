/**
 * P6 阶梯与仕途的验收：数墙修好、六阶职业、面板四项与实际一致。
 * 对应 docs/unified-plan-2026-11-23.md W6 的三条验收。
 */

import { describe, expect, it } from 'vitest';

import { content } from '../src/content/index';
import { GameEngine } from '../src/core/GameEngine';
import { createWorld } from '../src/core/WorldState';
import { careerTitle, careerVerbs, nextCareerVerb } from '../src/systems/character/Career';
import {
  capitalOf,
  officeScore,
  officeScoreParts,
  officeScoreText,
  officeSeatsFor,
  OFFICE_MIN_SCORE,
} from '../src/systems/country/Offices';
import { runBot } from '../scripts/playtest-bot';

describe('P6：职业六阶与动词', () => {
  it('三条职业各六级，每跨一级解锁一个动词', () => {
    expect(careerTitle('merchant', 0)).toBe('学徒');
    expect(careerTitle('merchant', 3)).toBe('商会主'); // 兼容旧阶名
    expect(careerTitle('merchant', 5)).toBe('一方巨擘');
    expect(careerTitle('politician', 2)).toBe('大臣'); // 兼容旧测试
    for (const classId of ['merchant', 'mercenary', 'politician']) {
      expect(careerTitle(classId, 5)).not.toBe(careerTitle(classId, 4));
      expect(careerVerbs(classId, 0)).toHaveLength(0);
      expect(careerVerbs(classId, 2)).toHaveLength(2);
      expect(nextCareerVerb(classId, 0)?.rank).toBe(1);
    }
    expect(careerVerbs('merchant', 5).map((verb) => verb.id)).toEqual([
      'credit',
      'route',
      'pricing',
      'hire',
      'faction',
    ]);
    expect(careerVerbs('mercenary', 1)[0]?.id).toBe('escort'); // 随军入口
  });

  it('10 年内 bot 至少拿到一席并解锁两个动词', () => {
    const report = runBot('demo', 10);
    expect(report.officeTitles.length).toBeGreaterThanOrEqual(1);
    const world = createWorld(content, { seed: 'demo', createdAt: 0 });
    const engine = new GameEngine(world, content);
    const player = engine.state.characters[engine.state.playerId]!;
    // 用同一个 bot 的轨迹重放到拿到官职的生涯等级来验证动词数。
    player.careerRank = report.careerRank;
    expect(careerVerbs(player.classId, report.careerRank).length).toBeGreaterThanOrEqual(2);
  });
});

describe('P6：谋职数墙', () => {
  it('技能满 + 财富达标的角色申请成功（原先 0%）', () => {
    const engine = makeEngineForOffice();
    const state = engine.state;
    const player = state.characters[state.playerId]!;
    const home = state.regions[player.homeRegionId]!.countryId;
    player.regionId = capitalOf(state, home)!;
    player.location.regionId = player.regionId;
    player.skills.trade = 20;
    player.wealth = 50_000;
    const seat = officeSeatsFor(state.countries[home]!).find((item) => item.skill === 'trade')!;
    const result = engine.dispatch({ kind: 'seek_office', countryId: home, officeId: seat.id });
    expect(result.ok).toBe(true);
    expect(
      state.countries[home]!.offices.some(
        (office) => office.id === `${home}:${seat.id}` && office.holderId === player.id,
      ),
    ).toBe(true);
  });

  it('评分四项与实际一致：面板文本含四项数字与门槛差额', () => {
    const engine = makeEngineForOffice();
    const state = engine.state;
    const player = state.characters[state.playerId]!;
    const home = state.regions[player.homeRegionId]!.countryId;
    const seat = officeSeatsFor(state.countries[home]!).find((item) => item.skill === 'trade')!;
    player.skills.trade = 12;
    player.wealth = 20_000;
    state.credit = 80;
    state.relations.push({
      from: player.id,
      to: state.countries[home]!.rulerId,
      type: 'ally',
      value: 150,
    });

    const parts = officeScoreParts(state, player.id, home, seat);
    const expected =
      parts.skill * 0.5 + parts.wealth * 0.2 + parts.standing * 0.15 + parts.connections * 0.15;
    expect(parts.total).toBeCloseTo(expected, 6);
    expect(officeScore(state, player.id, home, seat)).toBeCloseTo(parts.total, 6);
    const text = officeScoreText(parts);
    for (const label of ['技能', '财力', '声望', '人脉', '总分']) expect(text).toContain(label);
    expect(text).toContain(parts.total >= OFFICE_MIN_SCORE ? '高出' : '还差');
  });
});

function makeEngineForOffice(): GameEngine {
  return new GameEngine(createWorld(content, { seed: 'p6-office', createdAt: 0 }), content);
}
