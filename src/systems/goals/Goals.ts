/**
 * 商路与称号：P3 起左栏由「本月处境」负责，这里只保留纯查询。
 *
 * 纯函数：只读状态，不派发命令。
 */

import type { WorldContent, WorldState } from '../../core/WorldState';
import { careerTitle } from '../character/Career';
import { tradeReach } from '../character/Activity';

export interface TradeRoute {
  readonly goodId: string;
  /** 目的地地区 id。 */
  readonly target: string;
  readonly units: number;
  readonly days: number;
  readonly profit: number;
}

export function bestTradeRoute(
  state: WorldState,
  content: WorldContent,
  units = 5,
): TradeRoute | null {
  const player = state.characters[state.playerId];
  if (!player) return null;
  let best: TradeRoute | null = null;
  for (const neighbor of tradeReach(state, player.regionId)) {
    for (const good of content.goods) {
      const here = state.markets[`${player.regionId}:${good.id}`];
      const there = state.markets[`${neighbor.id}:${good.id}`];
      if (!here || !there) continue;
      const affordable = Math.floor(player.wealth / Math.max(1, here.price * 1.05));
      const loads = Math.min(units, Math.floor(here.stock), affordable);
      if (loads < 1) continue;
      const freight = Math.max(1, Math.round(neighbor.days * loads * 0.05));
      const profit = Math.round(there.price * 0.95 * loads - here.price * 1.05 * loads - freight);
      if (profit > 0 && (!best || profit > best.profit)) {
        best = { goodId: good.id, units: loads, target: neighbor.id, days: neighbor.days, profit };
      }
    }
  }
  return best;
}

/** 当前称号：公职 > 组织领袖 > 生涯等级。 */
export function titleOf(state: WorldState, characterId: string): string {
  const character = state.characters[characterId];
  if (!character) return '无名之辈';
  if (character.offices.length > 0) return '在朝之臣';
  const org = character.organizationId ? state.organizations[character.organizationId] : undefined;
  if (org && org.leadership.leaderId === characterId) return `${org.name}之主`;
  return careerTitle(character.classId, character.careerRank);
}
