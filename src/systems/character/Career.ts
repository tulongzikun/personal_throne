/**
 * 生涯路径（M4.3）。
 *
 * 三类职业各有一条 6 级阶梯（P6 由 4 级扩展），晋升看"财富 + 技能 + 职位"三项，
 * 不引入新的隐藏属性；等级存进 `Character.careerRank`（0–5）。
 * 每跨一级解锁一个动词，让"升级"落到能做的事上，而不只是一个数字。
 *
 * 转行（例如商人 → 政治人物）要求已经站稳（等级 ≥1 或身居公职）并且有钱，
 * 转行后从 0 级重新往上爬，技能保留。
 */

import type { Character, CharacterId, WorldState } from '../../core/WorldState';
import { formatDate } from '../../core/GameClock';

/** 玩家多少天没亲自出手，月俸停发（NPC 不受影响）。 */
export const SALARY_DUTY_DAYS = 60;
/** 玩家多少天没亲自出手，就不再晋升。 */
export const PROMOTION_DUTY_DAYS = 180;

/**
 * 在岗判定：NPC 一直在岗；玩家要"亲手做事"才算在岗。
 * 这是阶段 1 的核心杠杆——躺平不再自动涨薪升职。
 */
export function isOnDuty(state: WorldState, character: Character, day: number): boolean {
  if (character.id !== state.playerId) return true;
  return day - character.lastActionDay <= SALARY_DUTY_DAYS;
}

export interface CareerStep {
  readonly rank: number;
  readonly title: string;
  /** 晋升所需的最低财富（铜币）。 */
  readonly minWealth: number;
  /** 晋升所需的"相关技能"下限（该职业主技能的当前值）。 */
  readonly minSkill: number;
}

/** 每个职业的主技能，用于判定晋升。 */
export const CAREER_PRIMARY_SKILL: Readonly<Record<string, string>> = {
  merchant: 'trade',
  mercenary: 'melee',
  politician: 'persuasion',
};

const LADDERS: Readonly<Record<string, readonly CareerStep[]>> = {
  merchant: [
    { rank: 0, title: '学徒', minWealth: 0, minSkill: 0 },
    { rank: 1, title: '伙计', minWealth: 800, minSkill: 3 },
    { rank: 2, title: '行商', minWealth: 4000, minSkill: 6 },
    { rank: 3, title: '商会主', minWealth: 12000, minSkill: 9 },
    { rank: 4, title: '行业巨头', minWealth: 36000, minSkill: 12 },
    { rank: 5, title: '一方巨擘', minWealth: 90000, minSkill: 15 },
  ],
  mercenary: [
    { rank: 0, title: '新兵', minWealth: 0, minSkill: 0 },
    { rank: 1, title: '老兵', minWealth: 600, minSkill: 3 },
    { rank: 2, title: '队长', minWealth: 3000, minSkill: 6 },
    { rank: 3, title: '佣兵团长', minWealth: 9000, minSkill: 9 },
    { rank: 4, title: '军镇都尉', minWealth: 27000, minSkill: 12 },
    { rank: 5, title: '一方诸侯', minWealth: 75000, minSkill: 15 },
  ],
  politician: [
    { rank: 0, title: '书吏', minWealth: 0, minSkill: 0 },
    { rank: 1, title: '议员', minWealth: 1200, minSkill: 3 },
    { rank: 2, title: '大臣', minWealth: 6000, minSkill: 6 },
    { rank: 3, title: '执政', minWealth: 18000, minSkill: 9 },
    { rank: 4, title: '权臣', minWealth: 48000, minSkill: 12 },
    { rank: 5, title: '无冕之王', minWealth: 120000, minSkill: 15 },
  ],
};

/** 每升一级解锁一个动词：成长要落到"能做的事"上。 */
export interface CareerVerb {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  /** 解锁所需的最低生涯等级。 */
  readonly rank: number;
}

const VERBS: Readonly<Record<string, readonly CareerVerb[]>> = {
  merchant: [
    { id: 'credit', label: '赊账', hint: '先货后款，签下承诺到期再还', rank: 1 },
    { id: 'route', label: '开商路', hint: '长线经营一条商路', rank: 2 },
    { id: 'pricing', label: '定价权', hint: '出手价格更进一步', rank: 3 },
    { id: 'hire', label: '雇伙计', hint: '替你分担奔波', rank: 4 },
    { id: 'faction', label: '派系', hint: '结交同业，左右行情', rank: 5 },
  ],
  mercenary: [
    { id: 'escort', label: '随军', hint: '跟着队伍出征，可阵亡', rank: 1 },
    { id: 'levy', label: '募兵', hint: '拉起自己的队伍', rank: 2 },
    { id: 'drill', label: '操练', hint: '训练开销减半', rank: 3 },
    { id: 'command', label: '统兵', hint: '指挥更大的军团', rank: 4 },
    { id: 'warlord', label: '割据', hint: '一方诸侯，自掌兵权', rank: 5 },
  ],
  politician: [
    { id: 'audience', label: '拜会', hint: '登门求见，攀上人脉', rank: 1 },
    { id: 'court', label: '赴宴', hint: '出入宫廷', rank: 2 },
    { id: 'recommend', label: '举荐', hint: '替人谋职也替自己铺路', rank: 3 },
    { id: 'lobby', label: '游说', hint: '政策随你倾斜', rank: 4 },
    { id: 'shadow', label: '影子', hint: '无冕之王，左右朝局', rank: 5 },
  ],
};

