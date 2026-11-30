/**
 * P4：对手。
 *
 * 「有人想要你手里的东西」——对手按各自的流（`rival:${id}`）每月 tick，
 * 明着来（产出可见议程）、暗着来（降低相关情报确信度、放出传闻）、观望。
 * 不反制时 12 个月内至少得手一次；得手写历史并解锁复仇议程。
 *
 * 随机一律走引擎传入的 `Random`，历史由调用方写，保证单一写入口与确定性。
 */

import type { Character, WorldState } from '../../core/WorldState';
import { sortedIds } from '../../core/WorldState';
import { DAYS_PER_MONTH } from '../../core/GameClock';
import type { Random } from '../../core/Random';
import type { AgendaFrom } from '../../core/schema/agenda';
import type { Rival, RivalGoal, RivalMemory } from '../../core/schema/rival';
import {
  RIVAL_INTERVAL_MAX,
  RIVAL_INTERVAL_MIN,
  RIVAL_MAX,
  RIVAL_MIN,
} from '../../core/schema/rival';

export interface RivalMove {
  readonly rival: Rival;
  readonly kind: 'open' | 'covert' | 'watch';
  readonly progressBefore: number;
  readonly progressAfter: number;
  readonly summary: string;
  /** 得手时为真，供引擎写历史与解锁复仇议程。 */
  readonly victory: boolean;
}

const GOALS: readonly RivalGoal[] = [
  'office',
  'shares',
  'route',
  'contract',
  'revenge',
  'marriage',
];

function goalTarget(state: WorldState, goal: RivalGoal): string | null {
  switch (goal) {
    case 'office': {
      for (const country of Object.values(state.countries)) {
        const office = country.offices.find((item) => item.influence >= 0.4);
        if (office) return office.id;
      }
      return null;
    }
    case 'shares': {
      const org = Object.values(state.organizations).find((item) => item.shares.length > 0);
      return org?.id ?? null;
    }
    case 'route':
    case 'contract':
    case 'marriage':
    case 'revenge': {
      // 这些目标都指向「你手里/你身边」的东西，简化为指向玩家。
      return state.playerId;
    }
  }
}

export function goalLabelOf(goal: RivalGoal): string {
  switch (goal) {
    case 'office':
      return '一个有权势的席位';
    case 'shares':
      return '一字号里的股份';
    case 'route':
      return '一条赚钱的商路';
    case 'contract':
      return '一份合约';
    case 'revenge':
      return '对你的旧怨';
    case 'marriage':
      return '一桩好亲事';
  }
}

/** 开局播撒 3–6 个对手；幂等。只挑在世、有野心的 NPC，不碰玩家。 */
export function seedRivals(state: WorldState, rng: Random): number {
  if (Object.keys(state.rivals).length >= RIVAL_MIN) return 0;
  const pool = sortedIds(state.characters)
    .map((id) => state.characters[id])
    .filter(
      (character): character is Character =>
        !!character && character.alive && character.id !== state.playerId,
    )
    .filter((character) => (character.attributes.willpower ?? 10) >= 8)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  let created = 0;
  for (let index = 0; pool.length > 0 && created < RIVAL_MAX; index += 1) {
    const character = pool[index % pool.length]!;
    if (Object.values(state.rivals).some((rival) => rival.characterId === character.id)) continue;
    state.rivalSeq += 1;
    const goal = GOALS[(index + state.rivalSeq) % GOALS.length]!;
    const interval =
      RIVAL_INTERVAL_MIN +
      Math.floor(
        rng.nextFloat({ stream: 'rival:init', entityId: character.id, periodKey: 'interval' }) *
          (RIVAL_INTERVAL_MAX - RIVAL_INTERVAL_MIN + 1),
      );
    const cunning =
      Math.round(
        rng.nextFloat({ stream: 'rival:init', entityId: character.id, periodKey: 'cunning' }) * 100,
      ) / 100;
    const rival: Rival = {
      id: `rival_${state.rivalSeq}`,
      characterId: character.id,
      goal,
      targetId: goalTarget(state, goal),
      progress: 0,
      stance: -10 - Math.floor(cunning * 30),
      memory: [],
      cunning,
      startedDay: state.clock.day,
      nextMoveDay: state.clock.day + interval,
      victories: 0,
    };
    state.rivals[rival.id] = rival;
    created += 1;
  }
  return created;
}

/** 一次性把对手写入关系镜像（只写 rival 类型，不重复建边）。 */
function syncRelation(state: WorldState, rival: Rival): void {
  const from = rival.characterId;
  const to = state.playerId;
  if (from === to) return;
  const existing = state.relations.find(
    (relation) => relation.type === 'rival' && relation.from === from && relation.to === to,
  );
  if (existing) {
    existing.value = rival.stance;
    return;
  }
  state.relations.push({ from, to, type: 'rival', value: rival.stance });
}

/** 全部对手，按 id 稳定排序。 */
export function rivalsOf(state: WorldState): Rival[] {
  return sortedIds(state.rivals).map((id) => state.rivals[id]!);
}

/** 给对手增添一条记忆。 */
export function remember(
  state: WorldState,
  rivalId: string,
  kind: RivalMemory['kind'],
  note: string,
): void {
  const rival = state.rivals[rivalId];
  if (!rival) return;
  (rival as { memory: readonly RivalMemory[] }).memory = [
    ...rival.memory,
    { day: state.clock.day, kind, note },
  ];
  if (kind === 'help') rival.stance = Math.min(100, rival.stance + 12);
  if (kind === 'harm' || kind === 'betray') rival.stance = Math.max(-100, rival.stance - 18);
  syncRelation(state, rival);
}

