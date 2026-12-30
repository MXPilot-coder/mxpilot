export const STAGES = ['queued', 'provisioning', 'analyzing', 'migrating', 'validating', 'packaging', 'succeeded'];
export const LABELS = { queued: '排队中', provisioning: '分配算力', analyzing: '兼容性分析', migrating: '代码迁移', validating: '实机验证', packaging: '归档产物', succeeded: '已完成', waiting_approval: '待确认', failed: '失败', cancelled: '已取消' };
export const projects = [
  { id: 'flash', repo: 'Dao-AILab/flash-attention', name: 'flash-attention', description: '面向 Transformer 的高效注意力内核', category: '深度学习', stars: '40.2k', growth: '+326', license: 'BSD-3-Clause', difficulty: '高', score: 72, color: 'purple', initials: 'FA', deps: ['CUDA C++', 'PyTorch', 'CUTLASS'], risk: '内联 PTX、warp 级原语与第三方内核依赖需要逐项评估。' },
  { id: 'tiny', repo: 'NVlabs/tiny-cuda-nn', name: 'tiny-cuda-nn', description: '轻量高性能神经网络框架与 CUDA 算子', category: '深度学习', stars: '17.8k', growth: '+98', license: 'BSD-3-Clause', difficulty: '中', score: 84, color: 'green', initials: 'TN', deps: ['CUDA C++', 'CMake', 'Python'], risk: '融合内核、半精度与设备架构假设需要验证。' },
  { id: 'llama', repo: 'ggml-org/llama.cpp', name: 'llama.cpp', description: '支持多种硬件后端的大模型推理引擎', category: '推理引擎', stars: '91.2k', growth: '+518', license: 'MIT', difficulty: '中', score: 88, color: 'orange', initials: 'LC', deps: ['CUDA C++', 'CMake', 'GGML'], risk: '需明确迁移子模块，分别验收量化格式与推理一致性。' },
  { id: 'vllm', repo: 'vllm-project/vllm', name: 'vllm', description: '高吞吐的大模型推理与服务框架', category: '推理引擎', stars: '55.6k', growth: '+402', license: 'Apache-2.0', difficulty: '高', score: 64, color: 'blue', initials: 'VL', deps: ['CUDA C++', 'PyTorch', 'Triton'], risk: 'PagedAttention、Triton 与依赖栈需要确认目标环境支持情况。' },
  { id: 'samples', repo: 'NVIDIA/cuda-samples', name: 'cuda-samples', description: '从基础算子到高级特性的 CUDA 示例集合', category: '基础算子', stars: '8.4k', growth: '+42', license: 'NVIDIA sample license', difficulty: '低', score: 93, color: 'green', initials: 'CS', deps: ['CUDA C++', 'CMake'], risk: '仅选择可独立运行的示例；图形互操作与专有库另行评估。' },
  { id: 'faiss', repo: 'facebookresearch/faiss', name: 'faiss', description: '大规模向量相似性检索与聚类', category: '向量检索', stars: '35.1k', growth: '+167', license: 'MIT', difficulty: '中', score: 81, color: 'purple', initials: 'FS', deps: ['CUDA C++', 'BLAS', 'Python'], risk: 'GPU 索引、BLAS 后端与精度需要分开验收。' },
  { id: 'thrust', repo: 'NVIDIA/thrust', name: 'thrust', description: 'GPU 并行算法与泛型容器库', category: '基础算子', stars: '6.1k', growth: '+23', license: 'Apache-2.0', difficulty: '高', score: 67, color: 'blue', initials: 'TH', deps: ['CUDA C++', 'CUB'], risk: '示例包含归档仓库；实际发现流程必须检查归档状态及上游替代库。', archived: true },
  { id: 'gsplat', repo: 'nerfstudio-project/gsplat', name: 'gsplat', description: '用于 3D Gaussian Splatting 的光栅化内核', category: '图形渲染', stars: '8.2k', growth: '+112', license: 'Apache-2.0', difficulty: '中', score: 79, color: 'orange', initials: 'GS', deps: ['CUDA C++', 'PyTorch'], risk: '需要固定相机、输入与误差阈值，校验前向和梯度。' }
];

