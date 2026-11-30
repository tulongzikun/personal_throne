/* 货币审计（W9 第一步）：按月对账「铸造 − 销毁 = ΔM2」。
 *
 * 用法：
 *   node node_modules/tsx/dist/cli.mjs scripts/money-audit.ts --seed demo --years 10
 *   node node_modules/tsx/dist/cli.mjs scripts/money-audit.ts --all --years 10
 *
 * 输出每月一张对账行；末尾给出铸造/销毁两侧的科目汇总与「没有解释的差额」。
 * 差额越大，说明还有没被记账的造币口或黑洞——那就是下一步要接的线。
 */

import { GameEngine } from '../src/core/GameEngine';
import { ledgerSnapshot, resetLedger } from '../src/core/MoneyLedger';
import { DAYS_PER_MONTH } from '../src/core/GameClock';
import { content } from '../src/content';
import { createWorld } from '../src/core/WorldState';

interface AuditRow {
  readonly month: number;
  readonly total: number;
  readonly delta: number;
  readonly ledgerNet: number;
  readonly unexplained: number;
}

function moneyOf(state: ReturnType<typeof createWorld>): number {
  let people = 0;
  let orgs = 0;
  let deposits = 0;
  for (const character of Object.values(state.characters)) {
    if (!character.alive) continue;
    people += Number(character.wealth) || 0;
    deposits += Number(character.deposits) || 0;
  }
  for (const org of Object.values(state.organizations)) {
    orgs += Number(org.cash) || 0;
    deposits += Number(org.deposits) || 0;
  }
  const treasury = Object.values(state.countries).reduce(
    (sum, country) => sum + (Number(country.treasury) || 0),
    0,
  );
  return people + orgs + deposits + treasury;
}

export function audit(
  seed: string,
  years: number,
): {
  rows: AuditRow[];
  minted: Record<string, number>;
  burned: Record<string, number>;
} {
  resetLedger();
  const engine = new GameEngine(createWorld(content, { seed, createdAt: 0 }), content);
  const rows: AuditRow[] = [];
  let previous = moneyOf(engine.state);
  let previousNet = 0;
  const months = years * 12;
  for (let month = 1; month <= months; month += 1) {
    engine.advanceDays(DAYS_PER_MONTH);
    const total = moneyOf(engine.state);
    const ledger = ledgerSnapshot();
    rows.push({
      month,
      total,
      delta: total - previous,
      ledgerNet: ledger.net - previousNet,
      unexplained: total - previous - (ledger.net - previousNet),
    });
    previous = total;
    previousNet = ledger.net;
  }
  const ledger = ledgerSnapshot();
  return { rows, minted: ledger.minted, burned: ledger.burned };
}

function fmt(value: number): string {
  return `${Math.round(value).toLocaleString('en-US')}`;
}

function report(seed: string, years: number): void {
  const { rows, minted, burned } = audit(seed, years);
  const total = rows.map((row) => row.delta).reduce((sum, value) => sum + value, 0);
  const unexplained = rows
    .map((row) => row.unexplained)
    .reduce((sum, value) => sum + Math.abs(value), 0);
  const first = rows[0];
  const last = rows[rows.length - 1];
  console.log(`\n=== ${seed} · ${years} 年 ===`);
  if (first && last) {
    console.log(
      `M2  ${fmt(first.total - first.delta)} → ${fmt(last.total)}  (${((last.total / (first.total - first.delta)) * 100 - 100).toFixed(0)}%)`,
    );
  }
  console.log(`每月净增 合计 ${fmt(total)}；未解释差额（绝对值合计）${fmt(unexplained)}`);
  console.log(
    '铸造：',
    Object.entries(minted)
      .map(([k, v]) => `${k} ${fmt(v)}`)
      .join(' · ') || '无',
  );
  console.log(
    '销毁：',
    Object.entries(burned)
      .map(([k, v]) => `${k} ${fmt(v)}`)
      .join(' · ') || '无',
  );
  const worst = [...rows]
    .sort((a, b) => Math.abs(b.unexplained) - Math.abs(a.unexplained))
    .slice(0, 5);
  console.log(
    '差额最大的月份：',
    worst.map((row) => `${row.month}月 ${fmt(row.unexplained)}`).join(' · '),
  );
}

const argv = process.argv.slice(2);
const seedArg = argv.includes('--seed') ? argv[argv.indexOf('--seed') + 1] : 'demo';
const all = argv.includes('--all');
const yearsArg = argv.includes('--years') ? Number(argv[argv.indexOf('--years') + 1]) : 10;
const seeds = all ? ['demo', 'alpha', 'beta'] : [seedArg ?? 'demo'];
for (const seed of seeds) report(seed, yearsArg);
