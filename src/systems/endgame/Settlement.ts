/** P8 结算：把一生折算成评级、五件事、继承预览与第一封家书。 */

import type { CharacterId, WorldState } from '../../core/WorldState';
import { sortedIds } from '../../core/WorldState';
import { formatDate } from '../../core/GameClock';
import { ambitionOf } from '../goals/Ambition';
import { careerTitle } from '../character/Career';
import { DEFAULT_INHERITANCE_TERMS } from '../../core/schema/lineage';
import {
  ENDING_KINDS,
  gradeOf,
  type EndgameReport,
  type Grade,
  type RatingPart,
  type RunRating,
} from '../../core/schema/endgame';
import { childrenOf, computeLegitimacy, eligibleHeirs } from '../character/LineageSystem';

/** 净资产：现金 + 存款 + 股份折价（按组织现金 × 持股）。 */
export function netWorthOf(state: WorldState, id: CharacterId): number {
  const player = state.characters[id];
  if (!player) return 0;
  let worth = player.wealth;
  for (const key of Object.keys(player.deposits)) worth += player.deposits[key] ?? 0;
  for (const orgId of sortedIds(state.organizations)) {
    const org = state.organizations[orgId];
    if (!org) continue;
    const share = org.shares.find((entry) => entry.characterId === id)?.share ?? 0;
    if (share > 0) worth += Math.round(org.cash * share);
  }
  return Math.round(worth);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 评级：0.35×净资产 + 0.25×目标完成度 + 0.25×声望 + 0.15×遗产延续。 */
export function rateRun(state: WorldState, playerId: CharacterId): RunRating {
  const player = state.characters[playerId];
  const worth = netWorthOf(state, playerId);
  const ambition = ambitionOf(state);
  const kids = childrenOf(state, playerId).length;
  const family = player?.familyId ? state.families[player.familyId] : undefined;
  const heir = eligibleHeirs(state, playerId)[0] ?? null;
  const legacy = clamp01(kids * 0.25 + (heir ? 0.25 : 0) + (family?.prestige ?? 0) / 400);
  const parts: RatingPart[] = [
    {
      key: 'wealth',
      label: '净资产',
      weight: 0.35,
      score: clamp01(worth / 20_000),
      detail: `${worth.toLocaleString('zh-CN')} 铜（2 万铜算满分）`,
    },
    {
      key: 'ambition',
      label: '目标完成度',
      weight: 0.25,
      score: clamp01(ambition?.progress ?? 0),
      detail: ambition
        ? `「${ambition.name}」走到 ${Math.round(ambition.progress * 100)}%`
        : '没有立下方向',
    },
    {
      key: 'renown',
      label: '声望',
      weight: 0.25,
      score: clamp01((player?.renown ?? 0) / 100),
      detail: `个人声望 ${Math.round(player?.renown ?? 0)}/100`,
    },
    {
      key: 'legacy',
      label: '遗产延续',
      weight: 0.15,
      score: legacy,
      detail: `子女 ${kids} 人 · 家族声望 ${Math.round(family?.prestige ?? 0)}${heir ? ' · 有继承人' : ' · 无继承人'}`,
    },
  ];
  const total = parts.reduce((sum, part) => sum + part.weight * part.score, 0);
  return { total, grade: gradeOf(total), parts };
}

export function gradeLabel(grade: Grade): string {
  switch (grade) {
    case 'S':
      return 'S · 一方之主';
    case 'A':
      return 'A · 有声有色';
    case 'B':
      return 'B · 立住了脚';
    case 'C':
      return 'C · 勉强过活';
    default:
      return 'D · 一生潦草';
  }
}

function deedsOf(state: WorldState, playerId: CharacterId): string[] {
  const lines: string[] = [];
  for (let index = state.history.length - 1; index >= 0 && lines.length < 5; index -= 1) {
    const record = state.history[index]!;
    if (record.importance === 'minor') continue;
    if (record.kind !== 'event' && record.kind !== 'milestone' && record.kind !== 'agenda')
      continue;
    if (!record.refs.some((ref) => ref.id === playerId)) continue;
    lines.push(record.summary);
  }
  return lines;
}

function inheritancePreview(state: WorldState, playerId: CharacterId): string[] {
  const player = state.characters[playerId];
  if (!player) return [];
  const terms = DEFAULT_INHERITANCE_TERMS;
  const worth = netWorthOf(state, playerId);
  return [
    `现金：${Math.round(terms.cashPct * 100)}%（约 ${Math.floor(player.wealth * terms.cashPct)} 铜）`,
    `股份：${Math.round(terms.sharesPct * 100)}%`,
    `存款与器物：${Math.round(terms.assetsPct * 100)}%`,
    `技能：${Math.round(terms.skillPct * 100)}%（耳濡目染）`,
    `家族声望：${Math.round(terms.familyPrestigePct * 100)}%`,
    `人情：${Math.round(terms.favorPct * 100)}%`,
    `债务：全部留给后人`,
    `个人声望：不继承（自己挣）`,
    `合计约 ${worth.toLocaleString('zh-CN')} 铜的底子`,
  ];
}

function letterFor(
  place: string,
  name: string,
  heirName: string | null,
  collateral: boolean,
): string {
  if (!heirName) {
    return `${name}把最后一笔账合上，窗外${place}的灯还亮着。没有人在灵前接这串钥匙——这间屋子的故事，到这里就算完了。`;
  }
  if (collateral) {
    return `给${heirName}：你不是我亲生的，外面会有人拿这个说事。家业的契书在案头第三格，先把它攥在手里，再去堵别人的嘴。`;
  }
  return `给${heirName}：我这一辈子攒下的东西都在账上，现金六成、股份七成归你，剩下的按老规矩分。别学我犹豫，该花的钱要花在能看见人的地方。`;
}

/** 生成一整份结算报告：评级、五件事、继承人、条款预览、家书。 */
export function buildEndgame(state: WorldState, playerId: CharacterId): EndgameReport {
  const player = state.characters[playerId];
  const rating = rateRun(state, playerId);
  const heirs = eligibleHeirs(state, playerId).filter((id) => state.characters[id]?.alive === true);
  const heir = heirs[0] ? state.characters[heirs[0]] : undefined;
  const kind = 'death';
  const legitimacy = heir ? computeLegitimacy(state, heir.id, kind) : 0;
  const collateral = heir ? legitimacy < 0.4 : false;
  const placeName = state.regions[player?.location.regionId ?? '']?.name ?? '这座城';
  return {
    playerName: player?.name ?? '你',
    day: state.clock.day,
    rating,
    headline: `${formatDate(state.clock.day)}，${player?.name ?? '你'}的一生结算：${gradeLabel(rating.grade)}。手里留下 ${netWorthOf(state, playerId).toLocaleString('zh-CN')} 铜。`,
    deeds: deedsOf(state, playerId),
    heirs: heirs.slice(0, 3).map((id) => state.characters[id]?.name ?? id),
    inheritance: inheritancePreview(state, playerId),
    letter: letterFor(placeName, player?.name ?? '你', heir?.name ?? null, collateral),
    endings: ENDING_KINDS,
    heirLegitimacy: legitimacy,
    collateral,
  };
}

/** 玩家的职业称号，用于结算页一句话。 */
export function titleOf(state: WorldState, playerId: CharacterId): string {
  const player = state.characters[playerId];
  return player ? careerTitle(player.classId, player.careerRank) : '无名之辈';
}
