/**
 * P7：关系（六级）、人情调用、手动婚姻、教养、立嗣/远亲继承、继承条款与争产。
 *
 * 硬约束（用户裁决 Q2/Q3，见 docs/unified-plan-2026-11-23.md §11）：
 *  - 玩家婚姻必须手动确认；系统绝不自动给玩家配对；
 *  - 无婚姻则无直系子嗣；远亲/立嗣可继位但合法性 <0.40，结算页标「旁支」。
 *
 * 所有写入都通过 WorldState（由 GameEngine.dispatch 统一持有）。
 */

import type { Character, CharacterId, WorldState } from '../../core/WorldState';
import { sortedIds } from '../../core/WorldState';
import { invalidateEntityNames } from '../../core/Chronicler';
import {
  DISPUTE_LABELS,
  DEFAULT_INHERITANCE_TERMS,
  SUCCESSION_KINDS,
  type DisputeChoice,
  type FamilyLedger,
  type InheritanceTerms,
  type SuccessionKind,
  type SuccessionRecord,
} from '../../core/schema/lineage';
import { isForbiddenMatch, linkFamily } from './demography/demographyFamily';
import { bumpRelation, linkKin } from './Relations';
import { moveShares, roundShare } from '../organization/Shares';

/** 人情上限。 */
export const FAVOR_MAX = 5;
/** 送礼冷却 180 天（计划 W7：6 个月）。 */
export const GIFT_COOLDOWN_DAYS = 180;
/**
 * 合法性危机阈值：少东家开局合法性落在 0.40–0.60 时就会有人拿出身说事
 * （W7 验收）。计划附录 A.4 的「<0.3」是更严重的一档，这里取验收口径。
 */
export const LEGITIMACY_CRISIS = 0.6;
/** 争产时收买其他子女的花费。 */
export const TESTAMENT_COST = 50;
/** 聘礼区间与门第差上限（计划 W7）。 */
export const MARRIAGE_PRICE_MIN = 200;
export const MARRIAGE_PRICE_MAX = 2000;
export const DOWRY_MIN = 100;
export const DOWRY_MAX = 800;
export const MARRIAGE_RANK_GAP = 30;
/** 教养：每 5 年一次、最多 3 次。 */
export const EDUCATION_INTERVAL_DAYS = 5 * 360;
export const EDUCATION_MAX = 3;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function prestigeOf(state: WorldState, character: Character): number {
  if (!character.familyId) return 0;
  return state.families[character.familyId]?.prestige ?? 0;
}

/** 子女：反扫 parentIds，稳定按 id 排序。 */
export function childrenOf(state: WorldState, parentId: CharacterId): CharacterId[] {
  return Object.keys(state.characters)
    .filter((id) => {
      const child = state.characters[id];
      return child?.alive === true && child.parentIds.includes(parentId);
    })
    .sort();
}

/** 配偶（在世）。 */
export function spouseOf(state: WorldState, id: CharacterId): CharacterId | null {
  const c = state.characters[id];
  if (!c?.spouseId) return null;
  return state.characters[c.spouseId]?.alive === true ? c.spouseId : null;
}

/** 聘礼：门第越高越贵；玩家为女性时改收嫁妆。 */
export function marriagePrice(
  state: WorldState,
  playerId: CharacterId,
  targetId: CharacterId,
): number {
  const player = state.characters[playerId];
  const target = state.characters[targetId];
  if (!player || !target) return MARRIAGE_PRICE_MIN;
  const gap = prestigeOf(state, target) - prestigeOf(state, player);
  const raw = MARRIAGE_PRICE_MIN + Math.max(0, gap) * 20;
  return clamp(Math.round(raw / 10) * 10, MARRIAGE_PRICE_MIN, MARRIAGE_PRICE_MAX);
}

/** 嫁妆：玩家为女性时从夫家带过来的钱。 */
export function dowryOf(state: WorldState, targetId: CharacterId): number {
  const target = state.characters[targetId];
  const prestige = target ? prestigeOf(state, target) : 0;
  return clamp(Math.round((DOWRY_MIN + prestige * 4) / 10) * 10, DOWRY_MIN, DOWRY_MAX);
}

export interface MarriageCandidate {
  readonly id: CharacterId;
  readonly name: string;
  readonly age: number;
  /** 玩家要付出的聘礼（玩家为女性时为 0，反而收到嫁妆）。 */
  readonly price: number;
  /** 玩家为女性时能收到的嫁妆。 */
  readonly dowry: number;
  /** 这门亲事的门第差与生育提示。 */
  readonly note: string;
}

