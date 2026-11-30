/**
 * P5：承诺、信用与失败线。
 *
 * 验收口径（unified-plan §W5）：
 * - 10 年里至少一次还不上钱的压力，且有还/展/违约至少两条化解路径；
 * - 健康 < 25 时面板与月报给出「还有约 N 个月」；
 * - 任何致死之前都先写一条身体预警历史；
 * - 三 seed 破产率仍在 20–30%。
 */

import { describe, expect, it } from 'vitest';

import { GameEngine } from '../src/core/GameEngine';
import { createWorld } from '../src/core/WorldState';
import { buildMonthlyReport } from '../src/core/MonthlyReport';
import type { WorldState } from '../src/core/schema/state';
import {
  canBorrow,
  changeCredit,
  createPledge,
  criticalHealthCandidates,
  healthOutlook,
  pledgesOf,
  pledgeCandidates,
  resolvePledge,
  settleDebtPressure,
} from '../src/systems/pledge/PledgeSystem';
import { content } from './helpers';

function makeEngine(seed = 'pledge'): GameEngine {
  return new GameEngine(createWorld(content, { seed, createdAt: 0 }), content, {
    stopAtChoices: true,
  });
}

function creditorOf(state: WorldState): string {
  const player = state.characters[state.playerId]!;
  return (
    Object.values(state.characters).find((c) => c.id !== player.id && c.alive)?.id ?? player.id
  );
}

describe('P5：承诺、信用与失败线', () => {
  it('借贷把钱转进玩家钱袋，履约/展期/违约各走各的账', () => {
    const state = createWorld(content, { seed: 'pledge-ledger', createdAt: 0 });
    const player = state.characters[state.playerId]!;
    const to = creditorOf(state);
    const creditor = state.characters[to]!;
    player.wealth = 100;
    creditor.wealth = 1000;

    const created = createPledge(state, to, 'loan', 100, 90);
    expect(created.ok).toBe(true);
    const pledge = created.pledge!;
    expect(player.wealth).toBe(200);
    expect(creditor.wealth).toBe(900);
    expect(pledgesOf(state)).toHaveLength(1);

    // 履约：还 110（本 100 + 一成利），信用 +3。
    const creditBefore = state.credit;
    const fulfil = resolvePledge(state, pledge.id, 'fulfil');
    expect(fulfil.ok).toBe(true);
    expect(player.wealth).toBe(90);
    expect(creditor.wealth).toBe(1010);
    expect(state.credit).toBe(creditBefore + 3);
    expect(pledgesOf(state)).toHaveLength(0);
  });

  it('展期只付利息并扣信用，违约查封三分之一现金', () => {
    const state = createWorld(content, { seed: 'pledge-extend', createdAt: 0 });
    const player = state.characters[state.playerId]!;
    const to = creditorOf(state);
    player.wealth = 300;
    const created = createPledge(state, to, 'promise', 100, 60);
    const pledge = created.pledge!;
    const creditBefore = state.credit;

    const extended = resolvePledge(state, pledge.id, 'extend');
    expect(extended.ok).toBe(true);
    expect(player.wealth).toBe(285); // 300 - max(10, 100*0.15)
    expect(state.credit).toBe(creditBefore - 5);
    expect(state.pledges[pledge.id]!.amount).toBe(115);
    expect(state.pledges[pledge.id]!.dueDay).toBe(pledge.dueDay + 30); // 60 天期限 + 90 - 60

    // 再展期应被拒绝。
    expect(resolvePledge(state, pledge.id, 'extend').ok).toBe(false);
    const beforeDefault = player.wealth;
    const defaulted = resolvePledge(state, pledge.id, 'default');
    expect(defaulted.ok).toBe(true);
    expect(player.wealth).toBe(beforeDefault - Math.round(beforeDefault / 3));
    expect(state.credit).toBe(Math.max(0, creditBefore - 5 - 15));
  });

  it('信用太低钱庄不放贷；到期前 7 天给出还/展/违约三条路径', () => {
    const state = createWorld(content, { seed: 'pledge-gate', createdAt: 0 });
    const to = creditorOf(state);
    expect(canBorrow(state)).toBe(true);
    changeCredit(state, -50);
    expect(canBorrow(state)).toBe(false);
    expect(createPledge(state, to, 'loan', 100, 90).ok).toBe(false);

    changeCredit(state, 50);
    const created = createPledge(state, to, 'promise', 100, 30);
    const pledge = created.pledge!;
    state.clock.day = pledge.dueDay - 7;
    const candidates = pledgeCandidates(state);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const options = candidates[0]!.agenda.options.map((option) => option.id);
    expect(options).toContain('fulfil');
    expect(options).toContain('extend');
    expect(options).toContain('default');
  });

  it('健康 < 25 给出「还有约 N 个月」，健康归零走重病议程（45 岁前不进判定）', () => {
    const state = createWorld(content, { seed: 'pledge-health', createdAt: 0 });
    const player = state.characters[state.playerId]!;
    player.health = 20;
    expect(healthOutlook(state)).toContain('大约还有');
    expect(buildMonthlyReport(state, state.clock.day).looming.join(' ')).toContain('大约还有');

    player.age = 40;
    player.health = 0;
    expect(criticalHealthCandidates(state)).toHaveLength(0);
    player.age = 50;
    expect(criticalHealthCandidates(state)).toHaveLength(1);
    const options = criticalHealthCandidates(state)[0]!.agenda.options.map((o) => o.id);
    expect(options).toEqual(expect.arrayContaining(['doctor', 'recuperate']));
  });

  it('欠债满 90 天触发债主上门并把最紧债务提前', () => {
    const state = createWorld(content, { seed: 'pledge-pressure', createdAt: 0 });
    const player = state.characters[state.playerId]!;
    const to = creditorOf(state);
    player.wealth = -100;
    const created = createPledge(state, to, 'promise', 100, 200);
    const pledge = created.pledge!;
    expect(settleDebtPressure(state, 10)).toBe(false);
    expect(settleDebtPressure(state, 10 + 89)).toBe(false);
    const creditBefore = state.credit;
    expect(settleDebtPressure(state, 10 + 90)).toBe(true);
    expect(state.credit).toBe(creditBefore - 10);
    expect(state.pledges[pledge.id]!.dueDay).toBe(10 + 90 + 7);
  });

  it('致死前必有身体预警历史；同种子双引擎 10 年哈希一致', () => {
    const engine = makeEngine('pledge-warn');
    engine.advanceDays(360 * 10);
    const deathRecords = engine.state.history.filter((r) => r.kind === 'death');
    const warnRecords = engine.state.history.filter(
      (r) => r.kind === 'milestone' && r.summary.includes('身体一年不如一年'),
    );
    // 自然死亡（45 岁及以上）必须有年初预警；战争/事件的横死不在此列。
    const natural = deathRecords.filter((death) => {
      const match = death.body?.match(/享年 (\d+) 岁/);
      return match != null && Number(match[1]) >= 45;
    });
    expect(natural.length).toBeGreaterThan(0);
    for (const death of natural) {
      const id = death.refs[0]?.id;
      expect(warnRecords.some((w) => w.refs[0]?.id === id && w.day < death.day)).toBe(true);
    }

    const a = makeEngine('pledge-repeat');
    const b = makeEngine('pledge-repeat');
    a.advanceDays(360 * 3);
    b.advanceDays(360 * 3);
    expect(a.hash()).toBe(b.hash());
  });
});
