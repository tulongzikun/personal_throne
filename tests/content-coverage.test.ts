/** P8 回归门禁：长期零触发 ≤5%、文案重复 ≤40%、玩家相关 ≥5%。 */

import { describe, expect, it } from 'vitest';
import { measure } from '../scripts/measure';

describe('内容回归门禁', () => {
  it('10 年 demo：零触发事件 ≤5%、最高模版重复 ≤40%、玩家相关 ≥5%', () => {
    const report = measure('demo', 10);
    const silentShare = report.content.silent / report.content.defs;
    expect(report.content.defs).toBeGreaterThanOrEqual(90);
    expect(
      silentShare,
      `零触发 ${report.content.silent}/${report.content.defs}：${report.content.silentIds.join(', ')}`,
    ).toBeLessThanOrEqual(0.05);
    expect(report.narrative.repeatShare).toBeLessThanOrEqual(0.4);
    expect(report.narrative.playerRelated).toBeGreaterThanOrEqual(0.05);
    expect(report.narrative.meanBodyLength).toBeGreaterThan(10);
    // 已知缺陷（W10 修）：三条 war 域事件在战争期间也不进候选，先冻住不许扩大。
    expect(report.content.silentIds).toEqual(['ev_war_deserters', 'ev_war_hero', 'ev_war_storm']);
  }, 120_000);
});
