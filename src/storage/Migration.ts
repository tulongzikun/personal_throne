/**
 * 存档格式迁移。
 *
 * 两条版本线互不干扰：
 * - `formatVersion`：存档外壳（信封）的结构版本，本文件负责；
 * - `schemaVersion`：`WorldState` 的字段版本，由 `WorldState.ts` 的 `SCHEMA_VERSION` 定义。
 *
 * 迁移函数一律"纯函数 + 逐级升版"：v1 → v2 → v3，每步只做一件事，
 * 便于回归测试与问题定位。当前只有 v1，后续新增版本时在这里追加。
 */

import { SCHEMA_VERSION, type WorldState } from '../core/WorldState';
import type { SaveEnvelope } from './SaveManager';

export class SaveError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'SaveError';
  }
}

/** 当前信封结构版本。 */
export const SAVE_FORMAT_VERSION = 16;
export const SAVE_FORMAT = 'throne-and-gold-save';

interface LegacyState extends Record<string, unknown> {
  meta?: { schemaVersion?: number };
}

/**
 * 把任意读入的原始对象升到当前信封版本。
 * 兼容两种历史形态：
 * - 裸 `WorldState`（早期手写存档）；
 * - 已带信封但 `formatVersion` 落后。
 */
export function migrateSave(raw: unknown, savedAt = 0): SaveEnvelope {
  if (typeof raw !== 'object' || raw === null) {
    throw new SaveError('存档内容不是对象');
  }
  const record = raw as Record<string, unknown>;

  if (record['format'] === SAVE_FORMAT) {
    const version = Number(record['formatVersion'] ?? 1);
    if (!Number.isInteger(version) || version < 1) {
      throw new SaveError(`未知的存档格式版本 ${String(record['formatVersion'])}`);
    }
    if (version > SAVE_FORMAT_VERSION) {
      throw new SaveError(`存档来自更新的版本（formatVersion ${version}），请升级游戏`);
    }
    const rawState = record['state'] as Record<string, unknown> | undefined;
    const rawSchema = Number(
      (rawState?.['meta'] as Record<string, unknown> | undefined)?.['schemaVersion'] ?? 0,
    );
    const state = migrateWorldState(record['state']);
    // 发生过跨版本迁移时，旧哈希对应的已经不是同一份状态，丢弃它而不是报"文件损坏"。
    // 但没有发生迁移、又没有哈希的存档无法证明未被篡改，一律拒绝：
    // 早期实现里"空哈希跳过校验"等于给了一条免检通道。
    const rawHash = typeof record['hash'] === 'string' ? record['hash'] : '';
    if (rawSchema === SCHEMA_VERSION && rawHash.length === 0) {
      throw new SaveError('存档缺少完整性校验，无法确认未被修改');
    }
    const hash = rawSchema === SCHEMA_VERSION ? rawHash : '';
    return {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      contentVersion: String(record['contentVersion'] ?? state.meta.contentVersion),
      savedAt: Number(record['savedAt'] ?? savedAt),
      seed: String(record['seed'] ?? state.meta.seed),
      day: Number(record['day'] ?? state.clock.day),
      hash,
      state,
    };
  }

  // 裸 WorldState：包装成当前信封。
  const state = migrateWorldState(record);
  return {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    contentVersion: state.meta.contentVersion,
    savedAt,
    seed: state.meta.seed,
    day: state.clock.day,
    hash: '',
    state,
  };
}

/** 空的世界统计（v2 新增）。 */
function emptyStats(): Record<string, number> {
  return {
    bankruptcies: 0,
    restructurings: 0,
    splits: 0,
    mergers: 0,
    founded: 0,
    dissolved: 0,
    contractDefaults: 0,
    priceDeviationSum: 0,
    priceSamples: 0,
    tariffRevenue: 0,
    tradeRevenue: 0,
    tradeCost: 0,
    profitTotal: 0,
    dividendsPaid: 0,
    orgCountSum: 0,
    orgCountSamples: 0,
    policyProposals: 0,
    policyChanges: 0,
    policyCost: 0,
    minPolicyIntervalDays: 0,
    polityChanges: 0,
  };
}