export function seedState() {
  return {
    version: 1,
    tasks: [
      { id: 'MX-1048', projectId: 'flash', state: 'validating', progress: 82, agent: 'Codex', stage: 'MACA 数值一致性测试', scope: 'Attention 前向算子', budget: 80, spent: 28.4, resource: '演示节点 A · 1 卡', attempt: 1, heartbeat: '12 秒前', evidence: { compile: true, tests: true, device: false, performance: false }, events: ['已冻结源代码版本与测试输入', '迁移补丁已生成，编译退出码 0（模拟）', '运行 MACA 精度测试，等待报告（模拟）'] },
      { id: 'MX-1047', projectId: 'tiny', state: 'migrating', progress: 54, agent: 'Claude Code', stage: '替换设备 API 与编译配置', scope: 'MLP 推理路径', budget: 50, spent: 12.8, resource: '演示节点 B · CPU 阶段', attempt: 1, heartbeat: '8 秒前', evidence: { compile: false, tests: false, device: false, performance: false }, events: ['已完成依赖扫描', '迁移计划已落盘', '修改 kernel 与 CMake（模拟）'] },
      { id: 'MX-1046', projectId: 'llama', state: 'succeeded', progress: 100, agent: 'Codex', stage: '产物已归档 · 资源已回收', scope: 'GGML element-wise 算子', budget: 40, spent: 18.6, resource: '已释放（模拟）', attempt: 1, heartbeat: '已结束', evidence: { compile: true, tests: true, device: true, performance: true }, events: ['编译、测试、MACA 验证均通过（模拟）', '报告和补丁已持久化（模拟）', '计算资源释放完成（模拟）'] },
      { id: 'MX-1045', projectId: 'vllm', state: 'waiting_approval', resumeState: 'analyzing', progress: 26, agent: 'Claude Code', stage: '申请追加预算 ¥30', scope: 'PagedAttention 预检', budget: 60, spent: 48, resource: '检查点已保存 · 算力已释放', attempt: 1, heartbeat: '等待决策', evidence: { compile: false, tests: false, device: false, performance: false }, events: ['依赖分析超过原定范围（模拟）', '已保存检查点并释放资源（模拟）', '已创建预算确认请求 DEC-1045'] },
      { id: 'MX-1044', projectId: 'samples', state: 'queued', progress: 0, agent: 'Codex', stage: '等待调度 · 低成本队列', scope: 'vectorAdd + matrixMul', budget: 20, spent: 0, resource: '按需分配', attempt: 1, heartbeat: '尚未启动', evidence: { compile: false, tests: false, device: false, performance: false }, events: ['任务已进入迁移队列（模拟）'] },
      { id: 'MX-1043', projectId: 'faiss', state: 'failed', progress: 12, agent: 'Codex', stage: '目标镜像缺少匹配的 BLAS 依赖', scope: 'Flat GPU 索引', budget: 50, spent: 3.2, resource: '已释放（模拟）', attempt: 2, heartbeat: '已结束', evidence: { compile: false, tests: false, device: false, performance: false }, events: ['目标环境探测失败（模拟）', '已重试 1 次，依赖仍不可用（模拟）', '错误 ENV_DEPENDENCY_MISSING，算力已释放（模拟）'] }
    ],
    decisions: [{ id: 'DEC-1045', taskId: 'MX-1045', type: 'budget', title: 'vllm 需要追加分析预算', detail: '依赖栈比预检预期更复杂，需要继续确认 Triton 与目标 SDK 的兼容路径。', delta: 30, status: 'pending' }],
    policy: { concurrency: 2, taskBudget: 80, idleMinutes: 5, retries: 2, prefer: 'auto' },
    connection: { mode: 'mock' }
  };
}

export function newTasks(state, projectIds, options = {}) {
  const unique = [...new Set(projectIds)];
  if (!unique.length) throw new Error('请至少选择一个项目');
  if (unique.some(id => !projects.some(p => p.id === id))) throw new Error('项目不存在');
  if (unique.some(id => projects.find(p => p.id === id).archived)) throw new Error('归档仓库需要先选择维护中的上游');
  const budget = Number(options.budget ?? state.policy.taskBudget);
  if (!Number.isFinite(budget) || budget < 1 || budget > 10000) throw new Error('单任务预算需在 ¥1–¥10,000 之间');
  if (!['auto', 'Codex', 'Claude Code'].includes(options.agent || 'auto')) throw new Error('请选择有效 Agent');
  const active = new Set(state.tasks.filter(t => !['succeeded', 'failed', 'cancelled'].includes(t.state)).map(t => t.projectId));
  if (unique.some(id => active.has(id))) throw new Error('所选项目已有未结束任务，请先处理现有任务');
  let next = Math.max(1040, ...state.tasks.map(t => Number(t.id.split('-')[1]))) + 1;
  const created = unique.map((id, i) => ({ id: `MX-${next++}`, projectId: id, state: 'queued', progress: 0, agent: options.agent === 'auto' || !options.agent ? (i % 2 ? 'Claude Code' : 'Codex') : options.agent, stage: '等待调度 · 尚未申请算力', scope: String(options.scope || '兼容性预检与核心算子迁移').slice(0, 300), budget, spent: 0, resource: '按需分配', attempt: 1, heartbeat: '尚未启动', evidence: { compile: false, tests: false, device: false, performance: false }, events: ['已创建演示任务，不会申请真实算力'] }));
  state.tasks.unshift(...created);
  return created;
}

