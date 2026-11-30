/**
 * P4：情报确信度。
 *
 * 同一条消息，传闻（0）只敢说区间，听说（1）给个约数，确证（2）才写死数字。
 * 打听（gossip）把一条情报升一级；90 天没人再提起就衰减一级。
 * 对手的暗中活动会降低相关对象的确信度——你听来的话变得更不可靠。
 */

import type { Random } from '../../core/Random';
import type { Certainty, Intel, IntelView } from '../../core/schema/rival';
import { INTEL_DECAY_DAYS } from '../../core/schema/rival';
import type { Character, WorldState } from '../../core/WorldState';
import { sortedIds } from '../../core/WorldState';
import { INTEL_ATTRIBUTE } from '../../core/schema/rival';
import { rollCheck } from '../character/Check';
import type { CheckResult } from '../character/Check';

export function intelKey(scope: Intel['scope'], entityId: string): string {
  return `${scope}:${entityId}`;
}

/** 一个实体的名字（面板显示用）。 */
export function entityName(state: WorldState, scope: Intel['scope'], entityId: string): string {
  switch (scope) {
    case 'character':
      return state.characters[entityId]?.name ?? entityId;
    case 'organization':
      return state.organizations[entityId]?.name ?? entityId;
    case 'country':
      return state.countries[entityId]?.name ?? entityId;
    case 'region':
      return state.regions[entityId]?.name ?? entityId;
  }
}

/** 对一个数字按确信度渲染：0 给区间，1 给约数，2 给精确值。 */
export function renderValue(value: number, certainty: Certainty, unit = ''): string {
  if (certainty === 0) {
    const low = Math.max(0, Math.round(value * 0.6));
    const high = Math.round(value * 1.5);
    return `${low}–${high}${unit}（说不准）`;
  }
  if (certainty === 1) return `约 ${Math.round(value * 0.9)}${unit}`;
  return `${Math.round(value)}${unit}`;
}

/** 直接看到（亲见、在场）→ 确证 2。 */
export function witness(
  state: WorldState,
  scope: Intel['scope'],
  entityId: string,
  note: string,
): boolean {
  const key = intelKey(scope, entityId);
  const current = state.intel[key];
  if (current && current.certainty === 2) {
    (current as { updatedDay: number }).updatedDay = state.clock.day;
    return false;
  }
  state.intel[key] = {
    scope,
    entityId,
    certainty: 2,
    updatedDay: state.clock.day,
    note,
  };
  return true;
}

/** 听到传闻：确信度不会超过 1。 */
export function hearRumor(
  state: WorldState,
  scope: Intel['scope'],
  entityId: string,
  note: string,
): void {
  const key = intelKey(scope, entityId);
  const current = state.intel[key];
  if (current && current.certainty >= 1) return;
  state.intel[key] = { scope, entityId, certainty: 1, updatedDay: state.clock.day, note };
}

/** 对手的暗着来：把相关情报降一级（0 也不再更新）。 */
export function cloudIntel(state: WorldState, scope: Intel['scope'], entityId: string): boolean {
  const key = intelKey(scope, entityId);
  const current = state.intel[key];
  if (!current || current.certainty === 0) return false;
  (current as { certainty: Certainty }).certainty = (current.certainty - 1) as Certainty;
  return true;
}

export interface IntelUpgrade {
  readonly ok: boolean;
  readonly error?: string;
  readonly check?: CheckResult | undefined;
  readonly from: Certainty;
  readonly to: Certainty;
  readonly summary?: string;
  readonly target: { scope: Intel['scope']; entityId: string; name: string };
}

/**
 * 打听风声：花 3 天 + 20 铜（天数由 CommandTime 计），对一个对象升一级。
 * 洞察/感知检定失败时只升到 1（传闻→听说）；成功可一路升到 2。
 */
export function gatherIntel(
  state: WorldState,
  rng: Random,
  scope: Intel['scope'],
  entityId: string,
): IntelUpgrade {
  const player = state.characters[state.playerId];
  if (!player)
    return {
      ok: false,
      error: '你已经不在人世',
      from: 0,
      to: 0,
      target: { scope, entityId, name: entityId },
    };
  const name = entityName(state, scope, entityId);
  if (player.wealth < 20) {
    return {
      ok: false,
      error: '打听需要 20 铜',
      from: 0,
      to: 0,
      target: { scope, entityId, name },
    };
  }
  player.wealth -= 20;
  const key = intelKey(scope, entityId);
  const current = state.intel[key];
  const from: Certainty = current?.certainty ?? 0;
  if (from === 2) {
    return {
      ok: true,
      from,
      to: 2,
      check: undefined,
      summary: `你已经把${name}的底细摸清了，再打听也只是重复的话`,
      target: { scope, entityId, name },
    };
  }
  const check = rollCheck(
    rng,
    player,
    { attribute: INTEL_ATTRIBUTE, difficulty: 11 },
    `gossip:${state.clock.day}:${entityId}`,
  );
  const to: Certainty = check.success ? ((from + 1) as Certainty) : from === 0 ? 1 : 1;
  state.intel[key] = {
    scope,
    entityId,
    certainty: to,
    updatedDay: state.clock.day,
    note: check.success ? `打听来的消息，关于${name}` : `只听到些含糊的风声，关于${name}`,
  };
  if (to > from) state.stats.intelUpgrades += 1;
  return {
    ok: true,
    from,
    to,
    check,
    summary: `你花 20 铜打听${name}：确信度 ${from} → ${to}（${check.text}）`,
    target: { scope, entityId, name },
  };
}

/** 每日衰减：90 天没再听到的情报降一级；降到 0 后还留一条残余传闻。 */
export function decayIntel(state: WorldState, day: number): number {
  let decayed = 0;
  for (const key of sortedIds(state.intel)) {
    const intel = state.intel[key]!;
    if (day - intel.updatedDay < INTEL_DECAY_DAYS || intel.certainty === 0) continue;
    (intel as { certainty: Certainty }).certainty = (intel.certainty - 1) as Certainty;
    (intel as { updatedDay: number }).updatedDay = day;
    state.stats.intelDecays += 1;
    decayed += 1;
  }
  return decayed;
}

/** UI：列出所有情报，按确信度倒序。 */
export function intelViews(state: WorldState): readonly IntelView[] {
  return Object.values(state.intel)
    .sort((a, b) => b.certainty - a.certainty || a.entityId.localeCompare(b.entityId))
    .map((intel) => ({
      scope: intel.scope,
      entityId: intel.entityId,
      name: entityName(state, intel.scope, intel.entityId),
      certainty: intel.certainty,
      display: renderValue(100, intel.certainty),
      note: intel.note,
    }));
}

/** 打听对象的默认值：玩家所在地最强的人物。 */
export function defaultIntelTarget(state: WorldState): { scope: Intel['scope']; entityId: string } {
  const player = state.characters[state.playerId];
  const regionId = player?.location.regionId;
  const candidates = sortedIds(state.characters)
    .map((id) => state.characters[id]!)
    .filter(
      (character) =>
        character.alive && character.id !== state.playerId && character.regionId === regionId,
    )
    .sort((a, b) => (b.attributes.charisma ?? 10) - (a.attributes.charisma ?? 10));
  const first = candidates[0];
  if (first) return { scope: 'character', entityId: first.id };
  const country = state.regions[regionId ?? '']?.countryId;
  if (country) return { scope: 'country', entityId: country };
  return { scope: 'region', entityId: regionId ?? Object.keys(state.regions)[0] ?? '' };
}

export function isCharacter(value: Character | undefined): value is Character {
  return !!value;
}