/** 求婚候选：最多 3 人，门第差 ≤30，优先生育窗口内。 */
export function marriageCandidates(state: WorldState, playerId: CharacterId): MarriageCandidate[] {
  const player = state.characters[playerId];
  if (!player || player.spouseId) return [];
  const playerPrestige = prestigeOf(state, player);
  return Object.keys(state.characters)
    .filter((id) => {
      const c = state.characters[id];
      if (!c?.alive || c.id === playerId || c.spouseId) return false;
      if (c.age < 16) return false;
      if (isForbiddenMatch(player, c)) return false;
      if (Math.abs(prestigeOf(state, c) - playerPrestige) > MARRIAGE_RANK_GAP) return false;
      return true;
    })
    .map((id) => state.characters[id]!)
    .sort((a, b) => {
      const score = (c: Character): number =>
        (c.sex === 'female' ? 0 : 20) + (c.age >= 18 && c.age <= 32 ? 0 : 40) + c.age;
      return score(a) - score(b) || a.id.localeCompare(b.id);
    })
    .slice(0, 3)
    .map((c) => {
      const fertile = c.sex === 'female' && c.age <= 45;
      return {
        id: c.id,
        name: c.name,
        age: c.age,
        price: player.sex === 'female' ? 0 : marriagePrice(state, playerId, c.id),
        dowry: player.sex === 'female' ? dowryOf(state, c.id) : 0,
        note: fertile
          ? `门第 ${prestigeOf(state, c)}，还能生育`
          : c.sex === 'female'
            ? `门第 ${prestigeOf(state, c)}，已过生育年纪`
            : `门第 ${prestigeOf(state, c)}`,
      };
    });
}

/** 手动婚姻：目标须在世、成年、非直系/同胞、双方未婚；聘礼/嫁妆当场结清。 */
export function marry(
  state: WorldState,
  playerId: CharacterId,
  targetId: CharacterId,
): { ok: boolean; reason?: string; price?: number; dowry?: number } {
  const player = state.characters[playerId];
  const target = state.characters[targetId];
  if (!player || !target) return { ok: false, reason: '找不到这个人' };
  if (!player.alive || !target.alive) return { ok: false, reason: '对方已经不在人世' };
  if (player.spouseId || target.spouseId) return { ok: false, reason: '有一方已经成婚' };
  if (player.age < 16 || target.age < 16) return { ok: false, reason: '未成年人不能结婚' };
  if (isForbiddenMatch(player, target)) return { ok: false, reason: '至亲之间不能成婚' };
  if (Math.abs(prestigeOf(state, target) - prestigeOf(state, player)) > MARRIAGE_RANK_GAP) {
    return { ok: false, reason: '门第差得太远，对方家里不肯' };
  }
  const price = player.sex === 'female' ? 0 : marriagePrice(state, playerId, targetId);
  const dowry = player.sex === 'female' ? dowryOf(state, targetId) : 0;
  if (price > 0 && player.wealth < price) {
    return { ok: false, reason: `聘礼要 ${price} 铜，你只有 ${player.wealth}` };
  }
  if (price > 0) {
    player.wealth -= price;
    target.wealth += price;
  }
  if (dowry > 0) {
    target.wealth = Math.max(0, target.wealth - dowry);
    player.wealth += dowry;
  }
  player.spouseId = target.id;
  target.spouseId = player.id;
  linkKin(state, player.id, target.id);
  linkFamily(state, player, target);
  state.stats.marriages += 1;
  invalidateEntityNames(state);
  return { ok: true, price, dowry };
}

/** 送礼攒人情：180 天冷却，一次 +1（上限 5）。 */
export function giftForFavor(
  state: WorldState,
  playerId: CharacterId,
  targetId: CharacterId,
  day: number,
): { ok: boolean; reason?: string; favor?: number } {
  const player = state.characters[playerId];
  const target = state.characters[targetId];
  if (!player || !target) return { ok: false, reason: '找不到这个人' };
  if (day - state.lastGiftDay < GIFT_COOLDOWN_DAYS) {
    return { ok: false, reason: `刚送过礼，${GIFT_COOLDOWN_DAYS} 天后再说` };
  }
  player.favor = clamp(player.favor + 1, 0, FAVOR_MAX);
  state.lastGiftDay = day;
  return { ok: true, favor: player.favor };
}

