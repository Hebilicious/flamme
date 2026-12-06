import { globSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

/** Project only model settings and provider usage from this run's persisted DSH sessions. */
export function sessionUsage(sessionId, app) {
  const root = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'sessions');
  const [match] = globSync('*/' + sessionId + '/session.v4.jsonl.zstd', { cwd: root });
  if (!match) throw new Error('DSH usage log missing for ' + sessionId);
  const group = join(root, dirname(dirname(match)));
  const usage = [];
  for (const file of globSync('*/session.v4.jsonl.zstd', { cwd: group })) {
    const lines = execFileSync('zstd', ['-dc', join(group, file)], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .trim()
      .split('\n');
    const header = JSON.parse(lines[0]);
    if (header.cwd !== app) throw new Error('Unexpected DSH session directory');
    const calls = [];
    const models = new Set();
    for (const line of lines.slice(1)) {
      const { type, data } = JSON.parse(line);
      if (type === 'request/header') {
        const { provider, model, reasoningEffort } = data.header.config;
        models.add([provider, model, reasoningEffort].join('/'));
      }
      if (type === 'assistant/message' || type === 'assistant/attempt') {
        calls.push(
          data.usage ?? data.stream?.findLast((chunk) => chunk.type === 'usage')?.usage ?? null,
        );
      }
    }
    usage.push({
      session: header.id,
      parent: header.parentSession ?? null,
      models: [...models],
      calls,
    });
  }
  const sessions = new Set([sessionId]);
  for (let i = 0; i < usage.length; i++)
    for (const row of usage) if (sessions.has(row.parent)) sessions.add(row.session);
  const related = usage.filter((row) => sessions.has(row.session));
  const calls = related.flatMap((row) => row.calls);
  const totals = {};
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens']) {
    totals[key] =
      calls.length &&
      calls.every((call) => call && (key === 'cacheReadTokens' || Number.isFinite(call[key])))
        ? calls.reduce((sum, call) => sum + (call[key] ?? 0), 0)
        : null;
  }
  return { ...totals, sessions: related, modelCalls: calls.length };
}
