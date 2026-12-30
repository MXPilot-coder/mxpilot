"""Curated sources, not a fabricated popularity ranking."""
METHODS = [
    dict(id="rope", name="RoPE", short="RoPE", category="算子优化", priority="P0", difficulty="低", cards="1 张", title="融合 split-half 旋转位置编码", description="在 MetaX Triton 上比较 FP32 PyTorch 表达式与融合 RoPE，覆盖尾块、大位置和零输入。", source="Transformers", url="https://github.com/huggingface/transformers", evidence="source-reported", status="not_run", tags=["单卡", "FP16", "边界回归"], color="lilac"),
    dict(id="ngram", name="N-gram / Prompt lookup", short="N-gram", category="推测解码", priority="P0", difficulty="低", cards="1 张", title="先让推测解码闭环跑起来", description="无需 draft 权重。先验证查找、接受与回退逻辑，再接入目标推理引擎。", source="vLLM", url="https://github.com/vllm-project/vllm/tree/main/docs/features/speculative_decoding", evidence="source-reported", status="not_run", tags=["免训练", "低并发", "低显存"], color="lilac"),
    dict(id="eagle3", name="EAGLE-3", short="EAGLE-3", category="推测解码", priority="P1", difficulty="中", cards="1–2 张", title="复现 feature-based drafting", description="复用公开 draft 权重，核对模型修订、hidden states 接口与验证路径。", source="Safe AI Lab", url="https://github.com/SafeAILab/EAGLE", evidence="source-reported", status="not_run", tags=["已有权重", "接受长度", "模型适配"], color="peach"),
    dict(id="dflash", name="DFlash", short="DFlash", category="推测解码", priority="P1", difficulty="中高", cards="1–2 张", title="探索 block-parallel drafting", description="衡量并行 draft 收益与 target 验证开销，确认当前 MACA 栈的算子能力。", source="Z Lab", url="https://github.com/z-lab/dflash", evidence="source-reported", status="not_run", tags=["并行 draft", "前沿方法", "能力探测"], color="mint"),
    dict(id="rmsnorm", name="RMSNorm", short="RMSNorm", category="算子优化", priority="P0", difficulty="低", cards="1 张", title="建立 C500 算子性能证据", description="同一设备上验证 Triton 迁移或原生 RMSNorm，保存正确性、基线与完整计时样本。", source="PyTorch", url="https://docs.pytorch.org/docs/stable/generated/torch.nn.functional.rms_norm.html", evidence="source-reported", status="not_run", tags=["可立即评测", "FP16", "原始样本"], color="blue"),
]

SOURCES = [
    dict(id="macawiki", name="MACA Wiki", type="知识与 Skill", description="带版本范围的沐曦迁移知识、环境采集与评测契约。", url="https://gitlink.org.cn/ccf-ai-infra/macawiki", role="迁移知识与证据规范"),
    dict(id="specpilot", name="SpecPilot", type="论文", description="参考独立控制器、token forcing、部署相关优化与结构化记忆的设计。论文收益不代表 C500 实测。", url="https://arxiv.org/abs/2611.02501", role="实验闭环设计"),
    dict(id="autoresearch", name="autoresearch", type="开源项目", description="借鉴有预算的实验、固定评测以及保留或回退修改的循环。", url="https://github.com/karpathy/autoresearch", role="自动实验机制"),
    dict(id="vllm", name="vLLM MetaX", type="推理底座", description="沐曦硬件插件。使用前应锁定匹配的发布镜像与依赖。", url="https://github.com/MetaX-MACA/vLLM-metax", role="后续端到端推理"),
    dict(id="openhands", name="OpenHands", type="交互参考", description="参考任务对话与工作区并排的交互；本项目为原创界面。", url="https://github.com/OpenHands/OpenHands", role="任务与工作区交互"),
    dict(id="harbor", name="Harbor", type="评测参考", description="参考任务、执行环境与评测产物的解耦。", url="https://github.com/laude-institute/harbor", role="任务与验收分离"),
    dict(id="specbench", name="Spec-Bench", type="评测参考", description="参考推测解码多任务评测与接受长度的测量方式。", url="https://github.com/hemingkx/Spec-Bench", role="推测解码验证"),
]

MODES = {
    "gpu_llm": {"label": "真实模型 Prompt Lookup 对照", "timeout": 1200, "scope": "measured-gpu"},
    "gpu_rope": {"label": "RoPE 算子迁移验证", "timeout": 240, "scope": "measured-gpu"},
    "cpu_smoke": {"label": "CPU 流程演练", "timeout": 60, "scope": "workflow-only"},
    "gpu_benchmark": {"label": "C500 算子评测", "timeout": 180, "scope": "measured-gpu"},
    "gpu_triton": {"label": "Triton 算子迁移验证", "timeout": 240, "scope": "measured-gpu"},
    "codex": {"label": "Codex 迁移规划", "timeout": 180, "scope": "agent-output"},
    "agent_rmsnorm": {"label": "GPT-6.1 受限算子提案", "timeout": 180, "scope": "agent-output"},
    "gpu_candidate": {"label": "Agent 候选 C500 评测", "timeout": 240, "scope": "measured-gpu"},
}
