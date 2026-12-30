# MXPilot project status · 2026-11-26

[简体中文](PROJECT_STATUS_20261126.md) · [Home](../README.en.md)

## Measured migrations and public releases

Four deliveries are on the default branches of their Gitlink repositories. Each release pins the upstream revision, adaptation files, independent evaluator, and raw checks. The default branches and bilingual delivery files were verified on November 26, 2026.

| Project and pinned revision | C500 result | Evaluation limits |
| --- | --- | --- |
| Sentence Transformers v5.1.2, `dfcbbd9` | Five MiniLM checks passed. CPU and GPU top‑1 results agreed for all three queries. Maximum absolute embedding error was approximately `1.62e-7`. [Fixed release](https://www.gitlink.org.cn/MXPilot/maca-sentence-transformers-28f400cd/tree/f06ce9e45f429ba62b80327b560c846f58f2384b) | Explicit MACA device selection and a fixed English retrieval fixture. Training, multilingual retrieval, and throughput were outside the trial. |
| llama.cpp b6000, `4762ad7` | Four HTTP checks passed with the pinned GGUF. Prefill made 39 mcBLAS SGEMM calls; the cached continuation evaluated 12 prompt tokens versus 82 cold. [Fixed release](https://www.gitlink.org.cn/MXPilot/maca-llama-cpp-1850b235/tree/0a2373112699040e73bc62e4f96d5c42b8bce2ec) | Supported FP32 matrix multiplications are offloaded. Attention and token-by-token decode run on CPU. Full GPU backend coverage and speed were outside the trial. |
| whisper.cpp v1.7.6, `a8d002c` | Four checks passed for the fixed English tiny.en sample. The C500 made 56 mcBLAS calls and matched the CPU transcript and segment timestamps. [Fixed release](https://www.gitlink.org.cn/MXPilot/maca-whisper-cpp-b3f9f8da/tree/405a2a448b9cb02cfd164f314ffda8c0d0bce699) | Single-clip CLI test. Other languages, WER corpora, the server, and speed were outside the trial. |
| NanoChat, `92d63d4` | Three CPU-reference checks passed for prefill, chunked decode, and two greedy samples. The patch defers optional tokenizer imports and restores state for the first token of a cached chunk. [Fixed release](https://www.gitlink.org.cn/MXPilot/maca-nanochat-f0a12fb0/tree/3632f90d06444fd9648355c34832550ff6460175) | Seeded FP32 miniature model. Pretrained weights, serving, distributed execution, and speed were outside the trial. |

The local console also retains two earlier trials. Transformers with Qwen2.5-0.5B-Instruct passed seven HTTP checks, and vectorAdd passed six FP32 CPU/GPU comparisons. Both have a local test manifest and bilingual reproduction instructions.

## Console and reproduction

- **Discovery** retains 74 source records, including 59 code repositories and 15 papers. GitHub links, papers, and DOIs can be imported manually. Dispatch requires a pinned upstream commit and evaluation criteria.
- **Compute management** saves node profiles, host fingerprints, the last successful connection, and the most recent sample. While the page is visible and SSH is connected, GPU and CLI snapshots refresh approximately every ten seconds. After a Bridge restart, reauthenticate to continue collecting receipts by the same task ID.
- **Batch execution** uses a pinned recipe for migration, self-review, and independent evaluation. The console has dispatched both the llama.cpp and whisper.cpp built-in recipes. NanoChat has a pinned replay recipe. Sentence Transformers was measured over SSH and its accepted bundle was published through the local Publisher. New projects require project-specific build, adaptation, and acceptance criteria.
- **Bilingual delivery** requires `README.md`, `README.zh-CN.md`, `EVALUATION.md`, `EVALUATION.zh-CN.md`, `test-suite.json`, an evaluator, and raw results. The publisher verifies case IDs and reads back files on the default branch. Per-release review is the default. Batch-level authorization enables automatic publishing after acceptance.
- **MacaWiki** matches lessons by device, MACA version, framework, and project scope. The NanoChat cache comparison informed llama.cpp evaluation, and the llama.cpp GGML dispatch check carried over to whisper.cpp.

Run `npm start` in the Windows console workspace and open `127.0.0.1:4173`. From the same workspace, Codex or Claude Code can run `node scripts/mxpilot.mjs start llama.cpp` or `node scripts/mxpilot.mjs start whisper.cpp`. The [earlier lab record](PROJECT_STATUS_20261119.md) covers the Python workspace and historical measurements.

## Remaining validation

General automated patching, acceptance, and unattended publication need project-specific recipes and live runs. vLLM, SGLang, and a complete GGML GPU backend remain outside the accepted deliveries above. Future performance claims require measured baselines, latency, and throughput under documented device, model, precision, and request settings.
