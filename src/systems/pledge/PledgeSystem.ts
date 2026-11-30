/**
 * P5：承诺、信用与三条失败线。
 *
 * 承诺到期前 7 天自动生成紧急议程，给玩家两条以上的化解路径：
 * 还钱（履约 +3 信用）、展期（花一笔钱，-5 信用）、违约（-15 信用 + 查封资产）。
 * 身家转负连续 90 天触发债主上门；健康归零走「重病」议程而不是直接死亡；
 * 45 岁前不进死亡判定、任何致死路径前都先写一条预警历史。
 */

import type { Random } from '../../core/Random';
import type { WorldState, CharacterId } from '../../core/WorldState';
import { sortedIds } from '../../core/WorldState';
import type { Agenda, AgendaOption } from '../../core/schema/agenda';
import type { AgendaFrom } from '../../core/schema/agenda';
import type { Pledge, PledgeKind } from '../../core/schema/pledge';
import {
  CREDIT_DEFAULT_THRESHOLD,
  CREDIT_ON_DEFAULT,
  CREDIT_ON_EXTEND,
  CREDIT_ON_FULFIL,
  DEBT_GRACE_DAYS,
  PLEDGE_KIND_LABEL,
  PLEDGE_URGENT_WINDOW,
} from '../../core/schema/pledge';

