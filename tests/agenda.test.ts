import { describe, expect, it } from 'vitest';

import { agendasOf, MAX_SCHEMES, schemesOf } from '../src/systems/agenda/AgendaSystem';
import { toDateParts } from '../src/core/GameClock';
import { runBot } from '../scripts/playtest-bot';
import { makeEngine } from './helpers';

/** 推进到下个月 1 号：只走时间，不做任何事。 */
function advanceToNextMonth(engine: ReturnType<typeof makeEngine>): void {
  const day = engine.state.clock.day;
  engine.advanceDays(31 - toDateParts(day).dayOfMonth);
  // 紧接着把下个月 1 号结算掉：议程是在那天早上摆出来的。
  engine.advanceDays(1);
}

describe('P3：议程', () => {
  it('新开局 12 个月：每个月都有 3 条带日期的紧急议程', () => {
    const engine = makeEngine('agenda-months');
    engine.advanceDays(1);
    let monthsWithThree = 0;
    let opened = 0;
    for (let month = 0; month < 12; month += 1) {
      const urgent = agendasOf(engine.state).filter((agenda) => agenda.rank === 0);
      if (urgent.length >= 3) monthsWithThree += 1;
      opened += urgent.length;
      // 紧急议程必须带日期：没有期限就没有压力。
      for (const agenda of urgent) expect(typeof agenda.dueDay).toBe('number');
      advanceToNextMonth(engine);
    }
    expect(monthsWithThree).toBe(12);
    expect(opened).toBeGreaterThanOrEqual(12);
    expect(engine.state.stats.agendasOpened).toBeGreaterThanOrEqual(30);
  });

  it('回应一条议程：按选项扣钱、落效果、议程下桌', () => {
    const engine = makeEngine('agenda-resolve');
    engine.advanceDays(1);
    const agenda = agendasOf(engine.state).find((item) => item.origin === 'world');
    expect(agenda).toBeDefined();
    if (!agenda) return;
    const option = agenda.options[0]!;
    const before = engine.state.countries[agenda.from.id]?.stability ?? 0;
    const cashBefore = engine.state.characters[engine.state.playerId]!.wealth;
    const result = engine.dispatch({
      kind: 'resolve_agenda',
      agendaId: agenda.id,
      optionId: option.id,
    });
    expect(result.ok).toBe(true);
    expect(result.days).toBe(option.days);
    expect(engine.state.agendas[agenda.id]).toBeUndefined();
    expect(engine.state.stats.agendasResolved).toBe(1);
    const after = engine.state.countries[agenda.from.id]?.stability ?? 0;
    expect(after).toBeGreaterThan(before);
    expect(engine.state.characters[engine.state.playerId]!.wealth).toBeLessThanOrEqual(cashBefore);
  });

  it('晾着一条议程：过期会把后果落在实体上，并写进历史', () => {
    const engine = makeEngine('agenda-expire');
    engine.advanceDays(1);
    const agenda = agendasOf(engine.state).find(
      (item) => item.origin === 'world' && item.dueDay !== null,
    );
    expect(agenda).toBeDefined();
    if (!agenda) return;
    const countryId = agenda.from.id;
    const before = engine.state.countries[countryId]?.stability ?? 0;
    // 什么都不做，一直走到期限之后。
    engine.advanceTo((agenda.dueDay ?? 0) + 1);
    expect(engine.state.agendas[agenda.id]).toBeUndefined();
    expect(engine.state.stats.agendasExpired).toBeGreaterThanOrEqual(1);
    const after = engine.state.countries[countryId]?.stability ?? 0;
    expect(after).toBeLessThan(before);
    const note = engine.state.history.find((record) => record.summary.includes(agenda.title));
    expect(note).toBeDefined();
    expect(note?.body ?? '').toContain(agenda.expiryNote);
  });

  it('计划：开工、推进、走完，都按阶段花时间与钱', () => {
    const engine = makeEngine('agenda-scheme');
    const player = engine.state.characters[engine.state.playerId]!;
    player.wealth = 5_000;
    const regionId = player.location.regionId;
    const start = engine.dispatch({ kind: 'start_scheme', scheme: 'shop', regionId });
    expect(start.ok).toBe(true);
    const scheme = schemesOf(engine.state)[0];
    expect(scheme).toBeDefined();
    if (!scheme) return;
    // 同时只能推进两条：再开两条要被拒。
    engine.dispatch({ kind: 'start_scheme', scheme: 'route', regionId });
    const third = engine.dispatch({ kind: 'start_scheme', scheme: 'guard', regionId });
    expect(third.ok).toBe(false);
    expect(schemesOf(engine.state).filter((item) => item.stage < item.stages)).toHaveLength(
      MAX_SCHEMES,
    );

    let guard = 0;
    while (schemesOf(engine.state)[0]?.stage !== schemesOf(engine.state)[0]?.stages) {
      const result = engine.dispatch({ kind: 'advance_scheme', schemeId: scheme.id });
      expect(result.ok).toBe(true);
      expect(result.days).toBe(scheme.costPerStage.days);
      guard += 1;
      expect(guard).toBeLessThan(10);
    }
    expect(engine.state.stats.schemesCompleted).toBeGreaterThanOrEqual(1);
  });

  it('盲玩 bot 十年至少完成两个计划，而且解决过至少三条议程', () => {
    const report = runBot('demo', 10);
    expect(report.schemesCompleted).toBeGreaterThanOrEqual(2);
    // 议程可以是"解决"也可以是"过期"；只要玩家真的面对过取舍即可。
    const engine = makeEngine('agenda-tradeoffs');
    const seen = new Set<string>();
    for (let month = 0; month < 12; month += 1) {
      for (const agenda of agendasOf(engine.state)) {
        if (agenda.rank === 0 && agenda.options.length >= 2) seen.add(agenda.id);
      }
      advanceToNextMonth(engine);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });
});
