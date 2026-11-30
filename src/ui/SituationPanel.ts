/**
 * P3：左栏的「本月处境」。
 *
 * 三个槽位：
 * - 本月处境：桌上 3 条紧急议程，每条给出「还剩几天」和两个按钮（代价写在按钮上）；
 * - 我的计划：正在推进的计划进度条 + 推进按钮；没有满两条时可以在这里开工；
 * - 可做的事：几条随时能做的小事，写明花钱与花几天。
 *
 * 这里不出现「最优解」「建议」之类的话：能做的事都摆出来，选哪条是玩家的事。
 */

import { el } from './dom';
import type { UiDeps } from './context';
import type { Agenda, Scheme, SchemeKind } from '../core/schema/agenda';
import { agendasOf, MAX_SCHEMES, schemeSpec, schemesOf } from '../systems/agenda/AgendaSystem';
import { daysLeftInMonth } from '../systems/character/CommandTime';
import { rivalsOf } from '../systems/rival/RivalSystem';
import {
  defaultIntelTarget,
  entityName,
  intelViews,
  renderValue,
} from '../systems/rival/IntelSystem';
import { healthOutlook, pledgesOf } from '../systems/pledge/PledgeSystem';

const SCHEME_CHOICES: readonly { kind: SchemeKind; label: string }[] = [
  { kind: 'shop', label: '盘间铺子' },
  { kind: 'route', label: '开条商路' },
  { kind: 'school', label: '办学堂' },
];

export class SituationPanel {
  private readonly host: HTMLElement;
  private readonly deps: UiDeps;
  private readonly situation: HTMLElement;
  private readonly plans: HTMLElement;
  private readonly actions: HTMLElement;
  private readonly subtitle: HTMLElement;
  private readonly intel: HTMLElement;
  private readonly safety: HTMLElement;

  constructor(host: HTMLElement, deps: UiDeps) {
    this.host = host;
    this.deps = deps;
    const card = el('section', 'situation');
    card.dataset.panel = 'situation';
    card.setAttribute('aria-label', '本月处境');
    const head = el('div', 'situation__head');
    head.append(el('h2', 'situation__title', '本月处境'));
    this.subtitle = el('p', 'situation__subtitle', '这个月还剩几天');
    head.append(this.subtitle);
    this.situation = el('div', 'situation__list');
    this.plans = el('div', 'situation__plans');
    this.actions = el('div', 'situation__actions');
    this.intel = el('div', 'situation__intel');
    this.safety = el('div', 'situation__safety');
    card.append(head, this.safety, this.situation, this.plans, this.actions, this.intel);
    this.host.append(card);
  }

  render(): void {
    const state = this.deps.state();
    const player = state.characters[state.playerId];
    this.subtitle.textContent = player
      ? `本月还剩 ${daysLeftInMonth(state)} 天 · 现金 ${player.wealth} 铜`
      : '这一局已经没有可做的事了';
    this.renderSafety();
    this.renderSituation();
    this.renderPlans();
    this.renderActions();
    this.renderIntel();
  }

  /** P5：信用、最紧的一笔债、健康归零前的倒计时——把压力摆在明面上。 */
  private renderSafety(): void {
    const state = this.deps.state();
    const player = state.characters[state.playerId];
    this.safety.replaceChildren();
    if (!player) return;
    const rows: string[] = [`信用 ${state.credit}`];
    const due = pledgesOf(state)[0];
    if (due) {
      rows.push(
        `欠${state.characters[due.to]?.name ?? due.to}的${due.note}，剩 ${Math.max(0, due.dueDay - state.clock.day)} 天`,
      );
    }
    const outlook = healthOutlook(state);
    if (outlook) rows.push(outlook);
    this.safety.append(el('p', 'situation__safety-line', rows.join(' · ')));
  }

  /** P4：对手与情报（确信度 0 区间 / 2 精确）；打听按钮直接作用于指定对象。 */
  private renderIntel(): void {
    const state = this.deps.state();
    this.intel.replaceChildren(el('h3', 'situation__subtitle', '谁在盯着你 · 你知道多少'));
    const rivals = rivalsOf(state).slice(0, 3);
    const list = el('div', 'intel__list');
    for (const rival of rivals) {
      const actor = state.characters[rival.characterId];
      if (!actor?.alive) continue;
      const row = el('div', 'intel__row');
      row.append(
        el('span', 'intel__name', actor.name),
        el(
          'span',
          'intel__detail',
          `图谋进度 ${Math.round(rival.progress * 100)}% · ${rival.victories > 0 ? '得手过' : '还没得手'}`,
        ),
      );
      list.append(row);
    }
    this.intel.append(list);

    const views = intelViews(state).slice(0, 3);
    const known = el('div', 'intel__list');
    if (views.length === 0) {
      known.append(
        el('p', 'situation__quiet', '还没有摸清谁的底细。花钱打听，消息会从传闻变成确证。'),
      );
    }
    for (const view of views) {
      const row = el('div', 'intel__row');
      row.append(
        el('span', 'intel__name', view.name),
        el('span', 'intel__detail', `${renderValue(100, view.certainty)} · ${view.note}`),
      );
      known.append(row);
    }
    this.intel.append(known);

    const target = defaultIntelTarget(state);
    const button = el(
      'button',
      'btn btn--small',
      `打听 ${entityName(state, target.scope, target.entityId)}`,
    );
    button.type = 'button';
    button.title = '3 天 · 20 铜 · 1 点行动力';
    button.addEventListener('click', () => {
      this.deps.dispatch({ kind: 'gossip', scope: target.scope, entityId: target.entityId });
      this.deps.refresh();
    });
    this.intel.append(button);
  }

