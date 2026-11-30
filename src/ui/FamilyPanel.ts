/** 家族面板（P7）：三货币、婚姻、教养、立嗣、债务与仇敌，全在一页里能核对。 */

import type { UiDeps } from './context';
import { clear, el } from './dom';
import type { FamilyLedger } from '../core/schema/lineage';

const EDUCATION_LABELS: readonly { id: 'commerce' | 'politics' | 'military'; label: string }[] = [
  { id: 'commerce', label: '学经商' },
  { id: 'politics', label: '学政务' },
  { id: 'military', label: '学武艺' },
];

export class FamilyPanel {
  private readonly host: HTMLElement;
  private readonly deps: UiDeps;
  /** 传位要点两次：第一次只是把按钮变红，避免误触断送一局。 */
  private abdicateArmed = false;

  constructor(host: HTMLElement, deps: UiDeps) {
    this.host = host;
    this.deps = deps;
    this.render();
  }

  update(): void {
    this.render();
  }

  private render(): void {
    const ledger = this.deps.family?.() ?? null;
    clear(this.host);
    if (!ledger) {
      this.host.append(el('p', 'empty', '家族数据缺失。'));
      return;
    }
    this.host.append(this.head(ledger), this.coins(ledger), this.kin(ledger), this.lists(ledger));
  }

  private head(ledger: FamilyLedger): HTMLElement {
    const head = el('div', 'detail-head');
    const title = el('div');
    title.append(
      el('h2', 'detail-head__title', ledger.familyName),
      el(
        'p',
        'detail-head__meta',
        `声望 ${Math.round(ledger.prestige)} · ${ledger.members} 人 · 子女 ${ledger.children}`,
      ),
    );
    head.append(
      title,
      el(
        'span',
        `badge ${ledger.heirCollateral ? 'badge--warn' : 'badge--gold'}`,
        ledger.heirCollateral ? '旁支' : '直系',
      ),
    );
    return head;
  }

  private coins(ledger: FamilyLedger): HTMLElement {
    const grid = el('div', 'family-coins');
    const item = (label: string, value: string, hint: string): HTMLElement => {
      const box = el('div', 'family-coin');
      box.append(
        el('span', 'family-coin__label', label),
        el('strong', 'family-coin__value', value),
      );
      box.title = hint;
      return box;
    };
    grid.append(
      item('个人声望', `${Math.round(ledger.renown)}/100`, '公开行为累积；不随继承转移。'),
      item('人情', `${ledger.favor}/5`, '送礼攒下，调用一次 −1，对方关系 −5。'),
      item('信用', `${Math.round(ledger.credit)}`, '借贷与承诺的底子。'),
      item('合法性', `${Math.round(ledger.legitimacy * 100)}%`, '低于 60% 会有人拿出身说事。'),
    );
    return grid;
  }

  private kin(ledger: FamilyLedger): HTMLElement {
    const block = el('section', 'family-block');
    block.append(el('h3', 'family-block__title', '家里的人'));
    const rows: [string, string][] = [
      ['配偶', ledger.spouseName ?? '还没成亲（成亲要你亲自点头）'],
      ['子女', ledger.children > 0 ? `${ledger.children} 个` : '还没有子女'],
      ['继承人', ledger.heirName ?? '没有可继承的人'],
    ];
    for (const [key, value] of rows) {
      const row = el('div', 'family-row');
      row.append(el('span', 'family-row__key', key), el('span', 'family-row__value', value));
      block.append(row);
    }
    block.append(this.marriage(ledger), this.heirActions(ledger));
    return block;
  }

