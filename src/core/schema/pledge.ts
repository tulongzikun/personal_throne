/**
 * P5：承诺、债务与信用。
 *
 * 承诺把「未来的自己」变成债主：签下时拿到好处，到期要还。
 * 还不上不是凭空扣钱——债主上门、信用下跌、资产被查封，
 * 而玩家总有至少两条化解的路（还钱 / 展期 / 违约）。
 */

import type { CharacterId } from '../WorldState';

export type PledgeKind = 'loan' | 'promise' | 'duty' | 'levy' | 'marriage';

export interface Pledge {
  readonly id: string;
  readonly kind: PledgeKind;
  /** 债主（或许诺对象）的人物 id。 */
  readonly to: CharacterId;
  readonly amount: number;
  readonly openedDay: number;
  readonly dueDay: number;
  /** 是否已经展期（只能展一次）。 */
  readonly extended: boolean;
  readonly note: string;
}

/** 玩家信用 0–100：低于 30 时钱庄拒贷、商人要现款。 */
export const CREDIT_DEFAULT_THRESHOLD = 30;
export const CREDIT_ON_FULFIL = 3;
export const CREDIT_ON_DEFAULT = -15;
export const CREDIT_ON_EXTEND = -5;

/** 负债宽限期：连续 90 天身家为负，债主上门。 */
export const DEBT_GRACE_DAYS = 90;
/** 到期前多少天开始制造紧急议程。 */
export const PLEDGE_URGENT_WINDOW = 7;

export const PLEDGE_KIND_LABEL: Record<PledgeKind, string> = {
  loan: '借钱',
  promise: '许诺',
  duty: '差事',
  levy: '摊派',
  marriage: '婚约',
};
