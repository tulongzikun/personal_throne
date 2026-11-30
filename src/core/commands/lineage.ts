/* P7：手动婚姻、人情调用、教养、立嗣、生前交班的命令实现。 */

import { fail } from '../commandHelpers';
import type { CommandResult, CommandOf } from '../commandTypes';
import type { WorldState } from '../WorldState';
import {
  callFavor,
  designateHeir,
  marry,
  performSuccession,
  raiseHeir,
} from '../../systems/character/LineageSystem';
import type { SuccessionKind } from '../schema/lineage';

type Marry = CommandOf<'marry'>;
type CallFavor = CommandOf<'call_favor'>;
type RaiseHeir = CommandOf<'raise_heir'>;
type Designate = CommandOf<'designate_heir'>;
type Abdicate = CommandOf<'abdicate'>;

export function marryCmd(state: WorldState, command: Marry): CommandResult {
  const actor = state.playerId;
  const result = marry(state, actor, command.characterId);
  if (!result.ok) return fail(result.reason ?? '这门婚事办不成');
  const other = state.characters[command.characterId];
  const terms: string[] = [];
  if (result.price) terms.push(`聘礼 ${result.price} 铜`);
  if (result.dowry) terms.push(`嫁妆 ${result.dowry} 铜`);
  return {
    ok: true,
    summary: `你与${other?.name ?? '那人'}成了亲${terms.length > 0 ? `（${terms.join('，')}）` : ''}`,
    refs: [
      { kind: 'character', id: actor },
      { kind: 'character', id: command.characterId },
    ],
  };
}

export function callFavorCmd(state: WorldState, command: CallFavor): CommandResult {
  const result = callFavor(state, state.playerId, command.characterId);
  if (!result.ok) return fail(result.reason ?? '人情调用失败');
  const other = state.characters[command.characterId];
  return {
    ok: true,
    summary: `你请${other?.name ?? '那人'}帮了个忙（人情 −1）`,
    refs: [{ kind: 'character', id: command.characterId }],
  };
}

export function raiseHeirCmd(state: WorldState, command: RaiseHeir): CommandResult {
  const result = raiseHeir(
    state,
    state.playerId,
    command.characterId,
    command.education,
    state.clock.day,
  );
  if (!result.ok) return fail(result.reason ?? '教养失败');
  const child = state.characters[command.characterId];
  return {
    ok: true,
    summary: `你开始教${child?.name ?? '孩子'}学${command.education === 'commerce' ? '经商' : command.education === 'politics' ? '政务' : '武艺'}`,
    refs: [{ kind: 'character', id: command.characterId }],
  };
}

export function designateHeirCmd(state: WorldState, command: Designate): CommandResult {
  const result = designateHeir(state, state.playerId, command.characterId);
  if (!result.ok) return fail(result.reason ?? '指定失败');
  const heir = state.characters[command.characterId];
  return {
    ok: true,
    summary: `你指定${heir?.name ?? '那人'}为继承人`,
    refs: [{ kind: 'character', id: command.characterId }],
  };
}

export function abdicateCmd(state: WorldState, command: Abdicate): CommandResult {
  const kind: SuccessionKind = command.successionKind ?? 'abdication';
  const from = state.playerId;
  const heir = state.characters[command.heirId];
  if (!heir?.alive) return fail('继承人已经不在人世');
  // 交班后玩家换成继承者，游戏继续（少东家结局的入口）。
  const record = performSuccession(state, from, command.heirId, kind, state.clock.day);
  // 少东家接手：玩家视角切换到继承人，游戏继续。
  state.playerId = command.heirId;
  return {
    ok: true,
    summary: `你把家业交给了${heir.name}（${record.note}）`,
    refs: [
      { kind: 'character', id: from },
      { kind: 'character', id: command.heirId },
    ],
  };
}
