import test from 'node:test';
import assert from 'node:assert/strict';
import { seedState, projects, newTasks, resolveDecision, retryTask, advanceDemo, mockAdapter } from '../src/model.js';

test('批量创建去重，并为所有新任务分配唯一 ID 与明确演示状态', () => {
  const state = seedState();
  const created = newTasks(state, ['gsplat', 'gsplat', 'llama'], { budget: 25, agent: 'Claude Code' });
  assert.equal(created.length, 2);
  assert.equal(new Set(state.tasks.map(t => t.id)).size, state.tasks.length);
  assert.deepEqual(created.map(t => t.projectId), ['gsplat', 'llama']);
  for (const task of created) {
    assert.equal(task.state, 'queued');
    assert.equal(task.agent, 'Claude Code');
    assert.equal(task.budget, 25);
    assert.equal(task.spent, 0);
    assert.equal(task.resource, '按需分配');
    assert.match(task.events[0], /演示任务.*不会申请真实算力/);
  }
});

test('批量校验失败保持原子性，不留下部分任务', () => {
  const state = seedState();
  const before = structuredClone(state);
  for (const ids of [[], ['gsplat', 'missing'], ['gsplat', 'thrust'], ['gsplat', 'flash']]) {
    assert.throws(() => newTasks(state, ids));
    assert.deepEqual(state, before);
  }
  assert.equal(projects.find(p => p.id === 'thrust').archived, true);
});

test('预算与 Agent 输入边界校验不修改状态', () => {
  const state = seedState();
  const before = structuredClone(state);
  for (const budget of [0, -1, 0.5, NaN, Infinity, 10001, 'unknown']) {
    assert.throws(() => newTasks(state, ['gsplat'], { budget }));
    assert.deepEqual(state, before);
  }
  assert.throws(() => newTasks(state, ['gsplat'], { agent: 'unknown' }));
  assert.deepEqual(state, before);
  assert.equal(newTasks(state, ['gsplat'], { budget: 1 })[0].budget, 1);
});

test('拒绝追加预算结束任务，预算不变且不能重复决策', () => {
  const state = seedState();
  const task = state.tasks.find(t => t.id === 'MX-1045');
  const originalBudget = task.budget;
  resolveDecision(state, 'DEC-1045', 'reject');
  assert.equal(task.state, 'cancelled');
  assert.equal(task.budget, originalBudget);
  assert.equal(state.decisions[0].status, 'rejected');
  const after = structuredClone(state);
  assert.throws(() => resolveDecision(state, 'DEC-1045', 'approve'));
  assert.deepEqual(state, after);
});

test('批准只增加一次预算，并重新排队等待调度', () => {
  const state = seedState();
  const task = state.tasks.find(t => t.id === 'MX-1045');
  const originalBudget = task.budget;
  resolveDecision(state, 'DEC-1045', 'approve');
  assert.equal(task.budget, originalBudget + 30);
  assert.equal(task.state, 'queued');
  assert.equal(task.resource, '按需分配');
  assert.throws(() => resolveDecision(state, 'DEC-1045', 'approve'));
  assert.equal(task.budget, originalBudget + 30);
});

test('过时或未知决策不能授权执行', () => {
  const state = seedState();
  assert.throws(() => resolveDecision(state, 'DEC-1045', 'timeout'));
  assert.throws(() => resolveDecision(state, 'unknown', 'approve'));
  state.tasks.find(t => t.id === 'MX-1045').state = 'cancelled';
  assert.throws(() => resolveDecision(state, 'DEC-1045', 'approve'));
  assert.equal(state.decisions[0].status, 'pending');
});

test('失败重试创建新 attempt、清空验收状态，达到上限后拒绝', () => {
  const state = seedState();
  const task = state.tasks.find(t => t.id === 'MX-1043');
  const history = [...task.events];
  task.evidence.compile = true;
  retryTask(state, task.id);
  assert.equal(task.attempt, 3);
  assert.equal(task.state, 'queued');
  assert.deepEqual(task.evidence, { compile: false, tests: false, device: false, performance: false });
  assert.deepEqual(task.events.slice(0, history.length), history);
  assert.throws(() => retryTask(state, task.id));
  task.state = 'failed';
  const before = structuredClone(task);
  assert.throws(() => retryTask(state, task.id), /重试上限/);
  assert.deepEqual(task, before);
});

test('新排队任务不能抢占已分配的两个运行 slot，空出后才启动', () => {
  const state = seedState();
  const [queued] = newTasks(state, ['gsplat']);
  const beforeRunning = state.tasks.filter(t => ['validating', 'migrating'].includes(t.state));
  assert.equal(advanceDemo(state), 2);
  assert.equal(queued.state, 'queued');
  assert.deepEqual(beforeRunning.map(t => t.state), ['packaging', 'validating']);
  assert.equal(state.tasks.find(t => t.id === 'MX-1045').state, 'waiting_approval');
  advanceDemo(state);
  assert.equal(queued.state, 'queued');
  advanceDemo(state);
  assert.equal(queued.state, 'provisioning');
});

test('降低并发仅限制新任务，已分配任务仍能完成', () => {
  const state = seedState();
  state.policy.concurrency = 1;
  const [queued] = newTasks(state, ['gsplat']);
  assert.equal(advanceDemo(state), 2);
  assert.equal(queued.state, 'queued');
  assert.equal(state.tasks.find(t => t.id === 'MX-1048').state, 'packaging');
  assert.equal(state.tasks.find(t => t.id === 'MX-1047').state, 'validating');
});

test('模拟适配器明确报告无远程连接与无远程执行能力', async () => {
  const health = await mockAdapter.health();
  const capabilities = await mockAdapter.capabilities();
  assert.equal(mockAdapter.kind, 'mock');
  assert.equal(health.connected, false);
  assert.equal(health.mode, 'mock');
  assert.equal(capabilities.remoteExecution, false);
  assert.equal(capabilities.discovery, 'fixture');
});
