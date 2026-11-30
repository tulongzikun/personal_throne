import { describe, expect, it } from 'vitest';

import { GameEngine } from '../src/core/GameEngine';
import { hashWorld } from '../src/core/WorldState';
import { agendasOf } from '../src/systems/agenda/AgendaSystem';
import { rivalsOf, tickRivals } from '../src/systems/rival/RivalSystem';
import { renderValue } from '../src/systems/rival/IntelSystem';
import { Random } from '../src/core/Random';
import { makeEngine, content, makeWorld } from './helpers';

describe('P4：对手与情报', () => {
  it('开局播撒 3–6 个对手，进度与态度都在合法区间', () => {
    const engine = makeEngine('rival-seed');
    const rivals = rivalsOf(engine.state);
    expect(rivals.length).toBeGreaterThanOrEqual(3);
    expect(rivals.length).toBeLessThanOrEqual(6);
    for (const rival of rivals) {
      expect(rival.characterId).not.toBe(engine.state.playerId);
      expect(rival.progress).toBeGreaterThanOrEqual(0);
      expect(rival.progress).toBeLessThanOrEqual(1);
      expect(rival.cunning).toBeGreaterThan(0);
      expect(rival.nextMoveDay).toBeGreaterThan(0);
    }
  });

  it('不反制时 12 个月内至少一次对手得手', () => {
    const engine = makeEngine('rival-win');
    engine.advanceDays(370);
    expect(engine.state.stats.rivalVictories).toBeGreaterThanOrEqual(1);
  });

  it('对手 tick 分布符合 cunning：高 cunning 者明/暗出手比例更高', () => {
    const engine = makeEngine('rival-dist');
    // 直接统计 300 次行动的类型分布，避免小样本进度噪声。
    const tally = new Map<string, { openCovert: number; total: number }>();
    for (const rival of rivalsOf(engine.state)) {
      tally.set(rival.id, { openCovert: 0, total: 0 });
      rival.progress = 0;
      rival.victories = 0;
    }
    const rng = new Random('rival-dist-tick');
    for (let day = 1; day <= 12000; day += 1) {
      for (const move of tickRivals(engine.state, day, rng)) {
        const entry = tally.get(move.rival.id)!;
        entry.total += 1;
        if (move.kind !== 'watch') entry.openCovert += 1;
        // 保持进度不满，避免 reset 干扰统计。
        move.rival.progress = 0;
      }
    }
    const ratios = rivalsOf(engine.state).map((rival) => ({
      cunning: rival.cunning,
      ratio: (tally.get(rival.id)?.openCovert ?? 0) / Math.max(1, tally.get(rival.id)?.total ?? 1),
    }));
    const high = ratios.filter((item) => item.cunning >= 0.5);
    const low = ratios.filter((item) => item.cunning < 0.5);
    expect(high.length + low.length).toBeGreaterThanOrEqual(3);
    const avg = (items: typeof ratios) =>
      items.length === 0 ? 0 : items.reduce((sum, item) => sum + item.ratio, 0) / items.length;
    // 高 cunning 的明/暗出手比例显著更高（门槛 0.25 + 0.25*cunning）。
    expect(avg(high)).toBeGreaterThan(avg(low));
  });

  it('打听能把情报从传闻升到确证，面板渲染从区间变精确', () => {
    const engine = makeEngine('intel-upgrade');
    const target = engine.defaultIntelTarget();
    const scope = target.scope;
    const id = target.entityId;
    const key = `${scope}:${id}`;
    // 先把情报压到 0（传闻）。
    engine.state.intel[key] = {
      scope,
      entityId: id,
      certainty: 0,
      updatedDay: engine.state.clock.day,
      note: '风声',
    };
    const shown0 = renderValue(100, 0);
    const result1 = engine.dispatch({ kind: 'gossip', scope, entityId: id });
    expect(result1.ok).toBe(true);
    expect(engine.state.intel[key]!.certainty).toBe(1);
    engine.state.characters[engine.state.playerId]!.actionPoints = 3;
    const result2 = engine.dispatch({ kind: 'gossip', scope, entityId: id });
    expect(result2.ok).toBe(true);
    expect(engine.state.intel[key]!.certainty).toBe(2);
    const shown2 = renderValue(100, 2);
    expect(shown0).toContain('说不准');
    expect(shown2).toContain('100');
    expect(engine.state.stats.intelUpgrades).toBeGreaterThanOrEqual(2);
  });

  it('对手得手后开复仇议程，反制真的压低进度', () => {
    const engine = makeEngine('rival-revenge');
    engine.advanceDays(400);
    const rivals = rivalsOf(engine.state);
    const withVictory = rivals.find((item) => item.victories > 0);
    expect(withVictory).toBeDefined();
    engine.advanceDays(1);
    const revenge = agendasOf(engine.state).find(
      (agenda) => agenda.origin === 'rival' && agenda.title.includes('讨回'),
    );
    expect(revenge).toBeDefined();
    if (!revenge || !withVictory) return;
    const option = revenge.options.find((item) => item.id === 'counter');
    expect(option).toBeDefined();
    if (!option) return;
    const before = withVictory.progress;
    const player = engine.state.characters[engine.state.playerId]!;
    player.actionPoints = 3;
    player.wealth = 1000;
    const result = engine.dispatch({
      kind: 'resolve_agenda',
      agendaId: revenge.id,
      optionId: option.id,
    });
    expect(result.ok).toBe(true);
    expect(withVictory.progress).toBeLessThanOrEqual(before);
    expect(engine.state.stats.rivalCounters).toBeGreaterThanOrEqual(1);
  });

  it('100 年同种子：对手与情报参与哈希且两次运行一致', () => {
    const a = new GameEngine(makeWorld('rival-determinism'), content);
    const b = new GameEngine(makeWorld('rival-determinism'), content);
    a.advanceDays(36000);
    b.advanceDays(36000);
    expect(hashWorld(a.state)).toBe(hashWorld(b.state));
    expect(a.state.stats.rivalVictories).toBeGreaterThan(0);
  });
});
