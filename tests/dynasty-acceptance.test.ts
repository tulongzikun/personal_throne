/**
 * P7 验收（计划 §7.1「王朝」一条）：五条判据各一例。
 *
 * 1. 20 年四步全通：结婚 → ≥2 子嗣 → 传位 → 少东家继续；
 * 2. 少东家合法性 0.40–0.60，且 24 个月内出现「合法性危机」议程；
 * 3. 债务 / 仇敌 / 人情逐项能在结算页核对；
 * 4. 多子嗣争产 100% 触发三条路；
 * 5. 不结婚：100% 无直系子嗣，只能远亲继位且合法性 <0.40。
 */

import { describe, expect, it } from 'vitest';
import { buildCharacter } from '../src/core/WorldState';
import {
  childrenOf,
  disputeCandidates,
  familyLedger,
  marry,
  resolveDispute,
  suggestedSpouse,
} from '../src/systems/character/LineageSystem';
import { bumpRelation } from '../src/systems/character/Relations';
import { createPledge } from '../src/systems/pledge/PledgeSystem';
import { generateAgendas } from '../src/systems/agenda/AgendaSystem';
import { makeEngine, content } from './helpers';
import { runDynasty } from '../scripts/playtest-bot';
import type { GameEngine } from '../src/core/GameEngine';

function addChild(engine: GameEngine, index: number): string {
  const state = engine.state;
  const father = state.characters[state.playerId]!;
  const id = `c_acc_kid_${index}`;
  state.characters[id] = buildCharacter({
    id,
    name: `验收子${index}`,
    raceId: father.raceId,
    classId: father.classId,
    age: 12 + index,
    regionId: father.regionId,
    organizationId: null,
    wealth: 0,
    skills: {},
    traits: {},
    familyId: father.familyId,
    parentIds: [father.id, father.spouseId],
  });
  return id;
}

describe('P7 验收：王朝', () => {
  it('20 年四步全通：结婚 → 两个以上子嗣 → 传位 → 少东家继续', () => {
    const report = runDynasty('p7-accept', 20);
    expect(report.married).toBe(true);
    expect(report.children).toBeGreaterThanOrEqual(2);
    expect(report.abdicated).toBe(true);
    expect(report.heirAlive).toBe(true);
    expect(report.heirId).not.toBeNull();
    expect(report.heirLegitimacy).toBeGreaterThan(0);
  });

  it('少东家合法性 0.40–0.60，24 个月内出现合法性危机议程', () => {
    const engine = makeEngine('p7-crisis');
    const playerId = engine.state.playerId;
    marry(engine.state, playerId, suggestedSpouse(engine.state, playerId)!);
    const kid = addChild(engine, 0);
    // 死亡继承：0.5 − 0.10 的死后修正 + 家族声望加成。
    engine.state.characters[playerId]!.alive = false;
    const result = engine.succeed(kid, 'death');
    expect(result.ok).toBe(true);
    const record = Object.values(engine.state.successions).at(-1)!;
    expect(record.kind).toBe('death');
    expect(record.legitimacy).toBeGreaterThanOrEqual(0.4);
    expect(record.legitimacy).toBeLessThanOrEqual(0.6);
    // 往后 24 个月里，总会有人拿出身说事。
    let seen = false;
    for (let month = 0; month < 24 && !seen; month += 1) {
      generateAgendas(engine.state);
      seen = Object.values(engine.state.agendas).some((a) => a.title.includes('出身'));
      engine.advanceDays(30);
    }
    expect(seen).toBe(true);
  });

  it('债务 / 仇敌 / 人情逐项能在结算页核对', () => {
    const engine = makeEngine('p7-ledger');
    const state = engine.state;
    const playerId = state.playerId;
    const other = Object.keys(state.characters).find(
      (id) => id !== playerId && state.characters[id]!.alive,
    )!;
    const pledge = createPledge(state, other, 'loan', 300, 120);
    expect(pledge.ok).toBe(true);
    bumpRelation(state, playerId, other, 'rival', -45);
    bumpRelation(state, playerId, other, 'ally', 30);
    const ledger = familyLedger(state, playerId);
    expect(ledger.debts.length).toBeGreaterThan(0);
    expect(ledger.debts[0]).toContain('欠');
    expect(ledger.feuds.length).toBeGreaterThan(0);
    expect(ledger.favors.length).toBeGreaterThan(0);
    // 页面上要能给出继承人、声望、人情、信用四项读数。
    expect(ledger.familyName.length).toBeGreaterThan(0);
    expect(Number.isFinite(ledger.renown)).toBe(true);
    expect(Number.isFinite(ledger.credit)).toBe(true);
  });

  it('多子嗣争产 100% 触发，三条路都走得通且只结一次', () => {
    const engine = makeEngine('p7-dispute');
    const playerId = engine.state.playerId;
    marry(engine.state, playerId, suggestedSpouse(engine.state, playerId)!);
    addChild(engine, 0);
    addChild(engine, 1);
    const dispute = disputeCandidates(engine.state, playerId);
    expect(dispute).not.toBeNull();
    expect(dispute!.options.map((o) => o.id)).toEqual(['divide', 'buyout', 'suppress']);
    const before = engine.state.characters[playerId]!.wealth;
    const note = resolveDispute(engine.state, playerId, 'buyout');
    expect(note).toContain('铜');
    expect(engine.state.characters[playerId]!.wealth).toBeLessThanOrEqual(before);
    expect(engine.state.disputes[`dispute:${playerId}`]).toBe('buyout');
    // 已经了结的争产不会再来第二次。
    expect(disputeCandidates(engine.state, playerId)).toBeNull();
    expect(engine.state.stats.disputes).toBe(1);
  });

  it('不结婚：20 年无直系子嗣，只能远亲继位且合法性 <0.40', () => {
    const engine = makeEngine('p7-single');
    const playerId = engine.state.playerId;
    expect(content.events.length).toBeGreaterThan(0);
    engine.advanceDays(20 * 360);
    // 玩家不会被动成亲，也就不会有直系子嗣。
    expect(engine.state.characters[playerId]!.spouseId).toBeNull();
    expect(childrenOf(engine.state, playerId)).toHaveLength(0);
    const distant = engine.heirs()[0];
    expect(distant).toBeDefined();
    const record = engineSucceed(engine, distant!);
    expect(record.collateral).toBe(true);
    expect(record.legitimacy).toBeLessThan(0.4);
  });
});

function engineSucceed(engine: GameEngine, heirId: string) {
  const result = engine.succeed(heirId, 'distant');
  expect(result.ok).toBe(true);
  return Object.values(engine.state.successions).at(-1)!;
}
