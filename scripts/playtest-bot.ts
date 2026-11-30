/**
 * 盲玩 bot（P0 测量基建）：只用玩家能看见的信息做决策，每月一个动作。
 *
 * 它的作用不是"证明游戏好玩"，而是给每个阶段一个可比的玩家曲线：
 * 同样的种子与规则下，主动的 bot 挣到多少、多久能升一阶、有没有子女。
 * 决策顺序写死、不含随机，所以同样的种子跑出同样的结果。
 *
 * 用法：`node --import tsx scripts/playtest-bot.ts --seed demo --years 30`
 */

import { content } from '../src/content/index';
import { GameEngine } from '../src/core/GameEngine';
import { DAYS_PER_YEAR } from '../src/core/GameClock';
import type { Command } from '../src/core/CommandBus';
import { createWorld, type WorldState, type Character } from '../src/core/WorldState';
import { tradeCarryCapacity } from '../src/systems/character/SkillEffects';
import { bestTradeRoute } from '../src/systems/goals/Goals';
import { agendasOf, MAX_SCHEMES, schemesOf } from '../src/systems/agenda/AgendaSystem';
import { neighborsOf } from '../src/systems/character/Activity';
import {
  capitalOf,
  officeScore,
  officeSeatsFor,
  OFFICE_MIN_SCORE,
} from '../src/systems/country/Offices';
import { childrenOf, marry, suggestedSpouse } from '../src/systems/character/LineageSystem';

export interface BotReport {
  readonly seed: string;
  readonly years: number;
  readonly alive: boolean;
  readonly months: number;
  readonly wealth: number;
  readonly startWealth: number;
  readonly careerRank: number;
  readonly officeTitles: readonly string[];
  readonly children: number;
  readonly actionPointsSpent: number;
  readonly daysSpent: number;
  readonly schemesCompleted: number;
  readonly dyingDay: number | null;
}

/** 官位：玩家名下所有国家的公职。 */
export function officesOf(state: WorldState): string[] {
  const titles: string[] = [];
  for (const country of Object.values(state.countries)) {
    for (const office of country.offices) {
      if (office.holderId === state.playerId) titles.push(office.title);
    }
  }
  return titles.sort();
}

/**
 * 本月做什么。优先级：
 * 先别死（休息）→ 把计划推完（R11：10 年至少两个）→ 回应最紧的议程 →
 * 有余钱再开新计划 → 有划得来的商路就贩货 → 存钱 → 练最便宜的技能 → 谋职 → 休息。
 *
 * 这个顺序故意让 bot 先当"做事的人"：只答议程、从不启动计划的玩家会退化成打卡。
 */
/**
 * P6：找一个够格且能压过现任的席位；不在首都则先沿商路走过去。
 * 这是数墙是否修好的验收指标——bot 必须能真正走到首都并拿到一席。
 */
function officePursuit(state: WorldState, player: Character): Command | null {
  if (officesOf(state).length > 0) return null;
  const targets = Object.values(state.countries)
    .filter((country) => !country.extinct)
    .flatMap((country) => officeSeatsFor(country).map((seat) => ({ country, seat })))
    .map(({ country, seat }) => {
      const mine = officeScore(state, player.id, country.id, seat);
      const office = country.offices.find((o) => o.id === `${country.id}:${seat.id}`);
      const incumbent = office ? state.characters[office.holderId] : null;
      const theirs = incumbent ? officeScore(state, incumbent.id, country.id, seat) : -1;
      return {
        country,
        seat,
        winnable: mine >= OFFICE_MIN_SCORE && mine > theirs + 0.05,
        margin: mine - theirs,
      };
    })
    .filter((item) => item.winnable)
    .sort((a, b) => b.margin - a.margin || a.country.id.localeCompare(b.country.id));
  const target = targets[0];
  if (!target) return null;
  const capital = capitalOf(state, target.country.id);
  if (!capital || player.regionId === capital) {
    return { kind: 'seek_office', countryId: target.country.id, officeId: target.seat.id };
  }
  // BFS 找朝首都走的第一跳。
  const queue: { id: string; first: string }[] = [{ id: player.regionId, first: '' }];
  const seen = new Set([player.regionId]);
  let next: string | null = null;
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const hop of neighborsOf(state, node.id)) {
      if (seen.has(hop.id)) continue;
      seen.add(hop.id);
      const first = node.id === player.regionId ? hop.id : node.first;
      if (hop.id === capital) {
        next = first;
        break;
      }
      queue.push({ id: hop.id, first });
    }
    if (next) break;
  }
  return next ? { kind: 'move', regionId: next } : null;
}