/** 调用人情：消耗 1 点，对方关系 −5。 */
export function callFavor(
  state: WorldState,
  playerId: CharacterId,
  targetId: CharacterId,
): { ok: boolean; reason?: string } {
  const player = state.characters[playerId];
  if (!player) return { ok: false, reason: '你已不在人世' };
  if (player.favor <= 0) return { ok: false, reason: '手上没有人情可欠' };
  player.favor = clamp(player.favor - 1, 0, FAVOR_MAX);
  bumpRelation(state, playerId, targetId, 'ally', -5);
  return { ok: true };
}

/** 教养子女：每 5 年一次、最多 3 次；每次消耗 1 人情。 */
export function raiseHeir(
  state: WorldState,
  playerId: CharacterId,
  childId: CharacterId,
  education: 'commerce' | 'politics' | 'military',
  day: number,
): { ok: boolean; reason?: string; count?: number } {
  const player = state.characters[playerId];
  const child = state.characters[childId];
  if (!player || !child) return { ok: false, reason: '找不到这个人' };
  if (!childrenOf(state, playerId).includes(childId)) {
    return { ok: false, reason: '只能教养自己的子女' };
  }
  if (player.favor <= 0) return { ok: false, reason: '教养需要 1 点人情' };
  if (child.educationCount >= EDUCATION_MAX) {
    return { ok: false, reason: `已经教过 ${EDUCATION_MAX} 次，剩下的路要自己走` };
  }
  if (child.educationCount > 0 && day - child.educationDay < EDUCATION_INTERVAL_DAYS) {
    return { ok: false, reason: '才教过不久，过几年再教' };
  }
  player.favor = clamp(player.favor - 1, 0, FAVOR_MAX);
  child.education = education;
  child.educationCount += 1;
  child.educationDay = day;
  return { ok: true, count: child.educationCount };
}

/** 生前指定继承人：只能指定子女或配偶。 */
export function designateHeir(
  state: WorldState,
  playerId: CharacterId,
  heirId: CharacterId,
): { ok: boolean; reason?: string } {
  const player = state.characters[playerId];
  if (!player) return { ok: false, reason: '你已不在人世' };
  const spouse = spouseOf(state, playerId);
  const eligible = [...childrenOf(state, playerId), ...(spouse ? [spouse] : [])];
  if (!eligible.includes(heirId)) return { ok: false, reason: '只能指定配偶或子女' };
  for (const id of Object.keys(state.characters)) {
    state.characters[id]!.heirDesignated = false;
  }
  state.characters[heirId]!.heirDesignated = true;
  return { ok: true };
}

/** 合法继承人：指定者 > 子女（年长优先）> 配偶 > 远亲。 */
export function eligibleHeirs(state: WorldState, playerId: CharacterId): CharacterId[] {
  const player = state.characters[playerId];
  if (!player) return [];
  const kids = childrenOf(state, playerId).sort(
    (a, b) => (state.characters[b]?.age ?? 0) - (state.characters[a]?.age ?? 0),
  );
  const spouse = spouseOf(state, playerId);
  const designated = kids.find((id) => state.characters[id]?.heirDesignated);
  const direct = designated ? [designated, ...kids.filter((id) => id !== designated)] : kids;
  if (spouse) direct.push(spouse);
  if (direct.length > 0) return direct;
  // 远亲：同族在世且非玩家本人。
  const kin = Object.keys(state.characters)
    .filter((id) => {
      const c = state.characters[id];
      return c?.alive === true && c.familyId !== null && c.familyId === player.familyId;
    })
    .sort();
  if (kin.length > 0) return kin;
  // 连远亲都没有：只能立嗣（同地可托付的人），合法性同样按旁支算。
  return Object.keys(state.characters)
    .filter((id) => {
      const c = state.characters[id];
      return (
        c?.alive === true && id !== playerId && c.location.regionId === player.location.regionId
      );
    })
    .sort()
    .slice(0, 3);
}

function infoOf(kind: SuccessionKind) {
  return SUCCESSION_KINDS.find((k) => k.kind === kind) ?? SUCCESSION_KINDS[2]!;
}

