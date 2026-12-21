// Author: Ethan
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterSessions, isDate, sessionModels } from '../../src/session-filter';
import type { Session } from '../../src/shared';
const session = (id: string, model: string | null, lastActivity: string): Session => ({ id, model, lastActivity, status: 'Unavailable', total: null, latest: null, context: null, compactions: [], parentId: null, provenance: null, warnings: [] });
const all = [session('one', 'gpt-a', '2026-12-02T05:00:00.000Z'), session('two', 'gpt-b', '2026-12-03T12:00:00.000Z'), session('three', null, '2026-12-04T12:00:00.000Z')];
const ids = (filter: object, names?: (s: Session) => (string | undefined)[]) => filterSessions(all, { timeZone: 'UTC', ...filter }, names).map(s => s.id);

test('search needs every term and covers IDs, models and supplied names', () => {
  assert.deepEqual(ids({}), ['one', 'two', 'three']);
  assert.deepEqual(ids({ search: ' GPT  tw ' }), ['two']);
  assert.deepEqual(ids({ search: 'contract' }, s => [s.id === 'one' ? 'Contract review' : undefined]), ['one']);
  assert.deepEqual(ids({ search: 'contract' }), []);
});
test('model filter separates any, named and unknown models', () => {
  assert.deepEqual(ids({ model: 'gpt-a' }), ['one']); assert.deepEqual(ids({ model: null }), ['three']);
  assert.deepEqual(ids({ model: 'unknown' }), []); assert.deepEqual(sessionModels(all), ['gpt-a', 'gpt-b', null]);
});
test('dates are inclusive calendar days in the chosen zone', () => {
  assert.deepEqual(ids({ from: '2026-12-02', to: '2026-12-03' }), ['one', 'two']);
  assert.deepEqual(ids({ from: '2026-12-02', to: '2026-12-02', timeZone: 'America/Los_Angeles' }), [], '05:00 UTC is still December 1 in Los Angeles');
  assert.deepEqual(ids({ to: '2026-12-01', timeZone: 'America/Los_Angeles' }), ['one']);
  assert.equal(isDate('2026-02-30'), false); assert.equal(isDate('2026-02-28'), true); assert.equal(isDate('today'), false);
});