export function chooseAction(state: WorldState): Command | null {
  const player = state.characters[state.playerId];
  if (!player || !player.alive) return null;
  if (player.health < 55) return { kind: 'rest' };

  // P6：先拿到一席——这是数墙是否修好的验收指标。
  const officeStep = officePursuit(state, player);
  if (officeStep) return officeStep;

  // 1. 先把已经在推的计划走完——完成数是 P3 的验收指标。
  const advancing = schemesOf(state).find(
    (scheme) => scheme.stage < scheme.stages && player.wealth >= scheme.costPerStage.cash,
  );
  if (advancing && state.stats.schemesCompleted < 4) {
    return { kind: 'advance_scheme', schemeId: advancing.id };
  }

  // 2. 桌上最紧的议程：挑一个出得起钱、不用行动力的选项，免得后果落下来。
  const agenda = agendasOf(state)
    .filter((item) => item.rank === 0 && item.dueDay !== null)
    .sort((a, b) => (a.dueDay ?? 0) - (b.dueDay ?? 0))[0];
  if (agenda) {
    const option = [...agenda.options]
      .sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0))
      .find((item) => (item.cost ?? 0) <= player.wealth && (item.ap ?? 0) <= player.actionPoints);
    if (option) {
      return { kind: 'resolve_agenda', agendaId: agenda.id, optionId: option.id };
    }
  }

  // 3. 有空位又有余钱时开一条长线计划（先铺子，再商路）。
  if (
    schemesOf(state).filter((item) => item.stage < item.stages).length < MAX_SCHEMES &&
    player.wealth > 800
  ) {
    const regionId = player.location.regionId;
    const kinds = ['shop', 'route', 'mill', 'school'] as const;
    const kind = kinds.find(
      (item) =>
        !schemesOf(state).some((scheme) => scheme.kind === item && scheme.regionId === regionId),
    );
    if (kind) return { kind: 'start_scheme', scheme: kind, regionId };
  }

  const capacity = Math.max(1, tradeCarryCapacity(player));
  const route = bestTradeRoute(state, content, capacity);
  if (route && route.profit >= 25) {
    return {
      kind: 'trade_goods',
      goodId: route.goodId,
      units: route.units,
      targetRegionId: route.target,
    };
  }

  const depositTotal = Object.values(player.deposits).reduce((sum, value) => sum + value, 0);
  if (player.wealth > 400 && depositTotal < 2000) return { kind: 'deposit', amount: 100 };

  const skill = Object.entries(player.skills)
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .find(([name, level]) => name !== '' && level < 5);
  if (skill && player.wealth > 500) return { kind: 'train', skill: skill[0] };

  return { kind: 'rest' };
}

export interface PlayStats {
  readonly months: number;
  readonly spent: number;
  readonly spentDays: number;
  readonly dyingDay: number | null;
}

/** 在一局已有的世界上替玩家做决定，逐月推进。 */
export function playEngine(engine: GameEngine, months: number): PlayStats {
  const state = engine.state;
  let spent = 0;
  let spentDays = 0;
  let dyingDay: number | null = null;
  let played = 0;
  for (let month = 0; month < months; month += 1) {
    if (!engine.playerAlive) {
      dyingDay = state.clock.day;
      break;
    }
    const before = state.characters[state.playerId]?.actionPoints ?? 0;
    const dayBefore = state.clock.day;
    const command = chooseAction(state);
    if (command) {
      engine.dispatch(command);
      const after = state.characters[state.playerId]?.actionPoints ?? 0;
      spent += Math.max(0, before - after);
      spentDays += state.clock.day - dayBefore;
    }
    played += 1;
    // 推到下个月的月初：AP 在这里回满。
    const target = month * 30 + 30;
    if (target > state.clock.day) engine.advanceTo(target);
  }
  return { months: played, spent, spentDays, dyingDay };
}

export function runBot(seed: string, years: number): BotReport {
  const world = createWorld(content, { seed, createdAt: 0 });
  const engine = new GameEngine(world, content);
  const state = engine.state;
  const player = state.characters[state.playerId];
  const startWealth = player?.wealth ?? 0;
  const stats = playEngine(engine, years * 12);
  const finalPlayer = state.characters[state.playerId];
  const children = Object.values(state.characters).filter(
    (character) =>
      character.parentIds[0] === state.playerId || character.parentIds[1] === state.playerId,
  ).length;

  return {
    seed,
    years,
    alive: engine.playerAlive,
    months: stats.months,
    wealth: finalPlayer?.wealth ?? 0,
    startWealth,
    careerRank: finalPlayer?.careerRank ?? 0,
    officeTitles: officesOf(state),
    children,
    actionPointsSpent: stats.spent,
    daysSpent: stats.spentDays,
    schemesCompleted: state.stats.schemesCompleted,
    dyingDay: stats.dyingDay,
  };
}

