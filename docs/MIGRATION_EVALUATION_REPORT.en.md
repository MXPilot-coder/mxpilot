# MXPilot CUDA-to-MACA Evaluation Metrics and Independent Review

2026-12-01 · [简体中文](MIGRATION_EVALUATION_REPORT.md) · [Evaluation standard v1 (Chinese)](MIGRATION_EVALUATION_STANDARD.md) · [Audit of 19 projects and raw data](trials/unified-evaluation-20261201/README.md)

## 1. Independent review

A separate agent reviewed the standard, the historical audit, the Transformers evaluator and the receipt validator. **Version 1 is a sound project intake and hardware acceptance guide. Cross-platform claims and the 100-project target need stronger verification.** The standard distinguishes engineering value from evidence, deduplicates by upstream project, uses same-card ablations and upstream CUDA for different questions, and records failures and untested cases.

| Priority | Finding | Action |
| --- | --- | --- |
| P0 | Hashes, references and submitted statuses can produce misleading results if consumers interpret those checks as proof of execution, measurement or eligibility | The CLI now returns a candidate evidence grade and a candidate counting decision. Independent review confirms the grade. The ledger also requires upstream deduplication and verified public readback |
| P0 | Generic 0–4 descriptions allow popularity and publication volume to influence engineering value | Use dimension-specific evidence anchors. Pilot the rubric with two independent reviewers, record adjudication and calibrate thresholds with pilot evidence |
| P1 | Matched-workload comparisons, same-card ablations and best configurations under a resource budget answer different questions | Record each protocol and its software, precision, resources and workload. Limit each conclusion to that comparison |
| P1 | Small samples weaken tail-latency claims. Functional acceptance, performance, and reproducibility can diverge | Preregister sample sizes and statistical units. Retain every request outcome and denominator. Report functionality, performance, comparison completeness, reproduction and publication separately |
| P2 | Queue and publication receipts show what happened. Automation and Wiki benefits need controlled comparisons | Compare three workflow variants and inject network loss, restarts and lost publication receipts |

## 2. Engineering value and project counting

Record the beneficiary, task, viable alternatives, MACA gap and planned change. Each dimension uses 0 for absent evidence and 1 for a preliminary lead. Use the anchors below for scores 2–4. Cite a verifiable issue, receipt, script or commit for each score. If one artifact supports several dimensions, identify the claim it supports in each.

| Dimension | Weight | Score 2 | Score 3 | Score 4 |
| --- | ---: | --- | --- | --- |
| User and workload | 25% | Named downstream or internal task with a runnable representative workload | Written demand, downstream feedback or a real workload sample | Demand demonstrated across independent users or distinct real workloads |
| MACA capability gap | 25% | Versioned upstream issue, missing feature or reproducible lead | Unmodified failure or bottleneck reproduced in a pinned environment | Gap reproduced in multiple independent scenarios with explicit scope |
| Incremental contribution | 20% | Substantive code or configuration change with vendor support accounted for | Independent checks exercise the patched path and detect fallback | Multiple core scenarios confirm the contribution, or upstream adopts it |
| Reuse | 15% | Documented second use, interface or replay instructions | Reused by a second model, service, version or project | Reused in multiple independent scenarios with documented applicability and limits |
| Maintainability | 15% | Pinned dependencies, license, build and replay commands | Independent clean build and replay with version boundaries | Upgrade or second supported environment verified, with ongoing regression checks |

Sum the scores divided by four and multiplied by their respective weights. From 2026-12-03, the v1 value gate is **at least 60/100 and at least two points in each dimension**. Have two reviewers score vLLM, SGLang, LMCache and one SDK integration independently. Record dimension-level differences and use a third reviewer for disputed ratings or tracks. Keep earlier scores and decisions in the historical record.

Count each canonical upstream once. Vendor forks, aliases, mirrors and repeated releases share its record. Model deployments, SDK/Harness integrations and reproductions of existing ports are tracked on separate tracks. The 100-project migration target requires a substantive MACA contribution, the value threshold, at least scoped E2 acceptance, and verified public readback. A README or a toy arithmetic API check can document an exploratory result.

## 3. Frozen workload and controls

| Control | Question | Protocol |
| --- | --- | --- |
| B1 Unmodified upstream CUDA | What is the system gap for the same workload? | Use equivalent upstream versions, the same model, tokenizer, precision and request trace. Record GPU, OS, backend, device count and memory. State the configuration boundary |
| B2 Same-card MACA | What does the patch, cache or feature add? | Hold the card, image, workload and other settings constant. Preserve the original launch failure, if any. Ablate performance using a runnable previous version or feature-off configuration |
| B3 Reference implementation | Are outputs, state and bytes correct? | Pin a CPU, higher-precision or specification reference. Use exact matching on deterministic checks and preregister numerical or task-quality tolerances |
| B4 Same-budget alternative | Which solution serves users better under a common SLO and resource budget? | Disclose each optimized configuration and tuning budget. Report aggregate and per-GPU goodput, CPU and network resources and host memory |

Freeze the upstream, evaluator, environment, fixture source and checksum, trace, thresholds and raw-record location before development. Bind the resulting patch at acceptance. Log the outcome and reason for each control as measured, blocked, not run or not applicable. Test cold start, steady state and cache conditions separately. In serving tests, record both fixed-concurrency sweeps and scheduled arrivals, along with warm-up, measurement and drain windows. Account for the difference between offered and accepted load under saturation.

## 4. Metrics and decisions

