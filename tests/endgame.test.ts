// @vitest-environment jsdom
/** P8 终局：评级、结算页、落幕路径。 */

import { describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { makeEngine as makeEngineFor } from './helpers';
import { buildEndgame, netWorthOf, rateRun } from '../src/systems/endgame/Settlement';
import { EndgamePanel } from '../src/ui/EndgamePanel';

function makeEngine(seed: string): GameEngine {
  return makeEngineFor(seed);
}

describe('结算评级', () => {
  it('每一局都能算出四项分数与一个等级', () => {
    const engine = makeEngine('endgame');
    engine.advanceDays(400);
    const rating = rateRun(engine.state, engine.state.playerId);
    expect(rating.parts.map((part) => part.key)).toEqual([
      'wealth',
      'ambition',
      'renown',
      'legacy',
    ]);
    expect(rating.parts.reduce((sum, part) => sum + part.weight, 0)).toBeCloseTo(1, 6);
    expect(['S', 'A', 'B', 'C', 'D']).toContain(rating.grade);
    expect(rating.total).toBeGreaterThanOrEqual(0);
    expect(rating.total).toBeLessThanOrEqual(1);
  });

  it('玩家去世后仍能结算，且报告带五件事之外的必备字段', () => {
    const engine = makeEngine('endgame-death');
    engine.advanceDays(90);
    const player = engine.state.characters[engine.state.playerId]!;
    player.alive = false;
    const report = buildEndgame(engine.state, engine.state.playerId);
    expect(report.playerName).toBe(player.name);
    expect(report.rating.grade.length).toBe(1);
    expect(report.inheritance.length).toBeGreaterThan(3);
    expect(report.letter.length).toBeGreaterThan(10);
    expect(report.endings.map((entry) => entry.kind)).toEqual(['dynasty', 'curtain', 'finale']);
  });

  it('净资产把存款与股份算进来', () => {
    const engine = makeEngine('endgame-worth');
    const player = engine.state.characters[engine.state.playerId]!;
    const before = netWorthOf(engine.state, player.id);
    const orgId = Object.keys(engine.state.organizations).sort()[0]!;
    const org = engine.state.organizations[orgId]!;
    player.deposits = { [engine.state.regions[player.location.regionId]!.countryId]: 500 };
    const afterDeposit = netWorthOf(engine.state, player.id);
    expect(afterDeposit).toBeGreaterThanOrEqual(before + 500);
    org.shares = [{ characterId: player.id, share: 0.5 }];
    org.cash = 4_000;
    expect(netWorthOf(engine.state, player.id)).toBeGreaterThanOrEqual(afterDeposit + 2_000);
  });

  it('结算页渲染等级、分数构成与家书，按钮能开新局', () => {
    const engine = makeEngine('endgame-panel');
    engine.advanceDays(120);
    const report = buildEndgame(engine.state, engine.state.playerId);
    const host = document.createElement('div');
    document.body.append(host);
    const panel = new EndgamePanel(host);
    const restart = vi.fn();
    const dismiss = vi.fn();
    panel.show(report, { restart, dismiss });
    expect(panel.visible).toBe(true);
    expect(host.querySelectorAll('.endgame-part').length).toBe(4);
    expect(host.querySelector('.endgame-letter')?.textContent?.length ?? 0).toBeGreaterThan(10);
    expect(host.querySelector('.endgame-grade')?.textContent).toBe(report.rating.grade);
    const buttons = [...host.querySelectorAll('.modal__actions button')];
    expect(buttons.map((node) => node.textContent)).toEqual(['开新局', '继续看这个世界']);
    (buttons[0] as HTMLButtonElement).click();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(panel.visible).toBe(false);
  });
});
