/**
 * 命令的类型定义。命令是纯数据：既能由 UI 直接构造，也能写进存档与回放。
 */

import type { SchemeKind } from './schema/agenda';
import type { PledgeKind } from './schema/pledge';
import type {
  CharacterId,
  CountryId,
  GoodId,
  OrgId,
  OrgStrategy,
  PolicyVector,
  RegionId,
} from './WorldState';

export interface CommandBase {
  /** 命令唯一序号，由 GameEngine 分配；用于幂等与审计。 */
  seq?: number;
  /** 提交者，默认玩家。 */
  actorId?: string;
}

export type Command =
  | (CommandBase & { kind: 'invest'; orgId: OrgId; amount: number })
  | (CommandBase & { kind: 'recruit'; orgId: OrgId; count: number })
  | (CommandBase & { kind: 'set_strategy'; orgId: OrgId; strategy: OrgStrategy })
  | (CommandBase & { kind: 'take_loan'; orgId: OrgId; amount: number })
  | (CommandBase & { kind: 'repay_debt'; orgId: OrgId; amount: number })
  | (CommandBase & { kind: 'buy_asset'; orgId: OrgId; amount: number })
  | (CommandBase & {
      kind: 'open_route';
      orgId: OrgId;
      regionId: RegionId;
      goodId: GoodId;
    })
  | (CommandBase & {
      kind: 'lobby';
      countryId: CountryId;
      policy: keyof PolicyVector;
      delta: number;
    })
  | (CommandBase & {
      kind: 'sign_contract';
      orgId: OrgId;
      contractKind: 'supply' | 'transport' | 'employment' | 'loan';
      counterpartyId: string;
      goodId?: GoodId;
      quantity: number;
      unitPrice: number;
      months: number;
    })
  | (CommandBase & { kind: 'break_contract'; orgId: OrgId; contractId: string })
  | (CommandBase & { kind: 'restructure'; orgId: OrgId })
  | (CommandBase & { kind: 'sell_asset'; orgId: OrgId; amount: number })
  | (CommandBase & {
      kind: 'change_career';
      characterId: CharacterId;
      classId: 'merchant' | 'mercenary' | 'politician';
    })
  | (CommandBase & {
      kind: 'train';
      skill: string;
    })
  /** 对挂起的玩家事件做出抉择；不传 choiceId 表示按效用择优。 */
  | (CommandBase & { kind: 'choose'; choiceId?: string })
  | (CommandBase & { kind: 'end_month' })
  /** P3：回应一条议程（选项里写明要花几天/多少钱）。 */
  | (CommandBase & { kind: 'resolve_agenda'; agendaId: string; optionId: string })
  /** P3：开一个长线计划。 */
  | (CommandBase & { kind: 'start_scheme'; scheme: SchemeKind; regionId: RegionId })
  /** P3：推进一个计划一阶段。 */
  | (CommandBase & { kind: 'advance_scheme'; schemeId: string })
  | (CommandBase & { kind: 'declare_war'; targetCountryId: CountryId })
  | (CommandBase & { kind: 'offer_peace'; targetCountryId: CountryId })
  | (CommandBase & { kind: 'levy_army'; units: number })
  | (CommandBase & { kind: 'march_army'; regionId: RegionId })
  /** 从他人（或未登记份额）手里买入份额，价格按当前估值折算。 */
  | (CommandBase & { kind: 'buy_shares'; orgId: OrgId; share: number })
  /** 把自己持有的份额卖回给最大的能付得起钱的股东，或退回未登记份额。 */
  | (CommandBase & { kind: 'sell_shares'; orgId: OrgId; share: number })
  /** 持股超过现任领袖且达到 34% 时接管字号。 */
  | (CommandBase & { kind: 'claim_leadership'; orgId: OrgId })
  /** 谋求本国公职（分数过线且压过现任者才会成功）。 */
  | (CommandBase & { kind: 'seek_office'; countryId: CountryId; officeId: string })
  | (CommandBase & { kind: 'move'; regionId: RegionId })
  | (CommandBase & {
      kind: 'trade_goods';
      goodId: GoodId;
      units: number;
      targetRegionId?: RegionId;
    })
  | (CommandBase & { kind: 'seek_audience'; characterId: CharacterId })
  | (CommandBase & { kind: 'gift'; characterId: CharacterId; amount: number })
  | (CommandBase & {
      kind: 'gossip';
      scope?: 'character' | 'organization' | 'country' | 'region';
      entityId?: string;
    })
  | (CommandBase & { kind: 'rest' })
  | (CommandBase & { kind: 'deposit'; orgId?: OrgId; amount: number })
  | (CommandBase & { kind: 'withdraw'; orgId?: OrgId; amount: number })
  /** 赴宴：只能在首都使用，换取与统治者/大臣的关系。 */
  | (CommandBase & { kind: 'attend_court' })
  /** 考察市场：在异地花 1 点行动力，30 天内看得见该地实时价格。 */
  | (CommandBase & { kind: 'inspect_market'; regionId: RegionId })
  /** P5：签下一笔承诺/借款；到期可在议程里还、展或违约。 */
  | (CommandBase & {
      kind: 'pledge';
      to: CharacterId;
      pledgeKind: PledgeKind;
      amount: number;
      dueDays: number;
    })
  /* ---- P7：关系三货币、手动婚姻、教养、继承 ---- */
  | (CommandBase & { kind: 'marry'; characterId: CharacterId })
  | (CommandBase & { kind: 'call_favor'; characterId: CharacterId })
  | (CommandBase & {
      kind: 'raise_heir';
      characterId: CharacterId;
      education: 'commerce' | 'politics' | 'military';
    })
  | (CommandBase & { kind: 'designate_heir'; characterId: CharacterId })
  | (CommandBase & {
      kind: 'abdicate';
      heirId: CharacterId;
      successionKind?: 'abdication' | 'testament' | 'adopt' | 'overtake' | 'apprentice' | 'distant';
    });

export type CommandKind = Command['kind'];

export interface CommandResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly summary?: string;
  readonly refs?: readonly { readonly kind: string; readonly id: string }[];
  /** 移动类命令实际消耗的在途天数；UI 可据此推进时间。 */
  readonly travelDays?: number;
  /** 这条命令花掉的天数：引擎已经推进过日历，UI 只用来提示。 */
  readonly days?: number;
}

/** 取出某个 `kind` 对应的命令类型。 */
export type CommandOf<K extends CommandKind> = Extract<Command, { kind: K }>;
