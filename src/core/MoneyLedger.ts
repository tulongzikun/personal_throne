/* 货币审计账本：只记数，不动钱。
 *
 * W9 的口径是「铸造 − 销毁 = ΔM2」。先把每笔钱的来去记下来，才谈得上调参数：
 * 没有这张表，任何平衡调整都是盲调（见 docs/w9-money-diagnosis.md）。
 * 账本是进程内全局的，脚本每次运行前 resetLedger()。
 */

const minted = new Map<string, number>();
const burned = new Map<string, number>();

function add(map: Map<string, number>, kind: string, amount: number): void {
  if (!Number.isFinite(amount) || amount === 0) return;
  map.set(kind, (map.get(kind) ?? 0) + amount);
}

/** 记一笔「凭空多出来的钱」（卖货收钱但没人付账、国家印钱等）。 */
export function ledgerMint(kind: string, amount: number): void {
  add(minted, kind, Math.round(amount));
}

/** 记一笔「凭空消失的钱」（原料、杂项、利息付给不存在的对象等）。 */
export function ledgerBurn(kind: string, amount: number): void {
  add(burned, kind, Math.round(amount));
}

/** 记一笔「在某处被扣掉、却没有进任何人账户」的支出。 */
export function ledgerLeak(kind: string, amount: number): void {
  add(burned, kind, Math.round(amount));
}

export function resetLedger(): void {
  minted.clear();
  burned.clear();
}

export function ledgerSnapshot(): {
  minted: Record<string, number>;
  burned: Record<string, number>;
  mintTotal: number;
  burnTotal: number;
  net: number;
} {
  const mintObj = Object.fromEntries(
    [...minted.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  );
  const burnObj = Object.fromEntries(
    [...burned.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  );
  const mintTotal = [...minted.values()].reduce((sum, value) => sum + value, 0);
  const burnTotal = [...burned.values()].reduce((sum, value) => sum + value, 0);
  return { minted: mintObj, burned: burnObj, mintTotal, burnTotal, net: mintTotal - burnTotal };
}