/**
 * v1 → v2（M2 组织与经济）：补齐契约、在途货运、市场份额、四类风险与生命周期字段。
 * 只填补缺失字段，不覆盖已有值，因此对"半新半旧"的存档也安全。
 */
function migrateV1toV2(raw: Record<string, unknown>): void {
  const organizations = (raw['organizations'] ?? {}) as Record<string, Record<string, unknown>>;
  let maxNpc = 0;
  for (const [id, org] of Object.entries(organizations)) {
    const match = /^o_npc_(\d+)$/.exec(id);
    if (match) maxNpc = Math.max(maxNpc, Number(match[1]));
    org['origin'] ??= match ? 'npc' : 'content';
    org['lastMonthProfit'] ??= 0;
    org['lastMonthTax'] ??= 0;
    org['lastMonthTransport'] ??= 0;
    org['lastMonthTariff'] ??= 0;
    org['lastMonthTradeRevenue'] ??= 0;
    org['unpaidWages'] ??= 0;
    org['distressMonths'] ??= 0;
    org['graceUntilDay'] ??= 0;
    org['restructureUntilDay'] ??= 0;
    org['marketShare'] ??= 0;
    org['priceIndex'] ??= 1;
    org['risk'] ??= { split: 0, bankruptcy: 0, corruption: 0, unrest: 0 };
    org['tradeInvestment'] ??= 0;
    org['tradeRevenue'] ??= 0;
    org['tradeCost'] ??= 0;
    org['liquidation'] ??= null;
  }

  const markets = (raw['markets'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const market of Object.values(markets)) {
    market['shareByOrg'] ??= {};
    market['routeOwnerId'] ??= null;
  }

  // 早期存档把 contracts 写成数组：只补字段不换容器的话，读档后非空数组读不进、
  // 空数组又会在第一次签约时丢掉新契约。这里先归一化成以 id 为键的对象。
  const rawContracts = raw['contracts'] ?? {};
  let contracts: Record<string, unknown>[];
  if (Array.isArray(rawContracts)) {
    const normalized: Record<string, unknown> = {};
    rawContracts.forEach((item, index) => {
      const contract = (item ?? {}) as Record<string, unknown>;
      const id = typeof contract['id'] === 'string' ? contract['id'] : `contract_${index}`;
      contract['id'] = id;
      normalized[id] = contract;
    });
    raw['contracts'] = normalized;
    contracts = Object.values(normalized) as Record<string, unknown>[];
  } else {
    contracts = Object.values(rawContracts as Record<string, unknown>) as Record<string, unknown>[];
  }
  for (const contract of contracts) {
    contract['principal'] ??= contract['value'] ?? 0;
    contract['collateral'] ??= 0;
    contract['rateMonthly'] ??= 0;
    contract['nextDueDay'] ??= contract['endDay'] ?? 0;
    contract['installments'] ??= 1;
    contract['paidInstallments'] ??= 0;
    contract['quantity'] ??= 1;
    contract['unitPrice'] ??= 0;
    contract['penaltyRate'] ??= 0;
    contract['goodId'] ??= null;
  }

  raw['shipments'] ??= {};
  raw['contractSeq'] ??= 0;
  raw['orgSeq'] ??= maxNpc;
  raw['stats'] ??= emptyStats();
}

/** v2 → v3（M3 国家与政策）：补齐政策冷却、政体压力、内阁路线与进口计价字段。 */
function migrateV2toV3(raw: Record<string, unknown>): void {
  const countries = (raw['countries'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const country of Object.values(countries)) {
    country['policyCooldowns'] ??= {};
    country['polityPressureMonths'] ??= 0;
    country['lastPolityChangeDay'] ??= 0;
    country['cabinetAction'] ??= null;
    country['cabinetUtility'] ??= 0;
    country['succession'] ??= country['polity'] === 'republic' ? 'elective' : 'primogeniture';
    country['offices'] ??= [];
  }

  const markets = (raw['markets'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const market of Object.values(markets)) {
    market['importedUnits'] ??= 0;
  }

  const stats = raw['stats'];
  if (stats && typeof stats === 'object') {
    const record = stats as Record<string, unknown>;
    record['policyProposals'] ??= 0;
    record['policyChanges'] ??= 0;
    record['policyCost'] ??= 0;
    record['minPolicyIntervalDays'] ??= 0;
    record['polityChanges'] ??= 0;
  } else {
    raw['stats'] = emptyStats();
  }

  raw['characterSeq'] ??= 0;
}

/** v3 → v4（M4 人物档案）：补齐六维、阵营、信仰、地点、家系与家族表。 */
function migrateV3toV4(raw: Record<string, unknown>): void {
  raw['families'] ??= {};
  const characters = (raw['characters'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const character of Object.values(characters)) {
    const age = Number(character['age'] ?? 0);
    character['sex'] ??= 'male';
    character['birthYear'] ??= -age;
    character['generation'] ??= 1;
    character['familyId'] ??= null;
    character['parentIds'] ??= [null, null];
    character['spouseId'] ??= null;
    character['attributes'] ??= {
      physique: 10,
      agility: 10,
      intellect: 10,
      willpower: 10,
      perception: 10,
      charisma: 10,
    };
    character['alignment'] ??= { law: 0, good: 0 };
    character['faith'] ??= null;
    character['homeRegionId'] ??= character['regionId'] ?? '';
    character['location'] ??= {
      regionId: character['regionId'] ?? '',
      site: 'city',
      sinceDay: 0,
    };
    character['offices'] ??= [];
  }
}

/** v12 → v13：P3 议程与计划。旧档没有这两张表，补空表与计数。 */
function migrateV12toV13(raw: Record<string, unknown>): void {
  raw['agendas'] ??= {};
  raw['schemes'] ??= {};
  raw['agendaSeq'] ??= 0;
  raw['schemeSeq'] ??= 0;
  const stats = raw['stats'];
  if (stats && typeof stats === 'object') {
    const record = stats as Record<string, unknown>;
    record['agendasOpened'] ??= 0;
    record['agendasResolved'] ??= 0;
    record['agendasExpired'] ??= 0;
    record['schemesStarted'] ??= 0;
    record['schemesCompleted'] ??= 0;
  }
}

/** v13 → v14：P4 对手与情报。旧档补空表与计数。 */
function migrateV13toV14(raw: Record<string, unknown>): void {
  raw['rivals'] ??= {};
  raw['intel'] ??= {};
  raw['rivalSeq'] ??= 0;
  const stats = raw['stats'];
  if (stats && typeof stats === 'object') {
    const record = stats as Record<string, unknown>;
    record['rivalVictories'] ??= 0;
    record['rivalMoves'] ??= 0;
    record['intelUpgrades'] ??= 0;
    record['intelDecays'] ??= 0;
    record['rivalCounters'] ??= 0;
  }
}

/** v14 → v15：P5 承诺/信用/负债。旧档补空表、默认信用与统计。 */
function migrateV14toV15(raw: Record<string, unknown>): void {
  raw['pledges'] ??= {};
  raw['pledgeSeq'] ??= 0;
  raw['credit'] ??= 70;
  raw['debtSinceDay'] ??= 0;
  const stats = raw['stats'];
  if (stats && typeof stats === 'object') {
    const record = stats as Record<string, unknown>;
    record['pledgesFulfilled'] ??= 0;
    record['pledgesDefaulted'] ??= 0;
    record['pledgesExtended'] ??= 0;
    record['healthWarnings'] ??= 0;
  }
}

/** v15 → v16：P7 关系、人情、声望、合法性与王朝。旧档补缺省值。 */
function migrateV15toV16(raw: Record<string, unknown>): void {
  raw['lastGiftDay'] ??= 0;
  raw['successions'] ??= {};
  raw['successionSeq'] ??= 0;
  raw['disputes'] ??= {};
  const characters = raw['characters'];
  if (characters && typeof characters === 'object') {
    for (const character of Object.values(characters as Record<string, Record<string, unknown>>)) {
      character['renown'] ??= 0;
      character['favor'] ??= 0;
      character['legitimacy'] ??= 0.5;
      character['education'] ??= null;
      character['heirDesignated'] ??= false;
      character['educationCount'] ??= 0;
      character['educationDay'] ??= 0;
    }
  }
  const stats = raw['stats'];
  if (stats && typeof stats === 'object') {
    const record = stats as Record<string, unknown>;
    record['marriages'] ??= 0;
    record['births'] ??= 0;
    record['successions'] ??= 0;
    record['disputes'] ??= 0;
  }
}

/** v4 → v5：补生涯阶梯字段（关系网不需要新字段，复用现有 relations）。 */
function migrateV11toV12(raw: Record<string, unknown>): void {
  // v12 引入"灭国"状态：没有领土的国家计数 60 个月后灭亡，不允许复活。
  const countries = raw['countries'];
  if (!countries || typeof countries !== 'object') return;
  for (const country of Object.values(countries as Record<string, Record<string, unknown>>)) {
    country['vacantMonths'] ??= 0;
    country['extinct'] ??= false;
  }
}

function migrateV10toV11(raw: Record<string, unknown>): void {
  // v11 引入国债债权人：旧档把已有债务记到本国最大的银行/组织名下，避免凭空消失。
  const countries = raw['countries'];
  if (!countries || typeof countries !== 'object') return;
  for (const country of Object.values(countries as Record<string, Record<string, unknown>>)) {
    if (country['creditors'] && typeof country['creditors'] === 'object') continue;
    country['creditors'] = {};
  }
}

function migrateV9toV10(raw: Record<string, unknown>): void {
  // v10 引入"在岗"判定：记录最近一次亲自出手的日期（0 = 从未出手）。
  const characters = raw['characters'];
  if (characters && typeof characters === 'object') {
    for (const character of Object.values(characters as Record<string, Record<string, unknown>>)) {
      if (typeof character['lastActionDay'] !== 'number') character['lastActionDay'] = 0;
    }
  }
}

function migrateV8toV9(raw: Record<string, unknown>): void {
  // v9 引入市场考察：记录的是一次性情报到期日。
  if (raw['inspections'] === undefined) raw['inspections'] = {};
}

function migrateV7toV8(raw: Record<string, unknown>): void {
  // v8 引入个人行动：健康、每月行动力、银行存款。
  const characters = (raw['characters'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const character of Object.values(characters)) {
    if (typeof character['health'] !== 'number') character['health'] = 100;
    if (typeof character['actionPoints'] !== 'number') character['actionPoints'] = 3;
    if (character['deposits'] === undefined) character['deposits'] = {};
  }
}

function migrateV6toV7(raw: Record<string, unknown>): void {
  // v7 引入战争：国家交战列表/厌战、地区占领与围城、军队训练与统帅。
  const countries = (raw['countries'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const country of Object.values(countries)) {
    if (!Array.isArray(country['atWarWith'])) country['atWarWith'] = [];
    if (typeof country['warStartDay'] !== 'number') country['warStartDay'] = 0;
    if (typeof country['warExhaustion'] !== 'number') country['warExhaustion'] = 0;
  }
  const regions = (raw['regions'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const region of Object.values(regions)) {
    if (region['occupiedBy'] === undefined) region['occupiedBy'] = null;
    if (typeof region['siegeProgress'] !== 'number') region['siegeProgress'] = 0;
  }
  const armies = (raw['armies'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const army of Object.values(armies)) {
    if (typeof army['training'] !== 'number') army['training'] = 0.35;
    if (army['commanderId'] === undefined) army['commanderId'] = null;
    if (army['stance'] === undefined) army['stance'] = 'defend';
    if (army['targetRegionId'] === undefined) army['targetRegionId'] = null;
  }
  raw['meta'] = raw['meta'] ?? {};
}

function migrateV5toV6(raw: Record<string, unknown>): void {
  // v6 引入「抉择挂起」队列：旧存档没有待决事件。
  if (!Array.isArray(raw['pendingChoices'])) raw['pendingChoices'] = [];
  raw['meta'] = raw['meta'] ?? {};
}

function migrateV4toV5(raw: Record<string, unknown>): void {
  const characters = (raw['characters'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const character of Object.values(characters)) {
    character['careerRank'] ??= 0;
    character['careerSinceDay'] ??= 0;
  }
}

/** 把 `WorldState` 从它的 `schemaVersion` 升到当前版本。 */
/** 契约容器归一化：数组 → 以 id 为键的对象（不改写已有对象的键）。 */
function normalizeContracts(state: Record<string, unknown>): void {
  const rawContracts = state['contracts'];
  if (!Array.isArray(rawContracts)) return;
  const normalized: Record<string, unknown> = {};
  rawContracts.forEach((item, index) => {
    const contract = (item ?? {}) as Record<string, unknown>;
    const id = typeof contract['id'] === 'string' ? contract['id'] : `contract_${index}`;
    contract['id'] = id;
    normalized[id] = contract;
  });
  state['contracts'] = normalized;
}

export function migrateWorldState(raw: unknown): WorldState {
  if (typeof raw !== 'object' || raw === null) {
    throw new SaveError('存档中缺少世界状态');
  }
  const state = raw as LegacyState & Record<string, unknown>;
  let version = Number(state.meta?.schemaVersion ?? 0);
  if (!Number.isInteger(version) || version < 1) {
    throw new SaveError('世界状态缺少合法的 schemaVersion');
  }
  if (version > SCHEMA_VERSION) {
    throw new SaveError(`存档 schemaVersion ${version} 高于当前 ${SCHEMA_VERSION}`);
  }
  normalizeContracts(state);

  while (version < SCHEMA_VERSION) {
    if (version === 1) {
      migrateV1toV2(state);
      version = 2;
      continue;
    }
    if (version === 2) {
      migrateV2toV3(state);
      version = 3;
      continue;
    }
    if (version === 3) {
      migrateV3toV4(state);
      version = 4;
      continue;
    }
    if (version === 4) {
      migrateV4toV5(state);
      version = 5;
      continue;
    }
    if (version === 5) {
      migrateV5toV6(state);
      version = 6;
      continue;
    }
    if (version === 6) {
      migrateV6toV7(state);
      version = 7;
      continue;
    }
    if (version === 7) {
      migrateV7toV8(state);
      version = 8;
      continue;
    }
    if (version === 8) {
      migrateV8toV9(state);
      version = 9;
      continue;
    }
    if (version === 9) {
      migrateV9toV10(state);
      version = 10;
      continue;
    }
    if (version === 10) {
      migrateV10toV11(state);
      version = 11;
      continue;
    }
    if (version === 11) {
      migrateV11toV12(state);
      version = 12;
      continue;
    }
    if (version === 12) {
      migrateV12toV13(state);
      version = 13;
      continue;
    }
    if (version === 13) {
      migrateV13toV14(state);
      version = 14;
      continue;
    }
    if (version === 14) {
      migrateV14toV15(state);
      version = 15;
      continue;
    }
    if (version === 15) {
      migrateV15toV16(state);
      version = 16;
      continue;
    }
    throw new SaveError(`缺少 v${version} → v${SCHEMA_VERSION} 的迁移步骤`);
  }

  const meta = state.meta;
  if (meta) meta.schemaVersion = SCHEMA_VERSION;
  return state as unknown as WorldState;
}
