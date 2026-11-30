/**
 * P3：议程与计划。
 *
 * 议程是**世界摆在玩家面前的事**：每月月初开出（最多 3 条紧急 + 2 条背景），
 * 每条带期限、选项、代价与后果。选项不是"推荐"，而是三条都写得清代价的路：
 * 花几天、花多少钱、要不要掷骰、成功了世界变成什么样。
 *
 * 过期不是扣一笔钱：世界往前走一步——地区更乱、国库更空、上司记你一笔、
 * 家里人自己去借了高利贷。后果落在实体上，所以看得见、也能被后续事件接住。
 *
 * 计划是玩家自己排的长线工程（3–6 个阶段，最多同时两条），每推进一阶段
 * 花一笔钱和一段时间；走完写进历史，并给所在地区留下一点长期影响。
 */

import { petitionCandidates } from './petitions';
import type {
  Agenda,
  AgendaFrom,
  AgendaOption,
  Scheme,
  SchemeKind,
} from '../../core/schema/agenda';
import type { Effect } from '../../core/schema/defs';
import type { CommandResult } from '../../core/commandTypes';
import type { Character, Country, Organization, Region, WorldState } from '../../core/WorldState';
import { DAYS_PER_MONTH, toDateParts } from '../../core/GameClock';
import { Random } from '../../core/Random';
import { fail } from '../../core/commandHelpers';
import { rollCheck } from '../character/Check';
import { applyEffect } from '../../core/event/eventEffects';
import type { WorldContent } from '../../core/WorldState';
import { counterRival, rivalsOf, goalLabelOf } from '../rival/RivalSystem';
import { gatherIntel } from '../rival/IntelSystem';
import {
  pledgeCandidates,
  criticalHealthCandidates,
  pledgesOf,
  resolvePledge,
} from '../pledge/PledgeSystem';
import { lineageAgendaCandidates } from './lineageAgenda';
import { resolveDispute } from '../character/LineageSystem';

export const URGENT_SLOTS = 3;
export const BACKGROUND_SLOTS = 2;
export const MAX_SCHEMES = 2;

/** 议程期限的宽窄（天）：短期压力与长期压力各一档。 */
const URGENT_WINDOW = { min: 12, max: 24 } as const;

interface Candidate {
  readonly origin: Agenda['origin'];
  readonly from: AgendaFrom;
  readonly title: string;
  readonly body: string;
  readonly dueIn: number | null;
  readonly expiry: readonly Effect[];
  readonly expiryNote: string;
  readonly options: readonly AgendaOption[];
  readonly certainty: 0 | 1 | 2;
  readonly rank: 0 | 1;
}

/* ------------------------------------------------------------------ */
/* 查询                                                                */
/* ------------------------------------------------------------------ */

