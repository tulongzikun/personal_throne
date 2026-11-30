/**
 * P3 议程与计划命令：把「回应议程」「开工计划」「推进计划」接到命令总线上。
 * 时间由引擎按返回的 `days` 推进；这里只做校验、扣钱、落效果。
 */

import type { CommandOf, CommandResult } from '../commandTypes';
import type { WorldContent, WorldState } from '../WorldState';
import { fail } from '../commandHelpers';
import { Random } from '../Random';
import { advanceScheme, resolveAgendaOption, startScheme } from '../../systems/agenda/AgendaSystem';

export function resolveAgenda(
  state: WorldState,
  command: CommandOf<'resolve_agenda'>,
  content: WorldContent,
): CommandResult {
  const rng = new Random(`${state.meta.seed}:agenda:${state.clock.day}:resolve`);
  const outcome = resolveAgendaOption(state, content, command.agendaId, command.optionId, rng);
  if (!outcome.ok) return fail(outcome.error ?? '这条议程做不了');
  return {
    ok: true,
    summary: outcome.summary ?? '你处理了一件事',
    refs: [{ kind: 'character', id: state.playerId }],
    days: outcome.days ?? 0,
  };
}

export function startSchemeCmd(
  state: WorldState,
  command: CommandOf<'start_scheme'>,
): CommandResult {
  const outcome = startScheme(state, command.scheme, command.regionId);
  if (!outcome.ok) return fail(outcome.error ?? '开不了这个计划');
  return {
    ok: true,
    summary: outcome.summary ?? '你开了一个计划',
    refs: [{ kind: 'character', id: state.playerId }],
    days: 0,
  };
}

export function advanceSchemeCmd(
  state: WorldState,
  command: CommandOf<'advance_scheme'>,
): CommandResult {
  const outcome = advanceScheme(state, command.schemeId);
  if (!outcome.ok) return fail(outcome.error ?? '这个计划推不动');
  return {
    ok: true,
    summary: outcome.summary ?? '计划推进了一阶段',
    refs: [{ kind: 'character', id: state.playerId }],
    days: outcome.days ?? 0,
  };
}