export function resolveDecision(state, decisionId, choice) {
  if (!['approve', 'reject'].includes(choice)) throw new Error('未知决策');
  const d = state.decisions.find(d => d.id === decisionId);
  if (!d || d.status !== 'pending') throw new Error('该确认请求已处理');
  const t = state.tasks.find(t => t.id === d.taskId);
  if (!t || t.state !== 'waiting_approval') throw new Error('任务已不在等待确认状态');
  d.status = choice === 'approve' ? 'approved' : 'rejected';
  if (choice === 'approve') {
    t.budget += d.delta;
    t.state = 'queued';
    t.stage = '预算已更新 · 从检查点重新排队';
    t.resource = '按需分配';
    t.heartbeat = '等待恢复';
    t.events.push(`批准 ${d.id}：预算上限增加 ¥${d.delta}（模拟）`);
  } else {
    t.state = 'cancelled';
    t.stage = '预算请求已拒绝 · 任务结束';
    t.resource = '已释放（模拟）';
    t.heartbeat = '已结束';
    t.events.push(`拒绝 ${d.id}：未执行追加动作（模拟）`);
  }
  return t;
}

export function retryTask(state, taskId) {
  const t = state.tasks.find(t => t.id === taskId);
  if (!t || t.state !== 'failed') throw new Error('仅失败任务可以重试');
  if (t.attempt >= state.policy.retries + 1) throw new Error('已达到重试上限，请调整策略或修复环境');
  t.attempt += 1;
  t.state = 'queued'; t.progress = 0; t.stage = '新 attempt 已创建 · 等待调度';
  t.resource = '按需分配'; t.heartbeat = '尚未启动';
  t.evidence = { compile: false, tests: false, device: false, performance: false };
  t.events.push(`创建 attempt ${t.attempt}，保留旧 attempt 记录（模拟）`);
}

export function advanceDemo(state) {
  const eligible = state.tasks.filter(t => STAGES.includes(t.state) && t.state !== 'succeeded');
  // An already allocated worker must retain its slot before queued tasks get admitted.
  const running = eligible.filter(t => t.state !== 'queued');
  const available = Math.max(0, state.policy.concurrency - running.length);
  const admitted = [...running, ...eligible.filter(t => t.state === 'queued').slice(0, available)];
  for (const t of admitted) {
    const idx = STAGES.indexOf(t.state);
    t.state = STAGES[idx + 1];
    t.progress = Math.round((idx + 1) / (STAGES.length - 1) * 100);
    t.stage = `${LABELS[t.state]}（模拟）`;
    t.heartbeat = '刚刚（模拟）';
    t.resource = ['provisioning', 'analyzing', 'migrating'].includes(t.state) ? '演示 CPU 工作节点' : '演示 MACA 节点 · 1 卡';
    if (t.state === 'validating') t.evidence.compile = true;
    if (t.state === 'packaging') { t.evidence.tests = true; t.evidence.device = true; }
    if (t.state === 'succeeded') { t.evidence.performance = true; t.stage = '示例产物已归档 · 资源已释放'; t.resource = '已释放（模拟）'; t.heartbeat = '已结束'; }
    t.events.push(`${LABELS[t.state]} · 演示事件，无远程执行`);
  }
  return admitted.length;
}

export const mockAdapter = Object.freeze({
  kind: 'mock',
  async health() { return { connected: false, mode: 'mock', message: '尚未配置真实连接；等待模力方舟接口文档与服务端适配器。' }; },
  async capabilities() { return { discovery: 'fixture', compute: 'simulation', agents: ['Codex', 'Claude Code'], remoteExecution: false }; }
});