/** 全部议程，紧急在前、期限近的在前。 */
export function agendasOf(state: WorldState): Agenda[] {
  const list = Object.values(state.agendas);
  return list.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const da = a.dueDay ?? Number.MAX_SAFE_INTEGER;
    const db = b.dueDay ?? Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function urgentAgendas(state: WorldState): Agenda[] {
  return agendasOf(state).filter((agenda) => agenda.rank === 0);
}

export function schemesOf(state: WorldState): Scheme[] {
  return Object.values(state.schemes).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function daysLeft(state: WorldState, agenda: Agenda): number | null {
  if (agenda.dueDay === null) return null;
  return agenda.dueDay - state.clock.day;
}

/* ------------------------------------------------------------------ */
/* 生成                                                                */
/* ------------------------------------------------------------------ */

function playerOf(state: WorldState): Character | undefined {
  return state.characters[state.playerId];
}

function homeRegion(state: WorldState): Region | undefined {
  const player = playerOf(state);
  return player ? state.regions[player.location.regionId] : undefined;
}

function countryOfRegion(state: WorldState, region: Region | undefined): Country | undefined {
  return region ? state.countries[region.countryId] : undefined;
}

function organizationOf(state: WorldState, player: Character): Organization | undefined {
  if (!player.organizationId) return undefined;
  const org = state.organizations[player.organizationId];
  return org && org.lifecycle !== 'dissolved' ? org : undefined;
}

/** 本地最像"商会"的组织：玩家所在组织优先，否则取本地区现金最多的组织。 */
function merchantOf(state: WorldState, player: Character): Organization | undefined {
  const own = organizationOf(state, player);
  if (own) return own;
  const regionId = player.location.regionId;
  let best: Organization | undefined;
  for (const org of Object.values(state.organizations)) {
    if (org.lifecycle === 'dissolved' || org.homeRegionId !== regionId) continue;
    if (!best || org.cash > best.cash) best = org;
  }
  return best;
}

function familyMember(state: WorldState, player: Character): Character | undefined {
  if (player.spouseId) {
    const spouse = state.characters[player.spouseId];
    if (spouse?.alive) return spouse;
  }
  for (const id of player.parentIds) {
    const parent = id ? state.characters[id] : undefined;
    if (parent?.alive) return parent;
  }
  for (const character of Object.values(state.characters)) {
    if (character.alive && character.parentIds.includes(player.id)) return character;
  }
  return undefined;
}

function officeCountry(state: WorldState, player: Character): Country | undefined {
  if (player.offices.length === 0) return undefined;
  return countryOfRegion(state, homeRegion(state));
}

/** 每次生成都用局部计数：模块级计数器会让同种子两局算出不同的议程。 */
function makeRoller(rng: Random): () => number {
  let seq = 0;
  return () => {
    seq += 1;
    return rng.nextFloat({ stream: 'agenda', entityId: 'gen', periodKey: `r${seq}` });
  };
}

function worldCandidates(state: WorldState, roll: () => number): Candidate[] {
  const region = homeRegion(state);
  const country = countryOfRegion(state, region);
  if (!region || !country) return [];
  const banditry = Math.round((0.05 + roll() * 0.06) * 1000) / 1000;
  const bridgeCost = 60 + Math.round(roll() * 60);
  const out: Candidate[] = [];

  out.push({
    origin: 'world',
    from: { scope: 'country', id: country.id, name: country.name },
    title: `${region.name}的商队不敢走夜路`,
    body: `${region.name}的商队说，近来路上劫道的多了起来，他们想请${country.name}的衙门拿个主意。`,
    dueIn: URGENT_WINDOW.min + Math.round(roll() * 8),
    expiry: [{ kind: 'add', path: 'stability', value: -0.04 }],
    expiryNote: `${region.name}的劫案没人管，${country.name}的治安又坏了一分`,
    options: [
      {
        id: 'fund',
        label: '出钱雇护卫',
        days: 1,
        cost: 80,
        hint: '出 80 铜，当地安定 +0.03',
        effects: [{ kind: 'add', path: 'stability', value: 0.03 }],
      },
      {
        id: 'escort',
        label: '亲自押一趟',
        days: 5,
        check: { attribute: 'physique', difficulty: 12 },
        hint: '花 5 天；力量检定过则安定 +0.05，不过则健康 -6',
        effects: [{ kind: 'add', path: 'stability', value: 0.05 }],
        failureEffects: [{ kind: 'add', path: 'stability', value: -0.01 }],
      },
    ],
    certainty: 2,
    rank: 0,
  });

  out.push({
    origin: 'world',
    from: { scope: 'country', id: country.id, name: country.name },
    title: `${country.name}的桥塌了`,
    body: `${region.name}往外的河桥被春水冲垮，绕路要多走三天，来往的货都堵在渡口。`,
    dueIn: URGENT_WINDOW.min + 4 + Math.round(roll() * 8),
    expiry: [{ kind: 'add', path: 'stability', value: -0.05 }],
    expiryNote: `桥一直没修，${region.name}的货运绕路，物价跟着涨`,
    options: [
      {
        id: 'pay',
        label: `出 ${bridgeCost} 铜修桥`,
        days: 2,
        cost: bridgeCost,
        hint: `出 ${bridgeCost} 铜，安定 +0.04`,
        effects: [{ kind: 'add', path: 'stability', value: 0.04 }],
      },
      {
        id: 'labor',
        label: '出人出力',
        days: 8,
        hint: '花 8 天，安定 +0.03；健康 -4',
        effects: [{ kind: 'add', path: 'stability', value: 0.03 }],
      },
    ],
    certainty: 2,
    rank: 0,
  });

  // 传说：这条只是背景，确信度 0，期限空着。
  out.push({
    origin: 'world',
    from: { scope: 'country', id: country.id, name: country.name },
    title: `渡口上有人打听${region.name}的底细`,
    body: `渡口的船夫说，有个外乡人连着三天在问${region.name}的税吏与粮价，问他做什么，他只笑。`,
    dueIn: null,
    expiry: [],
    expiryNote: '传闻没有下文',
    options: [
      {
        id: 'listen',
        label: '去打听一下',
        days: 3,
        ap: 1,
        hint: '花 3 天与 1 点行动力，弄清这个外乡人是谁',
        effects: [],
      },
    ],
    certainty: 0,
    rank: 1,
  });

  void banditry;
  return out;
}

function ambitionCandidates(state: WorldState, roll: () => number): Candidate[] {
  const player = playerOf(state);
  const merchant = player ? merchantOf(state, player) : undefined;
  const region = homeRegion(state);
  if (!player || !region) return [];
  const stake = 120 + Math.round(roll() * 80);
  const buyer = merchant
    ? { scope: 'organization' as const, id: merchant.id, name: merchant.name }
    : {
        scope: 'country' as const,
        id: region.countryId,
        name: state.countries[region.countryId]?.name ?? region.name,
      };
  return [
    {
      origin: 'ambition',
      from: buyer,
      title: `${buyer.name}有一批货要出手`,
      body: `${buyer.name}手上压着一批${region.name}的土产，想找人吃下，说好了只等半个月。`,
      dueIn: URGENT_WINDOW.min + 2 + Math.round(roll() * 6),
      expiry: [{ kind: 'add', path: 'cash', value: -40 }],
      expiryNote: `${buyer.name}等不及，把货折价处理了，回头埋怨你没接`,
      options: [
        {
          id: 'take',
          label: '吃下这批货',
          days: 2,
          cost: stake,
          hint: `出 ${stake} 铜；转手能赚，货源变成你的`,
          effects: [{ kind: 'add', path: 'cash', value: stake }],
        },
        {
          id: 'broker',
          label: '帮忙牵线',
          days: 3,
          ap: 1,
          check: { attribute: 'charisma', difficulty: 12 },
          hint: '花 3 天与 1 点行动力；魅力检定过则赚点中人钱，不过白忙',
          effects: [{ kind: 'add', path: 'cash', value: 60 }],
        },
      ],
      certainty: 1,
      rank: 0,
    },
  ];
}

function familyCandidates(state: WorldState, roll: () => number): Candidate[] {
  const player = playerOf(state);
  if (!player) return [];
  const kin = familyMember(state, player);
  if (!kin) return [];
  const fee = 40 + Math.round(roll() * 40);
  return [
    {
      origin: 'family',
      from: { scope: 'character', id: kin.id, name: kin.name },
      title: `${kin.name}那边缺钱`,
      body: `${kin.name}托人带话：家里要添置过冬的东西，手头还差 ${fee} 铜。`,
      dueIn: null,
      expiry: [{ kind: 'add', path: 'wealth', value: -fee }],
      expiryNote: `${kin.name}没等到你的钱，自己去借了印子钱`,
      options: [
        {
          id: 'pay',
          label: `给 ${fee} 铜`,
          days: 1,
          cost: fee,
          hint: `出 ${fee} 铜，${kin.name}的日子好过些`,
          effects: [{ kind: 'add', path: 'wealth', value: fee }],
        },
        {
          id: 'visit',
          label: '亲自去一趟',
          days: 2,
          ap: 1,
          hint: '花 2 天与 1 点行动力，钱省下，人情在',
          effects: [{ kind: 'add', path: 'wealth', value: Math.round(fee / 2) }],
        },
      ],
      certainty: 2,
      rank: 1,
    },
  ];
}

function officeCandidates(state: WorldState, roll: () => number): Candidate[] {
  const player = playerOf(state);
  if (!player) return [];
  const country = officeCountry(state, player);
  if (!country) return [];
  const quota = 30 + Math.round(roll() * 40);
  const office = player.offices[0];
  if (!office) return [];
  return [
    {
      origin: 'office',
      from: { scope: 'country', id: country.id, name: country.name },
      title: `${office.title}的差事压下来了`,
      body: `${country.name}的${office.title}要在这半个月里清出一笔 ${quota} 铜的账，上司说"你自己想办法"。`,
      dueIn: URGENT_WINDOW.min + 3,
      expiry: [{ kind: 'add', path: 'legitimacy', value: -0.03 }],
      expiryNote: `差事没办成，${country.name}的上司记了你一笔`,
      options: [
        {
          id: 'work',
          label: '加几天班',
          days: 6,
          ap: 1,
          hint: '花 6 天与 1 点行动力，国库进 40 铜，上司满意',
          effects: [
            { kind: 'add', path: 'treasury', value: 40 },
            { kind: 'add', path: 'legitimacy', value: 0.01 },
          ],
        },
        {
          id: 'pad',
          label: '从自己钱袋里垫',
          days: 1,
          cost: quota,
          hint: `出 ${quota} 铜平账，交情 +1`,
          effects: [{ kind: 'add', path: 'legitimacy', value: 0.02 }],
        },
      ],
      certainty: 2,
      rank: 0,
    },
  ];
}

/** P5：债务催收与重病议程，转成议程系统内部使用的候选。 */
function pledgeAgendaCandidates(state: WorldState): Candidate[] {
  return pledgeCandidates(state).map(({ agenda }) => ({
    origin: 'pledge' as const,
    from: agenda.from,
    title: agenda.title,
    body: agenda.body,
    dueIn: agenda.dueDay === null ? null : agenda.dueDay - state.clock.day,
    expiry: agenda.expiry,
    expiryNote: agenda.expiryNote,
    options: agenda.options,
    certainty: agenda.certainty,
    rank: agenda.rank,
  }));
}

function healthAgendaCandidates(state: WorldState): Candidate[] {
  return criticalHealthCandidates(state).map(({ agenda }) => ({
    origin: 'health' as const,
    from: agenda.from,
    title: agenda.title,
    body: agenda.body,
    dueIn: agenda.dueDay === null ? null : agenda.dueDay - state.clock.day,
    expiry: agenda.expiry,
    expiryNote: agenda.expiryNote,
    options: agenda.options,
    certainty: agenda.certainty,
    rank: agenda.rank,
  }));
}

/** P7：合法性危机与多子嗣争产议程。 */
function lineageCandidateList(state: WorldState): Candidate[] {
  return lineageAgendaCandidates(state).map(({ origin, agenda }) => ({
    origin,
    from: agenda.from,
    title: agenda.title,
    body: agenda.body,
    dueIn: agenda.dueDay === null ? null : agenda.dueDay - state.clock.day,
    expiry: agenda.expiry,
    expiryNote: agenda.expiryNote,
    options: agenda.options,
    certainty: agenda.certainty,
    rank: agenda.rank,
  }));
}

/** 本月应当摆出来的议程（按来源顺序，紧急与背景各自有上限）。 */
function buildCandidates(state: WorldState, day: number): Candidate[] {
  const rng = new Random(`${state.meta.seed}:agenda:${day}`);
  const roll = makeRoller(rng);
  return [
    ...rivalCandidates(state),
    ...pledgeAgendaCandidates(state),
    ...healthAgendaCandidates(state),
    ...lineageCandidateList(state),
    ...worldCandidates(state, roll),
    ...ambitionCandidates(state, roll),
    ...familyCandidates(state, roll),
    ...officeCandidates(state, roll),
    ...petitionCandidates(state, roll),
  ];
}

/** P4：对手得手后留一条「复仇」议程；进度过半时给一条「有人盯上你」的背景议程。 */
function rivalCandidates(state: WorldState): Candidate[] {
  const result: Candidate[] = [];
  for (const rival of rivalsOf(state)) {
    const actor = state.characters[rival.characterId];
    if (!actor?.alive) continue;
    const from = { scope: 'character' as const, id: rival.characterId, name: actor.name };
    if (rival.victories > 0) {
      result.push({
        origin: 'rival',
        from,
        title: `向${actor.name}讨回公道`,
        body: `${actor.name}上次抢走了你的${goalLabelOf(rival.goal)}。这件事还没完：这次你可以先下手。`,
        dueIn: 24,
        certainty: 2,
        rank: 0,
        expiry: [{ kind: 'add', path: 'legitimacy', value: -0.04 }],
        expiryNote: `风声过去了，${actor.name}觉得你也不敢怎么样`,
        options: [
          {
            id: 'counter',
            label: '花一笔钱拆他的台',
            days: 2,
            ap: 1,
            hint: `花 ${Math.max(15, Math.round((state.characters[state.playerId]?.wealth ?? 100) * 0.15))} 铜，对手进度 -0.15`,
            cost: Math.max(
              15,
              Math.round((state.characters[state.playerId]?.wealth ?? 100) * 0.15),
            ),
            effects: [],
          },
          {
            id: 'endure',
            label: '记下这笔账，先做正事',
            days: 0,
            hint: '什么都不做，只留一条记忆',
            effects: [],
          },
        ],
      });
    } else if (rival.progress >= 0.5) {
      result.push({
        origin: 'rival',
        from,
        title: `${actor.name}盯上了你`,
        body: `有几条线索都指向${actor.name}：他正在张罗你的${goalLabelOf(rival.goal)}。要不要现在花点钱探一探？`,
        dueIn: null,
        certainty: 1,
        rank: 1,
        expiry: [],
        expiryNote: '',
        options: [
          {
            id: 'ask',
            label: '花钱探听',
            days: 1,
            cost: 20,
            hint: '花 20 铜，把这条消息变成确证',
            effects: [],
          },
          {
            id: 'wait',
            label: '先看着',
            days: 0,
            hint: '不花钱，留着这条线索',
            effects: [],
          },
        ],
      });
    }
  }
  return result;
}

/** 月初：把议程补齐到 3 紧急 + 2 背景。返回新开的条数。 */
export function generateAgendas(state: WorldState): number {
  const day = state.clock.day;
  const candidates = buildCandidates(state, day);
  const urgent = agendasOf(state).filter((agenda) => agenda.rank === 0).length;
  const background = agendasOf(state).filter((agenda) => agenda.rank === 1).length;
  let opened = 0;
  let urgentRoom = URGENT_SLOTS - urgent;
  let backgroundRoom = BACKGROUND_SLOTS - background;
  for (const candidate of candidates) {
    if (candidate.rank === 0 ? urgentRoom <= 0 : backgroundRoom <= 0) continue;
    // 同一件事同一个月只开一条：按标题去重，不按来源去重
    // （同一个来源本来就该能同时提出两件不同的事）。
    const duplicate = Object.values(state.agendas).some(
      (agenda) => agenda.title === candidate.title && agenda.openedDay > day - DAYS_PER_MONTH,
    );
    if (duplicate) continue;
    state.agendaSeq += 1;
    const agenda: Agenda = {
      id: `agenda_${state.agendaSeq}`,
      origin: candidate.origin,
      from: candidate.from,
      title: candidate.title,
      body: candidate.body,
      openedDay: day,
      dueDay: candidate.dueIn === null ? null : day + candidate.dueIn,
      expiry: candidate.expiry,
      expiryNote: candidate.expiryNote,
      options: candidate.options,
      certainty: candidate.certainty,
      rank: candidate.rank,
    };
    state.agendas[agenda.id] = agenda;
    state.stats.agendasOpened += 1;
    opened += 1;
    if (candidate.rank === 0) urgentRoom -= 1;
    else backgroundRoom -= 1;
  }
  return opened;
}

/* ------------------------------------------------------------------ */
/* 过期                                                                */
/* ------------------------------------------------------------------ */

export interface ExpiredAgenda {
  readonly agenda: Agenda;
  readonly changes: readonly string[];
}

function targetOf(from: AgendaFrom): {
  scope: 'organization' | 'country' | 'region' | 'character';
  entityId: string;
} {
  return { scope: from.scope as 'character', entityId: from.id };
}

function applyEffects(
  state: WorldState,
  content: WorldContent,
  from: AgendaFrom,
  effects: readonly Effect[],
): string[] {
  const target = targetOf(from);
  const changes: string[] = [];
  for (const effect of effects) {
    changes.push(...applyEffect(state, content, target, effect, `agenda:${from.id}`));
  }
  return changes.filter((line) => !line.startsWith('忽略未知路径'));
}

/** 每日调用：把所有过了期限的议程结算掉。 */
export function expireAgendas(state: WorldState, content: WorldContent): ExpiredAgenda[] {
  const day = state.clock.day;
  const expired: ExpiredAgenda[] = [];
  for (const agenda of agendasOf(state)) {
    if (agenda.dueDay === null || day <= agenda.dueDay) continue;
    const changes = applyEffects(state, content, agenda.from, agenda.expiry);
    // 争产拖到过期也算有结果：按均分记下，免得同一件事每月重开。
    if (agenda.title.includes('家业') && agenda.from.scope === 'character') {
      state.disputes[`dispute:${agenda.from.id}`] ??= 'divide';
    }
    delete state.agendas[agenda.id];
    state.stats.agendasExpired += 1;
    expired.push({ agenda, changes });
  }
  return expired;
}

/* ------------------------------------------------------------------ */
/* 选项结算                                                            */
/* ------------------------------------------------------------------ */

export interface ResolvedAgenda {
  readonly ok: boolean;
  readonly error?: string;
  readonly summary?: string;
  readonly days?: number;
  readonly changes: readonly string[];
  readonly agendaId: string;
}

/** 执行一条议程选项：扣行动力、扣钱、掷骰、落效果。时间由引擎按 days 推进。 */
export function resolveAgendaOption(
  state: WorldState,
  content: WorldContent,
  agendaId: string,
  optionId: string,
  rng: Random,
): ResolvedAgenda {
  const agenda = state.agendas[agendaId];
  if (!agenda) return { ok: false, error: '这条议程已经不在桌面上了', changes: [], agendaId };
  const option = agenda.options.find((item) => item.id === optionId);
  if (!option) return { ok: false, error: '没有这个选项', changes: [], agendaId };
  const player = state.characters[state.playerId];
  if (!player?.alive) return { ok: false, error: '你已经不在人世', changes: [], agendaId };

  if (option.cost !== undefined) {
    if (player.wealth < option.cost) {
      return {
        ok: false,
        error: `钱不够：需要 ${option.cost}，现有 ${player.wealth}`,
        changes: [],
        agendaId,
      };
    }
  }
  if (option.ap !== undefined) {
    if (player.actionPoints < option.ap) {
      return { ok: false, error: `行动力不够：需要 ${option.ap} 点`, changes: [], agendaId };
    }
  }

  let success = true;
  let checkNote = '';
  if (option.check) {
    const result = rollCheck(rng, player, option.check, `agenda:${agenda.id}:${option.id}`);
    success = result.success;
    checkNote = result.success ? `（${result.text}，成了）` : `（${result.text}，没成）`;
  }

  if (option.cost !== undefined) player.wealth -= option.cost;
  if (option.ap !== undefined) player.actionPoints = Math.max(0, player.actionPoints - option.ap);

  const effects = success ? option.effects : (option.failureEffects ?? []);
  const changes = applyEffects(state, content, agenda.from, effects);
  // P5：债务议程要真正结清/展期/违约，而不是只改数值路径。
  if (agenda.origin === 'pledge') {
    const pledge = pledgesOf(state).find(
      (item) => state.characters[item.to]?.name === agenda.from.name,
    );
    if (pledge) {
      const how = option.id === 'fulfil' ? 'fulfil' : option.id === 'extend' ? 'extend' : 'default';
      const outcome = resolvePledge(state, pledge.id, how);
      if (outcome.ok) changes.push(outcome.summary);
      else
        return {
          ok: false,
          error: outcome.summary,
          changes: [],
          agendaId,
        };
    }
  }
  // P7：争产三路真正落到家族系统与结算页。
  if (agenda.title.includes('家业') && success) {
    const choice = (
      option.id === 'divide' || option.id === 'buyout' || option.id === 'suppress'
        ? option.id
        : 'divide'
    ) as 'divide' | 'buyout' | 'suppress';
    changes.push(resolveDispute(state, state.playerId, choice));
  }
  // P4：对手议程的两个选项需要真正作用于对手/情报系统，而不是只改数值路径。
  if (agenda.origin === 'rival' && success) {
    const rival = rivalsOf(state).find((item) => item.characterId === agenda.from.id);
    if (rival) {
      if (option.id === 'counter') {
        const outcome = counterRival(state, rival.id);
        if (outcome.summary) changes.push(outcome.summary);
      } else if (option.id === 'ask') {
        const outcome = gatherIntel(state, rng, 'character', rival.characterId);
        if (outcome.summary) changes.push(outcome.summary);
      }
    }
  }
  delete state.agendas[agenda.id];
  state.stats.agendasResolved += 1;

  const summary = `你选了「${option.label}」${checkNote}：${agenda.title}${changes.length > 0 ? `（${changes.join('；')}）` : ''}`;
  return { ok: true, summary, days: option.days, changes, agendaId };
}

/* ------------------------------------------------------------------ */
/* 计划                                                                */
/* ------------------------------------------------------------------ */

interface SchemeSpec {
  readonly stages: number;
  readonly cash: number;
  readonly days: number;
  readonly label: string;
  readonly note: string;
}

const SCHEME_SPECS: Record<SchemeKind, SchemeSpec> = {
  route: {
    stages: 4,
    cash: 90,
    days: 10,
    label: '开一条商路',
    note: '商路走通了，往后的货能多走一站',
  },
  shop: {
    stages: 3,
    cash: 80,
    days: 8,
    label: '盘一间铺子',
    note: '铺子开张，镇上多了个固定的去处',
  },
  mill: {
    stages: 4,
    cash: 120,
    days: 12,
    label: '修一座磨坊',
    note: '磨坊立起来，周围的粮价稳了一些',
  },
  school: {
    stages: 5,
    cash: 70,
    days: 14,
    label: '办一所学堂',
    note: '学堂开课，当地的孩子有了去处',
  },
  guard: { stages: 3, cash: 100, days: 9, label: '拉起一支护队', note: '护队巡街，夜路好走了一些' },
  faction: { stages: 4, cash: 110, days: 10, label: '结一个圈子', note: '圈子里的人开始替你说话' },
  alliance: {
    stages: 6,
    cash: 130,
    days: 12,
    label: '谈一门盟约',
    note: '盟约落地，两家从此互相照应',
  },
};

export function schemeSpec(kind: SchemeKind): SchemeSpec {
  return SCHEME_SPECS[kind];
}

export function startScheme(
  state: WorldState,
  kind: SchemeKind,
  regionId: string,
): CommandResult & { scheme?: Scheme } {
  const player = state.characters[state.playerId];
  if (!player?.alive) return fail('你已经不在人世');
  if (!state.regions[regionId]) return fail('没有这个地方');
  if (!(kind in SCHEME_SPECS)) return fail('没有这种计划');
  const active = schemesOf(state).filter((scheme) => scheme.stage < scheme.stages);
  if (active.length >= MAX_SCHEMES) return fail(`同时只能推进 ${MAX_SCHEMES} 个计划`);
  if (schemesOf(state).some((scheme) => scheme.kind === kind && scheme.regionId === regionId)) {
    return fail('这里已经有一个同样的计划了');
  }
  const spec = SCHEME_SPECS[kind];
  state.schemeSeq += 1;
  const scheme: Scheme = {
    id: `scheme_${state.schemeSeq}`,
    kind,
    regionId,
    stage: 0,
    stages: spec.stages,
    costPerStage: { days: spec.days, cash: spec.cash },
    invested: 0,
    contested: 0,
    interrupted: 0,
  };
  state.schemes[scheme.id] = scheme;
  state.stats.schemesStarted += 1;
  return {
    ok: true,
    summary: `你开始${spec.label}（${state.regions[regionId]?.name ?? regionId}，共 ${spec.stages} 个阶段，每阶段 ${spec.cash} 铜、${spec.days} 天）`,
    refs: [{ kind: 'character', id: player.id }],
    scheme,
  };
}

export interface SchemeAdvance {
  readonly ok: boolean;
  readonly error?: string;
  readonly summary?: string;
  readonly days?: number;
  readonly completed: boolean;
  readonly changes: readonly string[];
}

export function advanceScheme(state: WorldState, schemeId: string): SchemeAdvance {
  const scheme = state.schemes[schemeId];
  if (!scheme) return { ok: false, error: '没有这个计划', completed: false, changes: [] };
  const player = state.characters[state.playerId];
  if (!player?.alive) return { ok: false, error: '你已经不在人世', completed: false, changes: [] };
  if (scheme.stage >= scheme.stages) {
    return { ok: false, error: '这个计划已经走完了', completed: true, changes: [] };
  }
  if (player.wealth < scheme.costPerStage.cash) {
    return {
      ok: false,
      error: `这一阶段要 ${scheme.costPerStage.cash} 铜，现有 ${player.wealth}`,
      completed: false,
      changes: [],
    };
  }
  player.wealth -= scheme.costPerStage.cash;
  scheme.invested += scheme.costPerStage.cash;
  scheme.stage += 1;
  const spec = SCHEME_SPECS[scheme.kind];
  const finished = scheme.stage >= scheme.stages;
  const changes: string[] = [];
  if (finished) {
    state.stats.schemesCompleted += 1;
    const region = state.regions[scheme.regionId];
    if (region) {
      if (scheme.kind === 'school' || scheme.kind === 'guard' || scheme.kind === 'mill') {
        const country = state.countries[region.countryId];
        if (country) {
          country.stability = Math.min(1, country.stability + 0.02);
          changes.push(`${country.name}安定 +0.02`);
        }
      }
      changes.push(`${region.name}的${spec.note}`);
    }
    const bonus = scheme.stages * 30;
    player.wealth += bonus;
    changes.push(`收成折现 ${bonus} 铜`);
  }
  const summary = finished
    ? `${spec.label}走完了：${changes.join('；')}`
    : `${spec.label}推进到第 ${scheme.stage}/${scheme.stages} 阶段`;
  return {
    ok: true,
    summary,
    days: scheme.costPerStage.days,
    completed: finished,
    changes,
  };
}

/** 供界面与测试读的一行摘要。 */
export function schemeProgress(scheme: Scheme): string {
  return `${scheme.stage}/${scheme.stages}`;
}

export { toDateParts };
