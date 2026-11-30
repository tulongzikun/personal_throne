/* P7：关系等级、继承条款、继承记录、争产与王朝结算的底层词汇。 */

import type { CharacterId } from './ids';

/** 关系六级：从「血海深仇」到「莫逆之交」。 */
export const RELATION_LEVELS = [
  { min: -100, max: -61, label: '血海深仇', key: 'feud' },
  { min: -60, max: -21, label: '势同水火', key: 'hostile' },
  { min: -20, max: 20, label: '泛泛之交', key: 'neutral' },
  { min: 21, max: 60, label: '守望相助', key: 'friendly' },
  { min: 61, max: 90, label: '莫逆之交', key: 'close' },
  { min: 91, max: 100, label: '生死之交', key: 'sworn' },
] as const;

export type RelationLevelKey = (typeof RELATION_LEVELS)[number]['key'];

export interface RelationLevel {
  readonly key: RelationLevelKey;
  readonly label: string;
  readonly value: number;
}

/** 继承方式：决定合法性与资产条款。 */
export type SuccessionKind =
  | 'abdication' // 生前交班：指定继承人，合法性 +0.10
  | 'death' // 死后继承：−0.10
  | 'testament' // 遗嘱指定：+0.05
  | 'adopt' // 收养：旁支，0.40
  | 'overtake' // 过继：旁支，0.45
  | 'apprentice' // 收徒：旁支，0.35
  | 'distant'; // 远亲：旁支，0.25

export interface SuccessionKindInfo {
  readonly kind: SuccessionKind;
  readonly label: string;
  readonly legitimacy: number;
  readonly collateral: boolean;
}

export const SUCCESSION_KINDS: readonly SuccessionKindInfo[] = [
  { kind: 'abdication', label: '生前交班', legitimacy: 0.6, collateral: false },
  { kind: 'testament', label: '遗嘱指定', legitimacy: 0.55, collateral: false },
  { kind: 'death', label: '死后继承', legitimacy: 0.4, collateral: false },
  { kind: 'adopt', label: '收养', legitimacy: 0.4, collateral: true },
  { kind: 'overtake', label: '过继', legitimacy: 0.45, collateral: true },
  { kind: 'apprentice', label: '收徒', legitimacy: 0.35, collateral: true },
  { kind: 'distant', label: '远亲', legitimacy: 0.25, collateral: true },
];

/** 继承条款：一次传位实际转移了什么。 */
export interface InheritanceTerms {
  readonly cashPct: number;
  readonly sharesPct: number;
  readonly assetsPct: number;
  readonly debtPct: number;
  readonly familyPrestigePct: number;
  readonly favorPct: number;
  readonly allyFactor: number;
  readonly foeFactor: number;
  readonly skillPct: number;
  readonly renownPct: number;
}

export const DEFAULT_INHERITANCE_TERMS: InheritanceTerms = {
  cashPct: 0.6,
  sharesPct: 0.7,
  assetsPct: 1,
  debtPct: 1,
  familyPrestigePct: 0.5,
  favorPct: 0.5,
  allyFactor: 0.6,
  foeFactor: 1,
  skillPct: 0.3,
  renownPct: 0,
};

/** 一次王朝传位的完整记录（写进 history.body 与结算页）。 */
export interface SuccessionRecord {
  readonly id: string;
  readonly day: number;
  readonly fromId: CharacterId;
  readonly toId: CharacterId;
  readonly kind: SuccessionKind;
  readonly legitimacy: number;
  readonly collateral: boolean;
  readonly terms: InheritanceTerms;
  readonly cash: number;
  readonly note: string;
}

/** 争产：多个子女同时够格继承时 100% 触发。 */
export type DisputeChoice = 'divide' | 'buyout' | 'suppress';

export const DISPUTE_LABELS: Record<DisputeChoice, string> = {
  divide: '分家',
  buyout: '收买',
  suppress: '打压',
};

/** 家族结算页：给玩家核对债务、仇敌、人情与合法性。 */
export interface FamilyLedger {
  readonly familyId: string | null;
  readonly familyName: string;
  readonly prestige: number;
  readonly members: number;
  readonly children: number;
  readonly spouseName: string | null;
  readonly renown: number;
  readonly favor: number;
  readonly legitimacy: number;
  readonly credit: number;
  readonly debts: readonly string[];
  readonly feuds: readonly string[];
  readonly favors: readonly string[];
  readonly heirName: string | null;
  readonly heirCollateral: boolean;
}