  private renderSituation(): void {
    const state = this.deps.state();
    this.situation.replaceChildren();
    const urgent = agendasOf(state)
      .filter((agenda) => agenda.rank === 0)
      .slice(0, 3);
    if (urgent.length === 0) {
      this.situation.append(el('p', 'situation__quiet', '桌上没有非做不可的事。'));
      return;
    }
    for (const agenda of urgent) this.situation.append(this.agendaItem(agenda));
  }

  private agendaItem(agenda: Agenda): HTMLElement {
    const item = el('article', 'agenda');
    const line = el('div', 'agenda__line');
    const title = el('strong', 'agenda__title', agenda.title);
    title.title = agenda.body;
    const left = daysLeft(agenda, this.deps.state().clock.day);
    const days = el('span', left !== null && left <= 5 ? 'agenda__days is-urgent' : 'agenda__days');
    days.textContent = left === null ? '无期限' : left > 0 ? `还剩 ${left} 天` : '今天到期';
    line.append(title, days);
    item.append(line);
    item.append(el('p', 'agenda__from', `${agenda.from.name} · ${agenda.body}`));
    const options = el('div', 'agenda__options');
    for (const option of agenda.options) {
      const label = option.cost ? `${option.label} · ${option.cost} 铜` : option.label;
      const button = el('button', 'btn btn--small agenda__option', `${label}（${option.days} 天）`);
      button.type = 'button';
      button.title = option.hint;
      button.addEventListener('click', () => {
        const result = this.deps.dispatch({
          kind: 'resolve_agenda',
          agendaId: agenda.id,
          optionId: option.id,
        });
        if (!result.ok) this.deps.notify(result.error ?? '这条议程现在做不了', 'info');
        this.deps.refresh();
      });
      options.append(button);
    }
    item.append(options);
    return item;
  }

  private renderPlans(): void {
    const state = this.deps.state();
    this.plans.replaceChildren();
    const title = el('h3', 'situation__subtitle', '我的计划');
    this.plans.append(title);
    const schemes = schemesOf(state);
    const active = schemes.filter((scheme) => scheme.stage < scheme.stages);
    if (schemes.length === 0) {
      this.plans.append(
        el('p', 'situation__quiet', '还没开计划。手上有余钱时，可以挑一件慢慢做。'),
      );
    }
    for (const scheme of schemes) this.plans.append(this.schemeItem(scheme));
    if (active.length < MAX_SCHEMES) {
      const row = el('div', 'situation__new');
      for (const choice of SCHEME_CHOICES) {
        const spec = schemeSpec(choice.kind);
        const button = el('button', 'btn btn--small', `${choice.label}（${spec.stages} 段）`);
        button.type = 'button';
        button.title = `每阶段 ${spec.cash} 铜、${spec.days} 天`;
        button.addEventListener('click', () => {
          const result = this.deps.dispatch({
            kind: 'start_scheme',
            scheme: choice.kind,
            regionId:
              this.deps.state().characters[this.deps.state().playerId]?.location.regionId ?? '',
          });
          if (!result.ok) this.deps.notify(result.error ?? '这个计划开不了', 'info');
          this.deps.refresh();
        });
        row.append(button);
      }
      this.plans.append(row);
    }
  }

  private schemeItem(scheme: Scheme): HTMLElement {
    const item = el('div', 'plan');
    const head = el('div', 'plan__head');
    const spec = schemeSpec(scheme.kind);
    head.append(el('span', 'plan__name', spec.label));
    head.append(el('span', 'plan__stage', `${scheme.stage}/${scheme.stages}`));
    item.append(head);
    const bar = el('div', 'plan__bar');
    const fill = el('div', 'plan__fill');
    fill.style.width = `${Math.round((scheme.stage / scheme.stages) * 100)}%`;
    bar.append(fill);
    item.append(bar);
    if (scheme.stage < scheme.stages) {
      const button = el(
        'button',
        'btn btn--small',
        `推进（${scheme.costPerStage.cash} 铜 · ${scheme.costPerStage.days} 天）`,
      );
      button.type = 'button';
      button.addEventListener('click', () => {
        const result = this.deps.dispatch({ kind: 'advance_scheme', schemeId: scheme.id });
        if (!result.ok) this.deps.notify(result.error ?? '这一步推不动', 'info');
        this.deps.refresh();
      });
      item.append(button);
    } else {
      item.append(el('p', 'plan__done', spec.note));
    }
    return item;
  }

  private renderActions(): void {
    const state = this.deps.state();
    const player = state.characters[state.playerId];
    this.actions.replaceChildren(el('h3', 'situation__subtitle', '可做的事'));
    if (!player) return;
    const items: readonly { label: string; cost: string; command: () => void }[] = [
      {
        label: '休息几天',
        cost: '7 天 · 健康 +',
        command: () => {
          this.deps.dispatch({ kind: 'rest' });
          this.deps.refresh();
        },
      },
      {
        label: '打听风声',
        cost: '3 天 · 1 点行动力',
        command: () => {
          this.deps.dispatch({ kind: 'gossip' });
          this.deps.refresh();
        },
      },
    ];
    const list = el('div', 'situation__quick');
    for (const item of items) {
      const button = el('button', 'btn btn--small', item.label);
      button.type = 'button';
      button.title = item.cost;
      button.addEventListener('click', item.command);
      list.append(button);
    }
    this.actions.append(list);
  }
}

function daysLeft(agenda: Agenda, day: number): number | null {
  return agenda.dueDay === null ? null : agenda.dueDay - day;
}
