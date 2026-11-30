/** P8 内容 lint：现有内容 0 错误，且坏内容会被抓住。 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 脚本是 ESM，无类型声明
import { lintContent } from '../scripts/content-lint.mjs';

describe('内容 lint', () => {
  it('现有 90 条事件全部合规', () => {
    const { counts, issues } = lintContent();
    expect(counts.events).toBeGreaterThanOrEqual(90);
    expect(counts.errors, JSON.stringify(issues.slice(0, 5))).toBe(0);
  });

  it('正文过长、替玩家做决定、坏路径、断链都会被报出来', () => {
    const dir = mkdtempSync(join(tmpdir(), 'content-lint-'));
    writeFileSync(
      join(dir, 'bad.json'),
      JSON.stringify([
        {
          id: 'ev_bad',
          text: { title: '太长的标题'.repeat(5), body: '这段正文被故意写得很长'.repeat(10) },
          effects: [{ kind: 'add', path: 'player.renown', value: 1 }],
          followUps: [{ eventId: 'ev_missing', delayDays: 3, chance: 0.5 }],
          choices: [
            { id: 'a', label: '这是推荐你去做的一个很长的选项', effects: [{ kind: 'nope' }] },
          ],
        },
      ]),
      'utf8',
    );
    const { counts, issues } = lintContent(dir);
    const messages = issues.map((issue: { message: string }) => issue.message).join('\n');
    expect(counts.errors).toBeGreaterThanOrEqual(5);
    expect(messages).toContain('标题');
    expect(messages).toContain('正文');
    expect(messages).toContain('推荐');
    expect(messages).toContain('绝对前缀');
    expect(messages).toContain('不存在的事件');
    expect(messages).toContain('未知效果 kind');
  });
});
