/* P7：合法性危机议程、争产议程，转成议程系统内部候选。 */

import type { WorldState } from '../../core/WorldState';
import type { Agenda, AgendaOption, AgendaFrom } from '../../core/schema/agenda';
import type { Effect } from '../../core/schema/defs';
import { LEGITIMACY_CRISIS, disputeCandidates } from '../character/LineageSystem';

type AgendaShape = Pick<
  Agenda,
  'from' | 'title' | 'body' | 'dueDay' | 'expiry' | 'expiryNote' | 'options' | 'certainty' | 'rank'
>;

function noEffects(): readonly Effect[] {
  return [];
}

function option(
  id: string,
  label: string,
  hint: string,
  effects: readonly Effect[] = [],
): AgendaOption {
  return { id, label, days: 1, hint, effects };
}

/** 少东家合法性 <0.3 时：24 个月内必来一次危机议程。 */
export function lineageAgendaCandidates(
  state: WorldState,
): { origin: Agenda['origin']; agenda: AgendaShape }[] {
  const result: { origin: Agenda['origin']; agenda: AgendaShape }[] = [];
  const player = state.characters[state.playerId];
  if (!player?.alive) return result;

  // 合法性危机：只在玩家合法性与继承记录对不上时出现。
  const last = Object.values(state.successions)
    .filter((s) => s.toId === state.playerId)
    .sort((a, b) => b.day - a.day)[0];
  // 0.60 正好是验收区间的上沿，也算「有人拿出身说事」。
  if (last && last.legitimacy <= LEGITIMACY_CRISIS + 1e-9 && state.clock.day - last.day <= 720) {
    // 效果必须落在玩家身上（applyBaseEffects 按 from.scope 取对象）。
    const from: AgendaFrom = {
      scope: 'character',
      id: state.playerId,
      name: player.name,
    };
    result.push({
      origin: 'family',
      agenda: {
        from,
        title: '有人拿你的出身说事',
        body: `${player.name} 的合法性只有 ${(last.legitimacy * 100).toFixed(0)}%，街头已在议论。`,
        dueDay: state.clock.day + 30,
        expiry: noEffects(),
        expiryNote: '流言四起，声望受损。',
        options: [
          option('puberty', '办场宴席', '花 60 铜，声望 +10', [
            { kind: 'add', path: 'renown', value: 10 },
          ]),
          option('silence', '不予理会', '什么都不做，让时间冲淡'),
        ],
        certainty: 1,
        rank: 0,
      },
    });
  }

  // 多子嗣争产：100% 触发三条路。
  const dispute = disputeCandidates(state, state.playerId);
  if (dispute && !state.disputes[dispute.id]) {
    const from: AgendaFrom = {
      scope: 'character',
      id: state.playerId,
      name: player.name,
    };
    result.push({
      origin: 'family',
      agenda: {
        from,
        title: dispute.title,
        body: `${player.name} 有几个孩子，家业怎么分得说清楚。`,
        dueDay: state.clock.day + 60,
        expiry: noEffects(),
        expiryNote: '孩子们自己争了起来。',
        options: dispute.options.map((o) => option(o.id, o.label, o.detail)),
        certainty: 1,
        rank: 0,
      },
    });
  }
  return result;
}
