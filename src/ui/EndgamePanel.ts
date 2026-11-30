/** P8 结算页：评级、五件事、继承预览、第一封家书，以及「开新局 / 继续看」。 */

import { Modal } from './Modal';
import { el } from './dom';
import { gradeLabel } from '../systems/endgame/Settlement';
import type { EndgameReport } from '../core/schema/endgame';

export interface EndgameActions {
  restart(): void;
  dismiss(): void;
}

export class EndgamePanel {
  private readonly modal: Modal;

  constructor(parent: HTMLElement, onVisibilityChange?: (visible: boolean) => void) {
    this.modal = new Modal(parent, {
      badge: '结算',
      title: '这一生',
      lead: '把这一辈子摊开来算一算：钱、事、名声，与留下来的人。',
      wide: true,
      onVisibilityChange,
    });
  }

  get visible(): boolean {
    return this.modal.isOpen;
  }

  close(): void {
    this.modal.close();
  }

  show(report: EndgameReport, actions: EndgameActions): void {
    this.modal.body.replaceChildren();
    const head = el('div', 'endgame-head');
    head.append(
      el(
        'span',
        `endgame-grade endgame-grade--${report.rating.grade.toLowerCase()}`,
        report.rating.grade,
      ),
      el(
        'div',
        'endgame-head__text',
        `${gradeLabel(report.rating.grade)} · ${Math.round(report.rating.total * 100)} 分`,
      ),
    );
    this.modal.body.append(head, el('p', 'endgame-headline', report.headline));

    const parts = el('section', 'endgame-block');
    parts.append(el('h3', 'endgame-block__title', '分数是怎么来的'));
    for (const part of report.rating.parts) {
      const row = el('div', 'endgame-part');
      row.append(
        el('span', 'endgame-part__label', `${part.label}（${Math.round(part.weight * 100)}%）`),
        el('span', 'endgame-part__detail', part.detail),
      );
      const bar = el('div', 'endgame-part__bar');
      const fill = el('span', 'endgame-part__fill');
      fill.style.width = `${Math.round(part.score * 100)}%`;
      bar.append(fill);
      row.append(bar);
      parts.append(row);
    }
    this.modal.body.append(parts);

    if (report.deeds.length > 0) {
      const deeds = el('section', 'endgame-block');
      deeds.append(el('h3', 'endgame-block__title', '记得住的几件事'));
      const list = el('ul', 'endgame-list');
      for (const deed of report.deeds) list.append(el('li', 'endgame-list__item', deed));
      deeds.append(list);
      this.modal.body.append(deeds);
    }

    const legacy = el('section', 'endgame-block');
    legacy.append(el('h3', 'endgame-block__title', '留下的东西'));
    const terms = el('ul', 'endgame-list');
    for (const line of report.inheritance) terms.append(el('li', 'endgame-list__item', line));
    legacy.append(terms);
    if (report.heirs.length > 0) {
      legacy.append(
        el(
          'p',
          'endgame-hint',
          `能接这串钥匙的人：${report.heirs.join('、')}${report.collateral ? '（旁支，合法性 ' + Math.round(report.heirLegitimacy * 100) + '%）' : ''}`,
        ),
      );
    } else {
      legacy.append(el('p', 'endgame-hint', '没有能接下这份家业的人。'));
    }
    this.modal.body.append(legacy);

    const letter = el('section', 'endgame-block');
    letter.append(el('h3', 'endgame-block__title', '第一封家书'));
    letter.append(el('p', 'endgame-letter', report.letter));
    this.modal.body.append(letter);

    this.modal.actions.replaceChildren();
    const restart = el('button', 'btn', '开新局') as HTMLButtonElement;
    restart.type = 'button';
    restart.addEventListener('click', () => {
      this.modal.close();
      actions.restart();
    });
    const dismiss = el('button', 'btn btn--gold', '继续看这个世界') as HTMLButtonElement;
    dismiss.type = 'button';
    dismiss.addEventListener('click', () => {
      this.modal.close();
      actions.dismiss();
    });
    this.modal.actions.append(restart, dismiss);
    this.modal.open();
  }
}
