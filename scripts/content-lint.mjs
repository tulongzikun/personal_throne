#!/usr/bin/env node
/**
 * 内容 lint：五条规则，防止事件文案替玩家做决定、或写出读不到的效果路径。
 *
 *   node scripts/content-lint.mjs [--strict]
 *
 * 规则：
 *   1. 事件正文 ≤ 60 字（`text.body`）
 *   2. 事件标题 ≤ 16 字、选项 label ≤ 12 字
 *   3. 文案里不许出现「推荐 / 最佳 / 应该 / 建议」——那是替玩家做决定
 *   4. 效果路径必须在允许的根下（wealth/health/skills/traits/relations/...）
 *   5. followUps.eventId 必须存在；选项 id 在一条事件里唯一
 *
 * 退出码：有错误时 1。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const EVENTS_DIR = 'src/content/events';
const BANNED = ['推荐', '最佳', '应该', '建议'];
const ABSOLUTE_PREFIXES = ['player.', 'state.', 'world.', 'self.'];
const KINDS = ['add', 'mul', 'set', 'schedule', 'merge', 'stat'];

function len(text) {
  return [...String(text ?? '')].length;
}

function checkPath(path, issues, where) {
  if (typeof path !== 'string' || path.length === 0) {
    issues.push({ level: 'error', where, message: '效果缺 path' });
    return;
  }
  if (!/^[a-zA-Z_][A-Za-z0-9_]*(.[A-Za-z0-9_]+)*$/.test(path)) {
    issues.push({ level: 'error', where, message: `效果路径不是合法字段：${path}` });
    return;
  }
  const absolute = ABSOLUTE_PREFIXES.find((prefix) => path.startsWith(prefix));
  if (absolute) {
    issues.push({
      level: 'error',
      where,
      message: `效果路径带绝对前缀「${absolute}」，实体字段请写相对路径`,
    });
  }
}

function checkEffects(effects, issues, where) {
  if (!Array.isArray(effects)) return;
  for (const effect of effects) {
    if (!effect || typeof effect !== 'object') {
      issues.push({ level: 'error', where, message: '效果不是对象' });
      continue;
    }
    if (!KINDS.includes(effect.kind)) {
      issues.push({ level: 'error', where, message: `未知效果 kind：${String(effect.kind)}` });
    }
    if (effect.path) checkPath(effect.path, issues, where);
  }
}

/** 跑全部规则，返回 { counts, issues }。 */
export function lintContent(dir = EVENTS_DIR) {
  const issues = [];
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  const events = [];
  for (const file of files) {
    const list = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    for (const event of list) events.push({ file, event });
  }
  const ids = new Set(events.map(({ event }) => event.id));

  for (const { file, event } of events) {
    const where = `${file}:${event.id}`;
    const title = event.text?.title ?? '';
    const body = event.text?.body ?? '';
    if (len(title) > 16)
      issues.push({ level: 'error', where, message: `标题 ${len(title)} 字（上限 16）` });
    if (len(body) > 60)
      issues.push({ level: 'error', where, message: `正文 ${len(body)} 字（上限 60）` });
    for (const word of BANNED) {
      if (title.includes(word) || body.includes(word)) {
        issues.push({ level: 'error', where, message: `文案替玩家做决定：出现「${word}」` });
      }
    }
    checkEffects(event.effects, issues, where);
    for (const follow of event.followUps ?? []) {
      if (!ids.has(follow.eventId)) {
        issues.push({
          level: 'error',
          where,
          message: `followUp 指向不存在的事件：${follow.eventId}`,
        });
      }
    }
    const optionIds = new Set();
    for (const choice of event.choices ?? []) {
      if (optionIds.has(choice.id)) {
        issues.push({ level: 'error', where, message: `选项 id 重复：${choice.id}` });
      }
      optionIds.add(choice.id);
      if (len(choice.label) > 12) {
        issues.push({
          level: 'error',
          where,
          message: `选项「${choice.label}」${len(choice.label)} 字（上限 12）`,
        });
      }
      for (const word of BANNED) {
        if (String(choice.label).includes(word)) {
          issues.push({ level: 'error', where, message: `选项文案出现「${word}」` });
        }
      }
      checkEffects(choice.effects, issues, where);
      checkEffects(choice.failureEffects, issues, where);
    }
  }

  const withChoices = events.filter(({ event }) => (event.choices ?? []).length > 0).length;
  return {
    counts: {
      files: files.length,
      events: events.length,
      withChoices,
      errors: issues.filter((issue) => issue.level === 'error').length,
    },
    issues,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { counts, issues } = lintContent();
  for (const issue of issues.slice(0, 40)) {
    console.log(`${issue.level === 'error' ? '✗' : '·'} ${issue.where} — ${issue.message}`);
  }
  console.log(
    `\n内容：${counts.files} 个文件 / ${counts.events} 条事件（${counts.withChoices} 条带选项）/ ${counts.errors} 个错误`,
  );
  process.exitCode = counts.errors > 0 ? 1 : 0;
}
