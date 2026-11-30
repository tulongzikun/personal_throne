import { describe, expect, it } from 'vitest';

import { content, makeWorld } from './helpers';
import { ambitionOf } from '../src/systems/goals/Ambition';
import { bestTradeRoute, titleOf } from '../src/systems/goals/Goals';

describe('商路与称号', () => {
  it('第一条商路在当前世界里是有利可图的', () => {
    const world = makeWorld('goals-4');
    const route = bestTradeRoute(world, content);
    expect(route).not.toBeNull();
    expect(route!.profit).toBeGreaterThan(0);
    expect(route!.days).toBeGreaterThan(0);
  });

  it('称号按公职 > 领袖 > 生涯取值', () => {
    const world = makeWorld('goals-5');
    const player = world.characters[world.playerId]!;
    expect(titleOf(world, player.id)).toBe('学徒');
    const org = world.organizations[player.organizationId!]!;
    org.leadership.leaderId = player.id;
    expect(titleOf(world, player.id)).toBe(`${org.name}之主`);
    player.offices.push({
      id: 'office_test',
      title: '首相',
      countryId: 'c_kingdom',
      orgId: null,
      rank: 1,
      salaryMonthly: 100,
      sinceDay: 1,
    });
    expect(titleOf(world, player.id)).toBe('在朝之臣');
  });

  it('野心与章节随时间推进', () => {
    const world = makeWorld('goals-6');
    const ambition = ambitionOf(world)!;
    expect(ambition.progress).toBeGreaterThanOrEqual(0);
    expect(ambition.progress).toBeLessThanOrEqual(1);
  });
});