/**
 * 每日 tick：只处理到了 nextMoveDay 的对手。
 * 返回本次所有行动；引擎负责写历史、开议程、记统计。
 */
export function tickRivals(state: WorldState, day: number, rng: Random): RivalMove[] {
  const moves: RivalMove[] = [];
  for (const rival of rivalsOf(state)) {
    if (day < rival.nextMoveDay) continue;
    const actor = state.characters[rival.characterId];
    if (!actor?.alive) {
      // 对手死了，这条线自然结束。
      delete state.rivals[rival.id];
      continue;
    }
    // 盟友停手：态度 >40 时推进得慢。
    const interval =
      RIVAL_INTERVAL_MIN +
      Math.floor(
        rng.nextFloat({
          stream: `rival:${rival.id}`,
          entityId: rival.characterId,
          periodKey: `i${day}`,
        }) *
          (RIVAL_INTERVAL_MAX - RIVAL_INTERVAL_MIN + 1),
      );
    rival.nextMoveDay = day + interval;

    const roll = rng.nextFloat({
      stream: `rival:${rival.id}`,
      entityId: rival.characterId,
      periodKey: `m${day}`,
    });
    // stance 越高越倾向观望，cunning 决定明/暗的比例。
    const threshold = 0.25 + rival.cunning * 0.25 + (rival.stance > 40 ? 0.15 : 0);
    const kind: RivalMove['kind'] =
      roll < threshold ? 'open' : roll < threshold + rival.cunning * 0.4 ? 'covert' : 'watch';

    const progressBefore = rival.progress;
    // 不反制时约 6 次动作（360 天 ÷ 平均 60 天）之内必然得手一次；
    // 得手后进度归零，对手会卷土重来（stance 越坏越快）。
    const gain =
      0.22 +
      rng.nextFloat({
        stream: `rival:${rival.id}`,
        entityId: rival.characterId,
        periodKey: `g${day}`,
      }) *
        0.14;
    rival.progress = Math.min(1, rival.progress + (kind === 'watch' ? 0.08 : gain));
    state.stats.rivalMoves += 1;

    const target = goalLabelOf(rival.goal);
    const summary =
      kind === 'open'
        ? `${actor.name}明着插手${target}，你的处境更紧了（进度 ${Math.round(rival.progress * 100)}%）`
        : kind === 'covert'
          ? `有风声说${actor.name}在暗中活动，细节还不清楚（进度 ${Math.round(rival.progress * 100)}%）`
          : `${actor.name}按兵不动，仍在盯着${target}`;
    const victory = rival.progress >= 1;
    if (victory) {
      rival.victories += 1;
      state.stats.rivalVictories += 1;
      (rival as { progress: number }).progress = 0;
      (rival as { startedDay: number }).startedDay = day;
      remember(state, rival.id, 'harm', `${actor.name}得手，抢走了${target}`);
    }
    moves.push({
      rival,
      kind,
      progressBefore,
      progressAfter: rival.progress,
      summary,
      victory,
    });
  }
  return moves;
}

/** 对手得手：把「复仇」议程的来源描述出来（议程实体在 AgendaSystem 侧合成）。 */
export function rivalAgendaFrom(state: WorldState, rival: Rival): AgendaFrom {
  const actor = state.characters[rival.characterId];
  const scope = rival.goal === 'shares' ? 'organization' : 'character';
  const id =
    rival.targetId && state.characters[rival.targetId]
      ? rival.targetId
      : (actor?.id ?? state.playerId);
  return {
    scope,
    id,
    name:
      scope === 'character'
        ? (state.characters[id]?.name ?? actor?.name ?? id)
        : (state.organizations[id]?.name ?? id),
  };
}

/** 反制：付钱压低进度（不靠掷骰，玩家可以预期代价）。 */
export function counterRival(
  state: WorldState,
  rivalId: string,
): { ok: boolean; error?: string; summary?: string } {
  const rival = state.rivals[rivalId];
  if (!rival) return { ok: false, error: '没有这个对手' };
  const player = state.characters[state.playerId];
  if (!player) return { ok: false, error: '你已经不在人世' };
  const cost = Math.max(15, Math.round(player.wealth * 0.15));
  if (player.wealth < cost) return { ok: false, error: `反制需要 ${cost} 铜` };
  player.wealth -= cost;
  rival.progress = Math.max(0, rival.progress - 0.15);
  rival.stance = Math.max(-100, rival.stance - 5);
  state.stats.rivalCounters += 1;
  const actor = state.characters[rival.characterId];
  return {
    ok: true,
    summary: `你花了 ${cost} 铜抬价/拆台，${actor?.name ?? '对手'}的图谋退了一步（进度 ${Math.round(rival.progress * 100)}%）`,
  };
}

/** 对手盯上计划：返回对某计划的干扰强度（0–1）。 */
export function schemeContest(state: WorldState, regionId: string): number {
  let total = 0;
  for (const rival of rivalsOf(state)) {
    if (rival.stance > 40) continue;
    const actor = state.characters[rival.characterId];
    if (actor && actor.regionId === regionId) total += rival.cunning * 0.3;
  }
  return Math.min(1, total);
}

/** 供 UI 显示：还剩几天来下一次动作。 */
export function daysToNextMove(rival: Rival, day: number): number {
  return Math.max(0, rival.nextMoveDay - day);
}

export { DAYS_PER_MONTH };