/** 该职业目前已解锁的动词。 */
export function careerVerbs(classId: string, rank: number): readonly CareerVerb[] {
  return (VERBS[classId] ?? VERBS['merchant']!).filter((verb) => verb.rank <= rank);
}

/** 升到下一级将解锁的动词（已到顶返回 null）。 */
export function nextCareerVerb(classId: string, rank: number): CareerVerb | null {
  return (VERBS[classId] ?? VERBS['merchant']!).find((verb) => verb.rank === rank + 1) ?? null;
}

export const CAREER_CLASSES: readonly string[] = Object.keys(LADDERS);

export function careerLadder(classId: string): readonly CareerStep[] {
  return LADDERS[classId] ?? LADDERS['merchant']!;
}

export function careerTitle(classId: string, rank: number): string {
  const ladder = careerLadder(classId);
  const step = ladder[Math.max(0, Math.min(ladder.length - 1, rank))] ?? ladder[0]!;
  return step.title;
}

export function careerLabel(character: Character): string {
  return careerTitle(character.classId, character.careerRank);
}

/** 主技能当前值。 */
export function primarySkill(character: Character): number {
  const skill = CAREER_PRIMARY_SKILL[character.classId] ?? 'trade';
  return character.skills[skill] ?? 0;
}

/** 升到下一级还差什么；已到顶返回 null。 */
export function nextCareerStep(character: Character): CareerStep | null {
  const ladder = careerLadder(character.classId);
  return ladder[character.careerRank + 1] ?? null;
}

export interface CareerChange {
  readonly characterId: CharacterId;
  readonly fromRank: number;
  readonly toRank: number;
  readonly title: string;
  readonly direction: 'up' | 'down';
}

/**
 * 年度晋升/降级。
 *
 * 只对**在世且等级未到顶**的人判定；公职持有者按职位数给一点加成（`officeBonus`），
 * 让"从政"路线靠头衔而不是纯财富也能往上走。
 */
export function settleYearlyCareer(state: WorldState, day: number): CareerChange[] {
  const changes: CareerChange[] = [];
  for (const character of Object.values(state.characters)) {
    if (!character.alive) continue;
    const ladder = careerLadder(character.classId);
    const target = ladder[character.careerRank + 1];
    const skill = primarySkill(character);
    const officeBonus = character.offices.length > 0 ? 1 : 0;
    const active =
      character.id !== state.playerId || day - character.lastActionDay <= PROMOTION_DUTY_DAYS;
    if (
      target &&
      active &&
      character.wealth >= target.minWealth &&
      skill + officeBonus >= target.minSkill
    ) {
      character.careerRank = target.rank;
      character.careerSinceDay = day;
      changes.push({
        characterId: character.id,
        fromRank: target.rank - 1,
        toRank: target.rank,
        title: careerTitle(character.classId, target.rank),
        direction: 'up',
      });
      continue;
    }
    // 破产降级：等级 ≥1 且财富跌破本级门槛的 30%。
    const current = ladder[character.careerRank];
    if (character.careerRank > 0 && current && character.wealth < current.minWealth * 0.3) {
      character.careerRank -= 1;
      character.careerSinceDay = day;
      changes.push({
        characterId: character.id,
        fromRank: character.careerRank + 1,
        toRank: character.careerRank,
        title: careerTitle(character.classId, character.careerRank),
        direction: 'down',
      });
    }
  }
  return changes;
}

/** 转行门槛：等级 ≥1 或身居公职，且现金 ≥3000。 */
export const CAREER_SWITCH_WEALTH = 3000;

export interface CareerSwitchResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly message?: string;
}

export function canSwitchCareer(
  state: WorldState,
  characterId: CharacterId,
  classId: string,
): string | null {
  const character = state.characters[characterId];
  if (!character) return '找不到该人物';
  if (!character.alive) return '人物已故';
  if (!CAREER_CLASSES.includes(classId)) return `未知职业：${classId}`;
  if (character.classId === classId) return '这已经是当前职业';
  const established = character.careerRank >= 1 || character.offices.length > 0;
  if (!established) return '先在原职业站稳（升到 1 级或取得公职）再转行';
  if (character.wealth < CAREER_SWITCH_WEALTH) {
    return `转行需要至少 ${CAREER_SWITCH_WEALTH} 铜币的积蓄`;
  }
  return null;
}

export function switchCareer(
  state: WorldState,
  characterId: CharacterId,
  classId: string,
  day: number,
): CareerSwitchResult {
  const problem = canSwitchCareer(state, characterId, classId);
  if (problem) return { ok: false, error: problem };
  const character = state.characters[characterId]!;
  const from = `${character.classId}/${careerTitle(character.classId, character.careerRank)}`;
  character.classId = classId;
  character.careerRank = 0;
  character.careerSinceDay = day;
  const message = `${formatDate(day)} ${character.name} 从「${from}」转行做了 ${careerTitle(
    classId,
    0,
  )}（${classId}）`;
  return { ok: true, message };
}