/** 信用钳制在 0–100。 */
export function clampCredit(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function changeCredit(state: WorldState, delta: number): number {
  state.credit = clampCredit(state.credit + delta);
  return state.credit;
}

/** 钱庄是否愿意放贷/赊账：信用 < 30 时拒绝。 */
export function canBorrow(state: WorldState): boolean {
  return state.credit >= CREDIT_DEFAULT_THRESHOLD;
}

/** 玩家的全部承诺（未结清），期限近的在前。 */
export function pledgesOf(state: WorldState): Pledge[] {
  return Object.values(state.pledges).sort(
    (a, b) => a.dueDay - b.dueDay || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export interface PledgeCreation {
  readonly ok: boolean;
  readonly pledge?: Pledge;
  readonly error?: string;
}

/** 签下一笔承诺：借方立刻拿到钱，到期要还 amount + 利息。 */
export function createPledge(
  state: WorldState,
  to: CharacterId,
  kind: PledgeKind,
  amount: number,
  dueDays: number,
): PledgeCreation {
  const player = state.characters[state.playerId];
  const creditor = state.characters[to];
  if (!player?.alive) return { ok: false, error: '你已经不在人世' };
  if (!creditor?.alive) return { ok: false, error: '对方不在了' };
  if (!Number.isFinite(amount) || amount < 10 || amount > 100000) {
    return { ok: false, error: '金额必须是 10–100000 之间的数字' };
  }
  if (!Number.isFinite(dueDays) || dueDays < 30 || dueDays > 360) {
    return { ok: false, error: '期限必须是 30–360 天' };
  }
  if (kind === 'loan' && !canBorrow(state)) {
    return {
      ok: false,
      error: `信用只有 ${state.credit}，钱庄不肯放贷（低于 ${CREDIT_DEFAULT_THRESHOLD}）`,
    };
  }
  // 借贷：钱从债权人转进玩家钱袋；其它承诺不产生现金流动。
  if (kind === 'loan') {
    creditor.wealth = Math.max(0, creditor.wealth - amount);
    player.wealth += amount;
  }
  state.pledgeSeq += 1;
  const pledge: Pledge = {
    id: `pledge_${state.pledgeSeq}`,
    kind,
    to,
    amount,
    openedDay: state.clock.day,
    dueDay: state.clock.day + Math.round(dueDays),
    extended: false,
    note: `${PLEDGE_KIND_LABEL[kind]} ${amount} 铜`,
  };
  state.pledges[pledge.id] = pledge;
  return { ok: true, pledge };
}

export type PledgeResolve = 'fulfil' | 'extend' | 'default';

export interface PledgeOutcome {
  readonly ok: boolean;
  readonly summary: string;
  readonly deltaCredit: number;
}

/** 结清一笔承诺。履约还本、展期只付利息、违约查封资产并扣信用。 */
export function resolvePledge(
  state: WorldState,
  pledgeId: string,
  how: PledgeResolve,
): PledgeOutcome {
  const pledge = state.pledges[pledgeId];
  if (!pledge) return { ok: false, summary: '这笔账已经不在了', deltaCredit: 0 };
  const player = state.characters[state.playerId];
  const creditor = state.characters[pledge.to];
  if (!player?.alive) return { ok: false, summary: '你已经不在人世', deltaCredit: 0 };

  let deltaCredit: number;
  let summary: string;
  if (how === 'fulfil') {
    const due = Math.round(pledge.amount * 1.1);
    if (player.wealth < due) {
      return {
        ok: false,
        summary: `连本带利要 ${due} 铜，你只有 ${player.wealth}`,
        deltaCredit: 0,
      };
    }
    player.wealth -= due;
    if (creditor) creditor.wealth += due;
    delete state.pledges[pledgeId];
    state.stats.pledgesFulfilled += 1;
    deltaCredit = CREDIT_ON_FULFIL;
    summary = `还清了${pledge.note}，信用 +${CREDIT_ON_FULFIL}`;
  } else if (how === 'extend') {
    if (pledge.extended) {
      return { ok: false, summary: '这笔账已经展期过一次，不能再拖了', deltaCredit: 0 };
    }
    const fee = Math.max(10, Math.round(pledge.amount * 0.15));
    if (player.wealth < fee) {
      return { ok: false, summary: `展期要 ${fee} 铜，你只有 ${player.wealth}`, deltaCredit: 0 };
    }
    player.wealth -= fee;
    if (creditor) creditor.wealth += fee;
    state.pledges[pledgeId] = {
      ...pledge,
      extended: true,
      dueDay: state.clock.day + 90,
      amount: Math.round(pledge.amount * 1.15),
    };
    state.stats.pledgesExtended += 1;
    deltaCredit = CREDIT_ON_EXTEND;
    summary = `付了 ${fee} 铜把${pledge.note}展到 90 天后，信用 ${CREDIT_ON_EXTEND}`;
  } else {
    // 违约：查封玩家名下三分之一现金，信用重挫，债主拿到剩下的零头。
    const seized = Math.round(Math.max(0, player.wealth) / 3);
    player.wealth = Math.max(0, player.wealth - seized);
    if (creditor) creditor.wealth += seized;
    delete state.pledges[pledgeId];
    state.stats.pledgesDefaulted += 1;
    deltaCredit = CREDIT_ON_DEFAULT;
    summary = `${pledge.note}违约：查封 ${seized} 铜，信用 ${CREDIT_ON_DEFAULT}`;
  }
  changeCredit(state, deltaCredit);
  return { ok: true, summary, deltaCredit };
}

/** 债主选项的紧急议程：到期前 7 天自动上桌。 */
export function pledgeCandidates(
  state: WorldState,
): { agenda: Omit<Agenda, 'id' | 'openedDay'> }[] {
  const day = state.clock.day;
  const result: { agenda: Omit<Agenda, 'id' | 'openedDay'> }[] = [];
  for (const pledge of pledgesOf(state)) {
    const left = pledge.dueDay - day;
    if (left > PLEDGE_URGENT_WINDOW) break;
    const creditor = state.characters[pledge.to];
    const from: AgendaFrom = {
      scope: 'character',
      id: pledge.to,
      name: creditor?.name ?? pledge.to,
    };
    const due = Math.round(pledge.amount * 1.1);
    const extendFee = Math.max(10, Math.round(pledge.amount * 0.15));
    const options: AgendaOption[] = [
      {
        id: 'fulfil',
        label: `还清 ${due} 铜`,
        days: 1,
        hint: `还清${pledge.note}，信用 +${CREDIT_ON_FULFIL}`,
        effects: [],
      },
    ];
    if (!pledge.extended) {
      options.push({
        id: 'extend',
        label: `付 ${extendFee} 铜展期 90 天`,
        days: 1,
        hint: `信用 ${CREDIT_ON_EXTEND}，金额涨到 ${Math.round(pledge.amount * 1.15)}`,
        effects: [],
      });
    }
    options.push({
      id: 'default',
      label: '认了这笔违约',
      days: 0,
      hint: `查封三分之一现金，信用 ${CREDIT_ON_DEFAULT}`,
      effects: [],
    });
    result.push({
      agenda: {
        origin: 'pledge',
        from,
        title: `${from.name}来收${PLEDGE_KIND_LABEL[pledge.kind]}了`,
        body: `${pledge.note}还有 ${Math.max(0, left)} 天到期。${from.name}已经派人来问了：还、拖、还是赖？`,
        dueDay: pledge.dueDay,
        expiry: [],
        expiryNote: `${from.name}按违约处理了这笔账`,
        options,
        certainty: 2,
        rank: 0,
      },
    });
  }
  return result;
}

/** 到期未处理：自动违约，避免承诺永远悬在桌上。 */
export function expirePledges(state: WorldState): { pledge: Pledge; outcome: PledgeOutcome }[] {
  const day = state.clock.day;
  const expired: { pledge: Pledge; outcome: PledgeOutcome }[] = [];
  for (const pledge of pledgesOf(state)) {
    if (pledge.dueDay > day) continue;
    const outcome = resolvePledge(state, pledge.id, 'default');
    expired.push({ pledge, outcome });
  }
  return expired;
}

/**
 * 身家转负连续 90 天：债主上门，信用崩一档，追债承诺到期提前。
 * 返回 true 表示本日刚触发（供引擎写历史）。
 */
export function settleDebtPressure(state: WorldState, day: number): boolean {
  const player = state.characters[state.playerId];
  if (!player?.alive) return false;
  if (player.wealth >= 0) {
    state.debtSinceDay = 0;
    return false;
  }
  if (state.debtSinceDay === 0) {
    state.debtSinceDay = day;
    return false;
  }
  if (day - state.debtSinceDay < DEBT_GRACE_DAYS) return false;
  // 触发一次后重置计时，避免天天扣信用。
  state.debtSinceDay = day;
  changeCredit(state, -10);
  // 把最紧的一笔债务提前到 7 天后，制造真实压力。
  const debt = pledgesOf(state)[0];
  if (debt) {
    state.pledges[debt.id] = { ...debt, dueDay: day + 7 };
  }
  return true;
}

/** 健康预警：健康 < 25 时给出「还有约 N 个月」的估算。 */
export function healthOutlook(state: WorldState): string | null {
  const player = state.characters[state.playerId];
  if (!player?.alive || player.health >= 25) return null;
  // 每点健康约撑 3 天，向上取整到月。
  const months = Math.max(1, Math.ceil((player.health * 3) / 30));
  return `健康只有 ${player.health}，照这样下去大约还有 ${months} 个月；休养或延医能拖长一些。`;
}

/**
 * 健康归零走「重病」议程而不是直接死亡；养病/延医可挽回。
 * 45 岁前 mortalityRisk 为 0，这里也不触发致死。
 */
export function criticalHealthCandidates(
  state: WorldState,
): { agenda: Omit<Agenda, 'id' | 'openedDay'> }[] {
  const player = state.characters[state.playerId];
  if (!player?.alive || player.health > 0 || player.age < 45) return [];
  const from: AgendaFrom = { scope: 'character', id: player.id, name: player.name };
  return [
    {
      agenda: {
        origin: 'health',
        from,
        title: '你病倒了',
        body: `健康归零。还有两条路：请医延治（花钱赌一把），或躺下去听天由命。`,
        dueDay: state.clock.day + 20,
        expiry: [],
        expiryNote: '病拖了下去',
        certainty: 2,
        rank: 0,
        options: [
          {
            id: 'doctor',
            label: '请医延治（80 铜）',
            days: 10,
            cost: 80,
            hint: '赌洞察：成功健康回到 30，失败仍重病',
            check: { attribute: 'perception', difficulty: 11 },
            effects: [{ kind: 'add', path: 'health', value: 30 }],
            failureEffects: [],
          },
          {
            id: 'recuperate',
            label: '慢慢养病（30 天）',
            days: 30,
            hint: '不花钱，健康回到 20',
            effects: [{ kind: 'set', path: 'health', value: 20 }],
          },
        ],
      },
    },
  ];
}

/**
 * 任何致死路径之前的预警：每年年初为所有 45 岁以上在世者写一条身体近况。
 * 必须是确定性的——致死是概率事件，预警不能也靠掷骰，否则会出现「死得猝不及防」。
 * 年初写、年末才可能死，保证「预警早于死亡」在时间上严格成立。
 */
export interface DeathWarning {
  readonly id: string;
  readonly summary: string;
}

export function warnBeforeDeath(state: WorldState, rng: Random): DeathWarning[] {
  void rng; // 预警是确定性的；保留参数以统一引擎侧的调用形态。
  const warnings: DeathWarning[] = [];
  for (const id of sortedIds(state.characters)) {
    const character = state.characters[id];
    // 年末才 +1 岁并判定死亡：年初 44 岁的人年末正好 45 岁，也要先写预警。
    if (!character?.alive || character.age < 44) continue;
    const age = Math.floor(character.age);
    const risk = Math.min(0.5, Math.pow(1.09, Math.max(0, age - 45)) / 200);
    warnings.push({
      id,
      summary: `${character.name}的身体一年不如一年（${age} 岁，风险约 ${Math.round(risk * 100)}%），该安排后事了。`,
    });
  }
  return warnings;
}
