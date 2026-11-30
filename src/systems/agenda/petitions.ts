/**
 * P8 内容 2.0：请愿模板 × 槽位。
 *
 * 15 种「要什么」× 4 种「谁来说」= 60 个模板；每个模板按地区实例化，
 * 14 个地区就是 840 条可摆上桌的请愿。文案里不写推荐，只写事实与代价。
 */

import type { Effect } from '../../core/schema/defs';
import type { AgendaOption, AgendaFrom } from '../../core/schema/agenda';
import type { WorldState } from '../../core/WorldState';
import { sortedIds } from '../../core/WorldState';
import type { Random } from '../../core/Random';

/** 与 AgendaSystem 的 Candidate 结构一致（结构性类型，无需导出那边）。 */
export interface PetitionCandidate {
  readonly origin: 'world';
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

interface Ask {
  readonly key: string;
  /** 要什么，接在「{region}的{who}」后面。 */
  readonly need: string;
  /** 期限（天）与到期后果。 */
  readonly dueIn: number;
  readonly expiry: readonly Effect[];
  readonly expiryNote: string;
  readonly options: readonly Omit<AgendaOption, 'id'>[];
}

interface Framing {
  readonly key: string;
  readonly who: string;
  readonly tone: string;
}

const ASKS: readonly Ask[] = [
  {
    key: 'grain',
    need: '想让粮价稳一点，别在青黄不接时翻倍',
    dueIn: 40,
    expiry: [{ kind: 'add', path: 'stability', value: -0.05 }],
    expiryNote: '粮价没压住，街上开始有人囤货',
    options: [
      {
        label: '开仓平粜',
        days: 6,
        cost: 120,
        hint: '出 120 铜平抑粮价，地区安定 +0.04',
        effects: [{ kind: 'add', path: 'stability', value: 0.04 }],
      },
      {
        label: '让商人自己扛',
        days: 1,
        hint: '不花钱，地区安定 −0.03',
        effects: [{ kind: 'add', path: 'stability', value: -0.03 }],
      },
    ],
  },
  {
    key: 'bandits',
    need: '说官道上劫匪又多了，商队不敢走',
    dueIn: 30,
    expiry: [{ kind: 'add', path: 'stability', value: -0.06 }],
    expiryNote: '劫案没人管，商路断了半月',
    options: [
      {
        label: '出钱募乡勇',
        days: 8,
        cost: 200,
        hint: '出 200 铜募兵，力量检定过则安定 +0.06',
        effects: [{ kind: 'add', path: 'stability', value: 0.06 }],
        check: { attribute: 'physique', difficulty: 11 },
      },
      {
        label: '先报官',
        days: 2,
        hint: '不花钱，把事推给官府',
        effects: [{ kind: 'add', path: 'stability', value: -0.01 }],
      },
    ],
  },
  {
    key: 'bridge',
    need: '求人出钱修那座快塌的木桥',
    dueIn: 60,
    expiry: [{ kind: 'add', path: 'stability', value: -0.03 }],
    expiryNote: '桥塌了，过河要绕两天',
    options: [
      {
        label: '认下这段工',
        days: 10,
        cost: 300,
        hint: '出 300 铜，地区安定 +0.05、声望 +3',
        effects: [
          { kind: 'add', path: 'stability', value: 0.05 },
          { kind: 'add', path: 'renown', value: 3 },
        ],
      },
      {
        label: '凑份子',
        days: 3,
        cost: 80,
        hint: '出 80 铜，安定 +0.02',
        effects: [{ kind: 'add', path: 'stability', value: 0.02 }],
      },
    ],
  },
  {
    key: 'shrine',
    need: '想给旧庙补一面墙，说这是全城的脸面',
    dueIn: 50,
    expiry: [{ kind: 'add', path: 'renown', value: -2 }],
    expiryNote: '庙墙塌了，人们说你连脸面都不顾',
    options: [
      {
        label: '捐一笔',
        days: 4,
        cost: 150,
        hint: '出 150 铜，声望 +4',
        effects: [{ kind: 'add', path: 'renown', value: 4 }],
      },
      {
        label: '婉拒',
        days: 1,
        hint: '不花钱，声望 −2',
        effects: [{ kind: 'add', path: 'renown', value: -2 }],
      },
    ],
  },
  {
    key: 'tax',
    need: '抱怨今年的税又加了一成',
    dueIn: 45,
    expiry: [{ kind: 'add', path: 'stability', value: -0.04 }],
    expiryNote: '税的事没人应，几户人家搬走了',
    options: [
      {
        label: '代为垫付',
        days: 5,
        cost: 220,
        hint: '出 220 铜替人垫税，安定 +0.05',
        effects: [{ kind: 'add', path: 'stability', value: 0.05 }],
      },
      {
        label: '劝他们忍',
        days: 2,
        hint: '不花钱，安定 −0.02',
        effects: [{ kind: 'add', path: 'stability', value: -0.02 }],
      },
    ],
  },
  {
    key: 'well',
    need: '说井水发苦，孩子喝了闹肚子',
    dueIn: 35,
    expiry: [{ kind: 'add', path: 'health', value: -3 }],
    expiryNote: '水没换，你自己也病了两天',
    options: [
      {
        label: '出钱淘井',
        days: 7,
        cost: 180,
        hint: '出 180 铜，安定 +0.04、健康 −1（劳累）',
        effects: [
          { kind: 'add', path: 'stability', value: 0.04 },
          { kind: 'add', path: 'health', value: -1 },
        ],
      },
      {
        label: '另找水源',
        days: 3,
        hint: '不花钱，多跑两天路',
        effects: [{ kind: 'add', path: 'stability', value: 0.01 }],
      },
    ],
  },
  {
    key: 'levy',
    need: '求你不要再征他们的马',
    dueIn: 30,
    expiry: [{ kind: 'add', path: 'stability', value: -0.05 }],
    expiryNote: '马被牵走，几户人家记恨上了',
    options: [
      {
        label: '少征一半',
        days: 4,
        hint: '不花钱，军备 −4、安定 +0.04',
        effects: [
          { kind: 'add', path: 'military', value: -4 },
          { kind: 'add', path: 'stability', value: 0.04 },
        ],
      },
      {
        label: '照旧征',
        days: 2,
        hint: '军备 +4、安定 −0.04',
        effects: [
          { kind: 'add', path: 'military', value: 4 },
          { kind: 'add', path: 'stability', value: -0.04 },
        ],
      },
    ],
  },
  {
    key: 'orphan',
    need: '托你给几个无父无母的孩子找条活路',
    dueIn: 55,
    expiry: [{ kind: 'add', path: 'renown', value: -3 }],
    expiryNote: '孩子没着落，这事在城里传开了',
    options: [
      {
        label: '收进作坊',
        days: 6,
        cost: 100,
        hint: '出 100 铜安置，声望 +5',
        effects: [{ kind: 'add', path: 'renown', value: 5 }],
      },
      {
        label: '给点口粮',
        days: 2,
        cost: 40,
        hint: '出 40 铜，声望 +2',
        effects: [{ kind: 'add', path: 'renown', value: 2 }],
      },
    ],
  },
  {
    key: 'road',
    need: '说东边的路被雨水冲了，货运不出去',
    dueIn: 40,
    expiry: [{ kind: 'add', path: 'stability', value: -0.04 }],
    expiryNote: '路没修，货运绕行，物价涨了一截',
    options: [
      {
        label: '出钱修路',
        days: 9,
        cost: 260,
        hint: '出 260 铜，安定 +0.05',
        effects: [{ kind: 'add', path: 'stability', value: 0.05 }],
      },
      {
        label: '绕道走',
        days: 2,
        hint: '不花钱，多花两天',
        effects: [{ kind: 'add', path: 'stability', value: -0.01 }],
      },
    ],
  },
  {
    key: 'feud',
    need: '请你出面调停两户人家的世仇',
    dueIn: 25,
    expiry: [{ kind: 'add', path: 'stability', value: -0.03 }],
    expiryNote: '没人调停，两家人动了手',
    options: [
      {
        label: '摆一桌和事酒',
        days: 3,
        cost: 90,
        hint: '出 90 铜，安定 +0.03、人情 +1',
        effects: [
          { kind: 'add', path: 'stability', value: 0.03 },
          { kind: 'add', path: 'favor', value: 1 },
        ],
      },
      {
        label: '让他们自己打',
        days: 1,
        hint: '不花钱，安定 −0.02',
        effects: [{ kind: 'add', path: 'stability', value: -0.02 }],
      },
    ],
  },
  {
    key: 'school',
    need: '想请人教孩子认几个字',
    dueIn: 70,
    expiry: [{ kind: 'add', path: 'renown', value: -2 }],
    expiryNote: '没人应声，学堂的事就搁下了',
    options: [
      {
        label: '请个先生',
        days: 5,
        cost: 160,
        hint: '出 160 铜，声望 +4、地区安定 +0.02',
        effects: [
          { kind: 'add', path: 'renown', value: 4 },
          { kind: 'add', path: 'stability', value: 0.02 },
        ],
      },
      {
        label: '先等等',
        days: 1,
        hint: '不花钱，什么也不发生',
        effects: [],
      },
    ],
  },
  {
    key: 'plague',
    need: '说城外有几个村子发了热病',
    dueIn: 20,
    expiry: [{ kind: 'add', path: 'health', value: -6 }],
    expiryNote: '病进了城，你也卧床几日',
    options: [
      {
        label: '请郎中施药',
        days: 5,
        cost: 240,
        hint: '出 240 铜，安定 +0.06、健康 −1',
        effects: [
          { kind: 'add', path: 'stability', value: 0.06 },
          { kind: 'add', path: 'health', value: -1 },
        ],
      },
      {
        label: '关城门',
        days: 2,
        hint: '不花钱，安定 −0.03',
        effects: [{ kind: 'add', path: 'stability', value: -0.03 }],
      },
    ],
  },
  {
    key: 'prison',
    need: '求你放一个关了三年的小偷',
    dueIn: 30,
    expiry: [{ kind: 'add', path: 'renown', value: -2 }],
    expiryNote: '人没放，他家里人四处说你冷硬',
    options: [
      {
        label: '放人',
        days: 2,
        hint: '声望 −1、安定 +0.02',
        effects: [
          { kind: 'add', path: 'renown', value: -1 },
          { kind: 'add', path: 'stability', value: 0.02 },
        ],
      },
      {
        label: '照律办',
        days: 1,
        hint: '声望 +1',
        effects: [{ kind: 'add', path: 'renown', value: 1 }],
      },
    ],
  },
  {
    key: 'market',
    need: '想请你给集市定个开市的规矩',
    dueIn: 45,
    expiry: [{ kind: 'add', path: 'stability', value: -0.03 }],
    expiryNote: '规矩没定，集市为摊位吵了一架',
    options: [
      {
        label: '定三条规矩',
        days: 4,
        hint: '安定 +0.04，声望 +2',
        effects: [
          { kind: 'add', path: 'stability', value: 0.04 },
          { kind: 'add', path: 'renown', value: 2 },
        ],
      },
      {
        label: '让他们商量',
        days: 1,
        hint: '不花钱，安定 −0.01',
        effects: [{ kind: 'add', path: 'stability', value: -0.01 }],
      },
    ],
  },
  {
    key: 'funeral',
    need: '说街口的老兵死了，没人给他下葬',
    dueIn: 25,
    expiry: [{ kind: 'add', path: 'renown', value: -3 }],
    expiryNote: '老兵草草埋了，这事让人心凉',
    options: [
      {
        label: '出钱办丧事',
        days: 3,
        cost: 70,
        hint: '出 70 铜，声望 +4',
        effects: [{ kind: 'add', path: 'renown', value: 4 }],
      },
      {
        label: '当作没看见',
        days: 1,
        hint: '声望 −2',
        effects: [{ kind: 'add', path: 'renown', value: -2 }],
      },
    ],
  },
];

const FRAMINGS: readonly Framing[] = [
  { key: 'elder', who: '几位乡老', tone: '话说得慢，眼睛一直看着地' },
  { key: 'merchant', who: '两个行商', tone: '先算了一遍账，才开口' },
  { key: 'crowd', who: '一群人', tone: '挤在门口，谁也不肯先走' },
  { key: 'clerk', who: '一个书吏', tone: '带着纸笔，像是来存证的' },
];

/** 模板总数 = ASKS × FRAMINGS。 */
export function petitionTemplateCount(): number {
  return ASKS.length * FRAMINGS.length;
}

/** 某地区能摆出的请愿实例数（每个模板一条）。 */
export function petitionInstanceCount(state: WorldState): number {
  return petitionTemplateCount() * sortedIds(state.regions).length;
}

function effectsOf(ask: Ask, optionIndex: number): Effect[] {
  const option = ask.options[optionIndex];
  return option ? [...option.effects] : [];
}

/** 按模板生成一条请愿；`slot` 决定地区与措辞。 */
function petition(
  state: WorldState,
  ask: Ask,
  framing: Framing,
  regionId: string,
): PetitionCandidate {
  const region = state.regions[regionId];
  const name = region?.name ?? '此地';
  const options: AgendaOption[] = ask.options.map((option, index) => ({
    ...option,
    id: `${ask.key}_${index}`,
    effects: effectsOf(ask, index),
  }));
  return {
    origin: 'world',
    from: { scope: 'region', id: regionId, name },
    title: `${name}的${framing.who}`,
    body: `${framing.tone}：${name}的${framing.who}${ask.need}。`,
    dueIn: ask.dueIn,
    expiry: ask.expiry,
    expiryNote: ask.expiryNote,
    options,
    certainty: 0,
    rank: 1,
  };
}

/** 每月抽两条请愿摆上桌（按种子与日期可复现）。 */
export function petitionCandidates(state: WorldState, roll: () => number): PetitionCandidate[] {
  const regions = sortedIds(state.regions);
  if (regions.length === 0) return [];
  const picked: PetitionCandidate[] = [];
  const used = new Set<string>();
  for (let attempt = 0; attempt < 8 && picked.length < 2; attempt += 1) {
    const ask = ASKS[Math.floor(roll() * ASKS.length) % ASKS.length]!;
    const framing = FRAMINGS[Math.floor(roll() * FRAMINGS.length) % FRAMINGS.length]!;
    const regionId = regions[Math.floor(roll() * regions.length) % regions.length]!;
    const key = `${ask.key}:${regionId}`;
    if (used.has(key)) continue;
    used.add(key);
    picked.push(petition(state, ask, framing, regionId));
  }
  return picked;
}

/** 供测试与 lint 用的全部实例（不做随机，逐模板逐地区铺开）。 */
export function allPetitions(state: WorldState): PetitionCandidate[] {
  const out: PetitionCandidate[] = [];
  for (const regionId of sortedIds(state.regions)) {
    for (const ask of ASKS) {
      for (const framing of FRAMINGS) out.push(petition(state, ask, framing, regionId));
    }
  }
  return out;
}

export type { Random };