/** 合法性公式（附录 A.4）：父辈官职数 + 家族声望 + 传位方式修正。 */
export function computeLegitimacy(
  state: WorldState,
  heirId: CharacterId,
  kind: SuccessionKind,
): number {
  const heir = state.characters[heirId];
  const base = infoOf(kind).legitimacy;
  if (!heir) return base;
  const fatherId = heir.parentIds.find(
    (id): id is CharacterId => id !== null && Boolean(state.characters[id]),
  );
  const offices = fatherId ? (state.characters[fatherId]?.offices.length ?? 0) : 0;
  const prestige = heir.familyId ? (state.families[heir.familyId]?.prestige ?? 0) : 0;
  const modifier =
    kind === 'abdication' ? 0.1 : kind === 'testament' ? 0.05 : kind === 'death' ? -0.1 : 0;
  const direct = clamp(0.5 + 0.15 * Math.min(3, offices) + 0.1 * (prestige / 100) + modifier, 0, 1);
  // 旁支：固定合法性且上限封顶（远亲 <0.40）。
  if (infoOf(kind).collateral) return clamp(Math.min(direct, base), 0, 1);
  return direct;
}

/** 执行一次传位：按继承条款转移现金/股份/存款/技能/人情/关系，写记录。 */
export function performSuccession(
  state: WorldState,
  fromId: CharacterId,
  toId: CharacterId,
  kind: SuccessionKind,
  day: number,
): SuccessionRecord {
  const from = state.characters[fromId];
  const to = state.characters[toId];
  const terms: InheritanceTerms = DEFAULT_INHERITANCE_TERMS;
  const legitimacy = computeLegitimacy(state, toId, kind);
  const collateral = infoOf(kind).collateral;
  let cash = 0;
  let shares = 0;
  if (from && to) {
    // 现金 60%。
    cash = Math.floor(from.wealth * terms.cashPct);
    from.wealth -= cash;
    to.wealth += cash;
    // 股份 70%：逐组织搬移，剩余留在死者名下（由遗产系统处理）。
    for (const orgId of sortedIds(state.organizations)) {
      const org = state.organizations[orgId];
      if (!org) continue;
      const held = org.shares.find((entry) => entry.characterId === fromId)?.share ?? 0;
      if (held <= 0) continue;
      const moved = roundShare(held * terms.sharesPct);
      if (moved > 0) {
        moveShares(org, fromId, toId, moved);
        shares += moved;
      }
    }
    // 资产 100%：存款与随身器物一并过去。
    for (const key of Object.keys(from.deposits)) {
      const amount = from.deposits[key] ?? 0;
      if (amount <= 0) continue;
      to.deposits[key] = (to.deposits[key] ?? 0) + amount;
      delete from.deposits[key];
    }
    // 技能 30%：耳濡目染，取整。
    for (const key of Object.keys(from.skills)) {
      const gained = Math.floor((from.skills[key] ?? 0) * terms.skillPct);
      if (gained > 0) to.skills[key] = (to.skills[key] ?? 0) + gained;
    }
    // 家族声望 50%：新的一代从父辈的名声里拿一半，其余靠自己挣。
    const family = from.familyId ? state.families[from.familyId] : undefined;
    if (family) {
      family.prestige = clamp(Math.round((family.prestige ?? 0) * terms.familyPrestigePct), 0, 100);
    }
    // 人情 50%（向下取整）。
    to.favor = clamp(to.favor + Math.floor(from.favor * terms.favorPct), 0, FAVOR_MAX);
    // 个人声望不继承（自己挣）。
    to.renown = Math.round(to.renown * terms.renownPct);
    // 盟友 ×0.6、仇敌 ×1.0。
    for (const rel of state.relations) {
      if (rel.from !== fromId) continue;
      const factor = rel.value >= 0 ? terms.allyFactor : terms.foeFactor;
      bumpRelation(state, toId, rel.to, rel.type, rel.value * factor);
    }
  }
  state.successionSeq += 1;
  const id = `succ_${String(state.successionSeq).padStart(3, '0')}`;
  const record: SuccessionRecord = {
    id,
    day,
    fromId,
    toId,
    kind,
    legitimacy,
    collateral,
    terms,
    cash,
    note: collateral
      ? `${infoOf(kind).label}继位（旁支），合法性 ${(legitimacy * 100).toFixed(0)}%`
      : `${infoOf(kind).label}，合法性 ${(legitimacy * 100).toFixed(0)}%`,
  };
  state.successions[id] = record;
  state.stats.successions += 1;
  if (to) {
    to.legitimacy = legitimacy;
    to.heirDesignated = false;
  }
  void shares;
  return record;
}