  private marriage(ledger: FamilyLedger): HTMLElement {
    const wrap = el('div', 'family-actions');
    if (ledger.spouseName) return wrap;
    const candidates = this.deps.marriageCandidates?.() ?? [];
    if (candidates.length === 0) {
      wrap.append(el('p', 'family-hint', '眼下没有门当户对、又能成亲的人。'));
      return wrap;
    }
    wrap.append(el('p', 'family-hint', '议亲（成了要付聘礼，或收下嫁妆）：'));
    for (const candidate of candidates) {
      const cost = candidate.price > 0 ? `${candidate.price} 铜` : `嫁妆 ${candidate.dowry} 铜`;
      const button = el(
        'button',
        'btn btn--small',
        `${candidate.name}（${candidate.age} 岁 · ${cost}）`,
      ) as HTMLButtonElement;
      button.type = 'button';
      button.title = candidate.note;
      button.addEventListener('click', () => {
        const result = this.deps.dispatch({ kind: 'marry', characterId: candidate.id });
        this.deps.notify(
          result.summary ?? result.error ?? (result.ok ? '成了亲' : '这门亲事没成'),
          result.ok ? 'ok' : 'error',
        );
        this.deps.refresh();
      });
      wrap.append(button);
    }
    return wrap;
  }

  private heirActions(ledger: FamilyLedger): HTMLElement {
    const wrap = el('div', 'family-actions');
    const kids = this.deps.children?.() ?? [];
    if (kids.length > 0) {
      wrap.append(el('p', 'family-hint', '教养（每次 1 点人情，5 年一次，最多 3 次）：'));
      for (const childId of kids.slice(0, 3)) {
        const child = this.deps.state().characters[childId];
        if (!child) continue;
        const row = el('div', 'family-child');
        row.append(el('span', 'family-row__value', `${child.name}（${child.age} 岁）`));
        for (const option of EDUCATION_LABELS) {
          const button = el('button', 'btn btn--small', option.label) as HTMLButtonElement;
          button.type = 'button';
          button.addEventListener('click', () => {
            const result = this.deps.dispatch({
              kind: 'raise_heir',
              characterId: childId,
              education: option.id,
            });
            this.deps.notify(
              result.summary ?? result.error ?? '教不了',
              result.ok ? 'ok' : 'error',
            );
            this.deps.refresh();
          });
          row.append(button);
        }
        const designate = el(
          'button',
          'btn btn--small btn--gold',
          '立为继承人',
        ) as HTMLButtonElement;
        designate.type = 'button';
        designate.addEventListener('click', () => {
          const result = this.deps.dispatch({ kind: 'designate_heir', characterId: childId });
          this.deps.notify(
            result.summary ?? result.error ?? '指定失败',
            result.ok ? 'ok' : 'error',
          );
          this.deps.refresh();
        });
        row.append(designate);
        wrap.append(row);
      }
    }
    const heirs = this.deps.successionHeirs?.() ?? [];
    const heirId = heirs[0];
    if (heirId && ledger.heirName) {
      wrap.append(
        el('p', 'family-hint', `传位给 ${ledger.heirName} 之后，你就以他的身份继续，旧人退场。`),
      );
      const button = el(
        'button',
        'btn',
        this.abdicateArmed ? '再点一次：交出这家' : '传位',
      ) as HTMLButtonElement;
      button.type = 'button';
      button.classList.toggle('btn--danger', this.abdicateArmed);
      button.addEventListener('click', () => {
        if (!this.abdicateArmed) {
          this.abdicateArmed = true;
          button.textContent = '再点一次：交出这家';
          button.classList.add('btn--danger');
          return;
        }
        const result = this.deps.dispatch({ kind: 'abdicate', heirId });
        this.abdicateArmed = false;
        this.deps.notify(result.summary ?? result.error ?? '传位失败', result.ok ? 'ok' : 'error');
        this.deps.refresh();
      });
      wrap.append(button);
    }
    return wrap;
  }

  private lists(ledger: FamilyLedger): HTMLElement {
    const block = el('section', 'family-block');
    block.append(el('h3', 'family-block__title', '要核对的三样'));
    const list = (title: string, items: readonly string[], empty: string): void => {
      block.append(el('h4', 'family-list__title', title));
      if (items.length === 0) {
        block.append(el('p', 'family-hint', empty));
        return;
      }
      const ul = el('ul', 'family-list');
      for (const item of items) ul.append(el('li', 'family-list__item', item));
      block.append(ul);
    };
    list('欠着的债', ledger.debts, '没欠谁的钱。');
    list('记恨你的人', ledger.feuds, '暂时没有仇家。');
    list('出手帮过你的人', ledger.favors, '还没有过硬的关系。');
    return block;
  }
}
