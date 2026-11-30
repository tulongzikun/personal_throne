/* P4：对手（想要你手里东西的人）与情报（你知道多少）。 */

import type { AttributeKey } from './ids';

/** 对手图谋的东西。 */
export type RivalGoal = 'office' | 'shares' | 'route' | 'contract' | 'revenge' | 'marriage';

/** 对手记住你做过什么：帮过 / 害过 / 背过信。 */
export interface RivalMemory {
  readonly day: number;
  readonly kind: 'help' | 'harm' | 'betray';
  readonly note: string;
}

export interface Rival {
  readonly id: string;
  readonly characterId: string;
  readonly goal: RivalGoal;
  readonly targetId: string | null;
  /** 0–1，到 1 即得手。 */
  progress: number;
  /** -100 恨之入骨 … 100 盟友；只存一份，Relations 里的 rival 是镜像视图。 */
  stance: number;
  readonly memory: readonly RivalMemory[];
  /** 0–1，决定明着来/暗着来的概率。 */
  readonly cunning: number;
  /** 开局/复仇重开的第几天；用于「12 个月内必有一次得手」。 */
  readonly startedDay: number;
  nextMoveDay: number;
  /** 得手过几次（解锁复仇议程用）。 */
  victories: number;
}

/** 情报对象：任意实体。确信度 0 传闻 / 1 听说 / 2 确证。 */
export type Certainty = 0 | 1 | 2;

export interface Intel {
  readonly scope: 'character' | 'organization' | 'country' | 'region';
  readonly entityId: string;
  certainty: Certainty;
  /** 最近一次确证/打听的日子；90 天后衰减。 */
  updatedDay: number;
  /** 传闻内容（确信度 0 时是区间/不敢说死的说法）。 */
  note: string;
}

/** 一条情报查询的描述（面板渲染用）。 */
export interface IntelView {
  readonly scope: Intel['scope'];
  readonly entityId: string;
  readonly name: string;
  readonly certainty: Certainty;
  /** 区间（certainty 0）或精确值（certainty 2）。 */
  readonly display: string;
  readonly note: string;
}

/** 打听从哪个属性检定。 */
export const INTEL_ATTRIBUTE: AttributeKey = 'perception';

/** 情报衰减天数。 */
export const INTEL_DECAY_DAYS = 90;

/** 对手名义数量下限 / 上限。 */
export const RIVAL_MIN = 3;
export const RIVAL_MAX = 6;

/** 对手行动间隔。 */
export const RIVAL_INTERVAL_MIN = 45;
export const RIVAL_INTERVAL_MAX = 75;