/** 争产：子女 ≥2 且尚未了结时给出三条路（100% 触发）。 */
export function disputeCandidates(
  state: WorldState,
  playerId: CharacterId,
): {
  id: string;
  title: string;
  options: { id: DisputeChoice; label: string; detail: string }[];
} | null {
  const kids = childrenOf(state, playerId);
  if (kids.length < 2) return null;
  const key = `dispute:${playerId}`;
  if (state.disputes[key]) return null;
  return {
    id: key,
    title: '几个孩子都在盯着这份家业',
    options: [
      {
        id: 'divide',
        label: DISPUTE_LABELS.divide,
        detail: '家产均分，家族声望 −10，但无人记恨。',
      },
      {
        id: 'buyout',
        label: DISPUTE_LABELS.buyout,
        detail: `花 ${TESTAMENT_COST} 铜安抚其他人，声望不损。`,
      },
      {
        id: 'suppress',
        label: DISPUTE_LABELS.suppress,
        detail: '强压下去，继承人拿到了全部，子女关系 −30。',
      },
    ],
  };
}

/** 化解争产，返回给历史的说明。 */
export function resolveDispute(
  state: WorldState,
  playerId: CharacterId,
  choice: DisputeChoice,
): string {
  const player = state.characters[playerId];
  const kids = childrenOf(state, playerId);
  state.stats.disputes += 1;
  state.disputes[`dispute:${playerId}`] = choice;
  const family = player?.familyId ? state.families[player.familyId] : undefined;
  if (choice === 'divide') {
    if (family) family.prestige = clamp((family.prestige ?? 0) - 10, 0, 100);
    return '家产均分，孩子们各退一步。';
  }
  if (choice === 'buyout') {
    if (player) player.wealth = Math.max(0, player.wealth - TESTAMENT_COST);
    return `花了 ${TESTAMENT_COST} 铜把几个孩子安顿下来。`;
  }
  for (const id of kids) bumpRelation(state, playerId, id, 'family', -30);
  return '强压之下无人再争，但孩子们记在心里。';
}

/** 家族结算页：债务、仇敌、人情逐项可核对。 */
export function familyLedger(state: WorldState, playerId: CharacterId): FamilyLedger {
  const player = state.characters[playerId];
  const family = player?.familyId ? state.families[player.familyId] : undefined;
  const debts = Object.values(state.pledges)
    .slice()
    .sort((a, b) => a.dueDay - b.dueDay)
    .slice(0, 5)
    .map((p) => {
      const creditor = state.characters[p.to]?.name ?? p.to;
      const left = p.dueDay - state.clock.day;
      return `${p.note} · 欠 ${creditor} · 剩 ${left} 天`;
    });
  const feuds = state.relations
    .filter((r) => r.from === playerId && r.value <= -21)
    .slice(0, 5)
    .map((r) => `${state.characters[r.to]?.name ?? r.to}（${r.value}）`);
  const favorites = state.relations
    .filter((r) => r.from === playerId && r.value >= 21)
    .slice(0, 5)
    .map((r) => `${state.characters[r.to]?.name ?? r.to}（${r.value}）`);
  const heirs = eligibleHeirs(state, playerId);
  const heir = heirs[0] ? state.characters[heirs[0]] : undefined;
  const last = Object.values(state.successions)
    .filter((s) => s.fromId === playerId)
    .sort((a, b) => b.day - a.day)[0];
  return {
    familyId: player?.familyId ?? null,
    familyName: family?.name ?? '无族',
    prestige: family?.prestige ?? 0,
    members: family?.memberIds.length ?? 1,
    children: childrenOf(state, playerId).length,
    spouseName: spouseOf(state, playerId)
      ? (state.characters[spouseOf(state, playerId)!]?.name ?? null)
      : null,
    renown: player?.renown ?? 0,
    favor: player?.favor ?? 0,
    legitimacy: player?.legitimacy ?? 0.5,
    credit: state.credit,
    debts,
    feuds,
    favors: favorites,
    heirName: heir?.name ?? null,
    heirCollateral: last?.collateral ?? false,
  };
}

/** 快速找一个可结婚的对象（给 bot 用；玩家本人仍需手动确认命令）。 */
export function suggestedSpouse(state: WorldState, playerId: CharacterId): CharacterId | null {
  return marriageCandidates(state, playerId)[0]?.id ?? null;
}