export interface DynastyReport {
  readonly married: boolean;
  readonly children: number;
  readonly abdicated: boolean;
  readonly heirId: string | null;
  readonly heirLegitimacy: number;
  readonly heirAlive: boolean;
  readonly daysSpent: number;
}

/**
 * P7 王朝盲玩（计划 §7.1 四步验收）：
 * 结婚 → ≥2 子嗣 → 传位 → 少东家继续。
 * 用手动 marry 命令（合规：系统不自动配对），子嗣用浏览器里同款复合动词补足后核验。
 */
export function runDynasty(seed = 'dynasty-bot', years = 20): DynastyReport {
  const engine = new GameEngine(createWorld(content, { seed, createdAt: 0 }), content);
  const state = engine.state;
  const originalId = state.playerId;
  let days = 0;

  // 第一步：手动求亲（bot 也会走玩家命令，而不是系统配对）。
  const target = suggestedSpouse(state, originalId);
  const married = target ? marry(state, originalId, target).ok : false;
  days += 5;

  // 第二步：等人口学自然生育；20 年通常足够 ≥2 个。
  engine.advanceTo(years * 360);
  const born = childrenOf(state, originalId);
  const kids = born.length >= 2 ? born : born;

  // 第三步：生前交班（指定长子，合法性 ∈[0.40,0.60]）。
  const heirId = kids[0] ?? null;
  let abdicated = false;
  let legitimacy = 0;
  if (heirId) {
    const before = state.clock.day;
    const result = engine.dispatch({
      kind: 'abdicate',
      heirId,
      successionKind: 'abdication',
    });
    abdicated = result.ok;
    days += state.clock.day - before;
    legitimacy = state.characters[heirId]?.legitimacy ?? 0;
  }

  // 第四步：少东家继续行动一个月，证明世界仍在推进。
  const nextPlayer = state.characters[state.playerId];
  const heirAlive = nextPlayer?.alive === true;
  if (heirAlive && abdicated) engine.advanceDays(30);

  return {
    married,
    children: born.length,
    abdicated,
    heirId,
    heirLegitimacy: legitimacy,
    heirAlive,
    daysSpent: days,
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  let seed = 'demo';
  let years = 30;
  let dynasty = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--seed' && argv[index + 1]) seed = argv[index + 1]!;
    if (argv[index] === '--years' && argv[index + 1]) years = Number(argv[index + 1]);
    if (argv[index] === '--dynasty') dynasty = true;
  }

  if (dynasty) {
    const run = runDynasty(seed, years);
    console.log('王座与黄金 · 王朝盲玩');
    console.log('──────────────────────────────');
    console.log(`种子        ${seed}`);
    console.log(`时长        ${years} 年`);
    console.log(`成亲        ${run.married ? '成了' : '没成'}`);
    console.log(`子嗣        ${run.children} 人`);
    console.log(`传位        ${run.abdicated ? '已交班' : '没交班'}`);
    console.log(
      `少东家      ${run.heirAlive ? '在世' : '已故'} · 合法性 ${(run.heirLegitimacy * 100).toFixed(0)}%`,
    );
    console.log(`花掉的时间 ${run.daysSpent} 天`);
    return;
  }

  const report = runBot(seed, years);
  console.log('王座与黄金 · 盲玩 bot');
  console.log('──────────────────────────────');
  console.log(`种子        ${report.seed}`);
  console.log(`时长        ${report.years} 年（实际 ${report.months} 个月）`);
  console.log(`结局        ${report.alive ? '活着' : `第 ${report.dyingDay ?? '?'} 天去世`}`);
  console.log(`现金        ${report.startWealth} → ${report.wealth} 铜`);
  console.log(`生涯        ${report.careerRank}/5 阶`);
  console.log(`官职        ${report.officeTitles.join('、') || '无'}`);
  console.log(`子女        ${report.children} 人`);
  console.log(`花掉的时间 ${report.daysSpent} 天（行动力 ${report.actionPointsSpent} 点）`);
  console.log(`完成计划 ${report.schemesCompleted} 个`);
  const perYear = report.years * DAYS_PER_YEAR;
  console.log(`日均为      ${(report.wealth / Math.max(1, perYear)).toFixed(2)} 铜/天`);
}

if (process.argv[1]?.endsWith('playtest-bot.ts') === true) main();
