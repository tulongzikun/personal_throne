/* P3：议程（世界摆在玩家面前的事）与计划（玩家自己排的长线工程）。 */

import type { ChoiceCheck, Effect, EventDef } from './defs';
import type { EntityId } from './ids';

/** 议程从哪来；决定过期时世界往哪走一步。 */
export type AgendaOrigin =
  'debt' | 'pledge' | 'health' | 'rival' | 'office' | 'family' | 'ambition' | 'world';

/** 一条议程给出的选项：耗时、代价、收益都写成事实，不写推荐。 */
export interface AgendaOption {
  readonly id: string;
  /** ≤12 字。 */
  readonly label: string;
  /** 要花掉几天（P2 的时间预算）。 */
  readonly days: number;
  /** 要不要花行动力（注意力）。 */
  readonly ap?: number;
  /** 要从自己钱袋里出多少铜币。 */
  readonly cost?: number;
  /** 需要掷骰时看哪个属性、门槛多少。 */
  readonly check?: ChoiceCheck;
  /** 代价与收益的事实描述，例如「出 60 铜，地区安定 +0.04」。 */
  readonly hint: string;
  readonly effects: readonly Effect[];
  readonly failureEffects?: readonly Effect[];
}

export interface AgendaFrom {
  readonly scope: EventDef['scope'];
  readonly id: EntityId;
  readonly name: string;
}

export interface Agenda {
  readonly id: string;
  readonly origin: AgendaOrigin;
  /** 谁在等：人物 / 组织 / 国家 / 地区。 */
  readonly from: AgendaFrom;
  /** ≤16 字。 */
  readonly title: string;
  /** ≤60 字，必须含专名与「要什么」。 */
  readonly body: string;
  readonly openedDay: number;
  /** 期限；`null` 表示背景议程，没有到期这一说。 */
  readonly dueDay: number | null;
  /** 过期时落在实体上的后果（不是简单扣钱）。 */
  readonly expiry: readonly Effect[];
  /** 过期后世界发生什么，写给人看。 */
  readonly expiryNote: string;
  readonly options: readonly AgendaOption[];
  /** 情报确信度：0 传闻 / 1 听说 / 2 确证。 */
  readonly certainty: 0 | 1 | 2;
  /** 0 紧急 / 1 背景。 */
  readonly rank: 0 | 1;
}

export type SchemeKind = 'route' | 'shop' | 'mill' | 'school' | 'guard' | 'faction' | 'alliance';

export interface Scheme {
  readonly id: string;
  readonly kind: SchemeKind;
  readonly regionId: string;
  /** 已完成阶段数。 */
  stage: number;
  /** 总阶段数 3–6。 */
  readonly stages: number;
  /** 每阶段代价。 */
  readonly costPerStage: { readonly days: number; readonly cash: number };
  /** 已投入的铜币。 */
  invested: number;
  /** 被对手盯上的程度 0–1（P4 会写）。 */
  contested: number;
  /** 被打断的次数。 */
  interrupted: number;
}