| Metric | Measurement and decision |
| --- | --- |
| Required case pass rate | Passed cases divided by all preregistered required cases. List failure, untested and skipped cases. Freeze functional, data-integrity and error-handling thresholds |
| Task quality | Pair deterministic tokens on regression fixtures. Use labeled accuracy, semantic correctness, retrieval Recall@k/nDCG or speech WER/CER on representative tasks. Publish percentage-point differences, uncertainty and preregistered quality margins |
| TTFT | Client submission to first content token. Record scheduling and input length. Identify SSE chunk timing if the instrumentation lacks per-token timestamps |
| TPOT | Time between the first and last content token divided by generated tokens minus one. A one-token response follows a preregistered TTFT-only or separate reporting rule |
| Serving latency and throughput | End-to-end p50/p95, requests/s and output tokens/s. Publish p99 when the preregistered sample requirement is met. Report offered arrival rates, completed requests and errors |
| SLO goodput | Correct, on-time requests among legal client submissions in the measurement window, divided by the window length. Fix a drain deadline. Refusals, timeouts and OOM remain in the error denominator. Requests unfinished at the deadline are timed out. Report aggregate and per-GPU goodput |
| Resource cost | Peak framework allocation and reservation, device-level memory, CPU and host memory, GPU-hours. If power measurement is available, report joules per successful SLO-qualified request |
| Prefill/Decode and caching | KV integrity, imported tokens, cold/hot output agreement, hit rate, avoided recomputation, copy time, bandwidth, queueing and net goodput. Start with 0%, 50% and 90% shared-prefix workloads. Report loopback, cross-device, cross-node and host-staged paths separately |
| Structured decoding | Schema support, syntactic validity, semantic correctness, masking and transfer cost. Split failures by schema compilation, generation, semantic validation and timeout |
| SDK and Harness | Multi-turn final state, actual tool arguments, complete traces and timeout, cancellation or recovery behavior. Use direct calls to the same backend to measure overhead and additional tokens |

Preregister the primary metric, threshold, input sample size, independent starts, stopping rule and tail sample requirements by workload slice. Interleave or randomize configurations where feasible. At least three independent launches help diagnose repeatability. Publish paired estimates and uncertainty at the independent run or input-cluster level. Repeated prompts and tokens within one output are correlated. Use MACA / baseline minus one for relative latency and throughput differences, and percentage points for rates. Label zero and missing baselines.

Report each claim's **scope, baseline and version, threshold, sample and run counts, measured value and uncertainty, decision, and raw evidence**. A failed performance target retains its result and decision. Functional acceptance follows the scope of successful checks.

## 5. Acceptance and reproducibility

| Grade | Requirement |
| --- | --- |
| E0 | Upstream identity and evaluation plan |
| E1 | Bounded validation on real hardware, with fixed inputs and raw results |
| E2 | Independent hardware acceptance of the core path, representative workload and negative controls, with a functional baseline and runnable artifacts |
| E3 | E2 plus a fair upstream CUDA comparison, applicable same-card ablation, and repeatability, stability and quality evidence |

Review receipts should bind the task identity, freeze time, plan, patch, evaluator, device and environment, and per-case evidence. After publication, read back the public default-branch commit and verify the code or patch, bilingual instructions, evaluator, input checksums and results. Independent review confirms E2 and E3. The [receipt template](migration-evaluation/assessment.example.json) and [validator](../scripts/validate-migration-assessment.mjs) support structural checks and candidate grades. Bridge still applies its existing publication policy. Automated certification requires a verified receipt and the upstream ledger.

## 6. Existing evidence and follow-up

The audit covers **19 historically published hardware trials for distinct upstream projects and four separately tracked model deployments**. Each project has bounded real-hardware evidence. Existing records are insufficient to confirm the full E2 requirements for any of the 19.

The exploratory C500 and RTX 5070 Ti Laptop comparison used **four source passages, three lengths, and three repetitions**. All 36 paired runs produced identical 24-token sequences. For 1,024 input tokens, median in-process TTFT was **35.15 ms** on C500 and **63.79 ms** on RTX, while median in-process end-to-end latency was **538.27 ms** and **517.52 ms**, respectively. The systems differ in hardware, OS and PyTorch version. Each length has 12 samples, so the nearest-rank p95 equals the maximum. This test characterizes serial generation for those configurations. Workload quality, serving load and upstream engine gaps still require their own controls. [Configuration, replay and raw results](trials/unified-evaluation-20261201/README.md)

Prioritize vLLM and LMCache for fixed-workload cold/hot controls, corrupt-KV recovery and serving goodput. Prioritize SGLang for clean builds, deterministic-mode ablation and an equivalent upstream comparison. Require byte integrity before optimizing Mooncake device-direct transfer. Evaluate MXPilot separately with manual SSH, automated execution without Wiki and automated execution with Wiki. Match agent model, task complexity, budgets and acceptance criteria, and pin the Wiki snapshot. Measure active human time, first-pass success, elapsed time, GPU-hours, synchronization lag, missing events, recovery time and duplicate dispatches. Existing SSH receipts support workflow auditing. Automation and Wiki effects remain to be measured under controls.

## Method references

MLPerf informs workload and accuracy constraints. PagedAttention and DistServe inform cache and serving metrics. HELM informs coverage by scenario and metric. SWE-bench informs upstream freezing and independent checks. MXPilot defines the weights, counting rules and grades. [MLPerf · ISCA 2020](https://arxiv.org/abs/1911.02549) · [PagedAttention · SOSP 2023](https://arxiv.org/abs/2309.06180) · [DistServe · OSDI 2024](https://www.usenix.org/conference/osdi24/presentation/zhong-yinmin) · [HELM · TMLR 2023](https://arxiv.org/abs/2211.09110) · [SWE-bench · ICLR 2024](https://arxiv.org/abs/2310.06770)
