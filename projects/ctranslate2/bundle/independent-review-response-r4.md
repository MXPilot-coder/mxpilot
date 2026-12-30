{
  "verdict": "accept_e2",
  "scope": "Functional acceptance of OpenNMT/CTranslate2 commit af9cb4e85b0a25f9e8fcf743fca1d3675be4cb3f for C++ FP32 greedy translation using one upstream v2 Aren transliteration regression model on one C550 sGPU at 50% allocation with MACA 3.10.2.6. Acceptance covers the frozen inputs and batch test; broader models, quantized inference, AWQ and performance are excluded.",
  "value_score": 61.25,
  "dimension_scores": [2, 3, 3, 2, 2],
  "gates": [
    {
      "id": "source-tree-and-delta",
      "passed": true,
      "evidence": "The complete manifest, migration patch and applied delta are supplied. Package verification reports zero inventory, source-blob or model-asset errors. Patch check and application both return 0. The applied delta supports the stated SDK CUB/Thrust selection, thrust::mc dispatch, callable annotations, NVIDIA-specific guard and AWQ exceptions.",
      "concern": "Application uses --ignore-space-change. Seven manifest entries are gitlinks, so the reported 677 entries are not 677 checked regular-file blobs. Source identity rests on the frozen manifest and verification receipt."
    },
    {
      "id": "runner-plan-suite-binding",
      "passed": true,
      "evidence": "Executing and packaged runner digests both equal d5b80780a1f05ea07c7c7a565912c6caf00240c9e30d7969e49c97ddb852f7f0, matching the plan and suite. The suite binds runtime-plan digest f6ba0cfb11d13b1aa77c73431ba9384464db19466af6603ae0ec519a4c93aee5. The inspected runner compares executing bytes, packaged bytes, plan contents, source commit, run labels, fixture source and generator.",
      "concern": "These are recorded runtime digest checks. This review did not independently recompute the supplied chunk or artifact hashes."
    },
    {
      "id": "stock-maca-build-gap",
      "passed": true,
      "evidence": "Stock configuration succeeds. stock-build.log directly shows unsupported Int128 and NVIDIA CUB/PTX assembly constraints, including invalid '=f' and 'l' constraints, under the same recorded bridge stack.",
      "concern": "The bridge reports exit 0 despite compilation failure. The runner correctly supplements that status with the missing successful-build marker and records effective build_exit 1."
    },
    {
      "id": "patched-c550-gpu-build",
      "passed": true,
      "evidence": "Candidate configuration succeeds, the completion tail reports '[100%] Built target ctranslate2', and library-sections.txt contains .mc_fatbin and .mcFatBinSegment. Binary hashes agree with the result record.",
      "concern": "Building other operators does not establish their runtime correctness. AWQ entry points explicitly throw 'AWQ CUDA PTX is unavailable in the MACA build'; AWQ support is disabled in this configuration."
    },
    {
      "id": "upstream-golden-translation",
      "passed": true,
      "evidence": "CPU and GPU outputs both contain the expected sequence a, t, z, m, o, n for the six-token input. Their recorded hashes equal gold-expected.tsv, and both exits are 0.",
      "concern": null
    },
    {
      "id": "frozen-eight-case-reference",
      "passed": true,
      "evidence": "All eight attached CPU/GPU rows match, contain nonempty token sequences and share SHA-256 8a989f3fbcc0eb0892729b884dd829e691c9c3d5aa533ff7e6058022461c9e64. Inputs match the plan's previous_inputs; both exits are 0.",
      "concern": "Coverage consists of short sequences from one small regression model."
    },
    {
      "id": "independent-eight-case-holdout",
      "passed": true,
      "evidence": "The reported regenerated prompts match holdout.json and the attached executed holdout.tsv in order, including U+202C and U+0651. The runner explicitly compares generated UTF-8 TSV bytes with the executed fixture. All eight CPU/GPU output sequences match and are distinct after removing row indices; both exits are 0.",
      "concern": "Regeneration is supported by the inspected generator and runtime verification receipt, rather than a fresh RNG execution. Single-token inputs, including a formatting control and combining mark, provide limited linguistic coverage; parity does not establish translation quality."
    },
    {
      "id": "upstream-batch-translation",
      "passed": true,
      "evidence": "Both CPU/GPU batch outputs exactly match the two expected sequences a,z,z,a and a,t,z,m,o,n. The fixture implements actual translate_batch execution, and both exits are 0.",
      "concern": null
    },
    {
      "id": "cpu-regression-tests",
      "passed": true,
      "evidence": "The CPU build completes, and cpu-tests.log explicitly reports all seven selected tests passing: five operators, upstream transliteration and greedy batch translation.",
      "concern": "This verifies the selected stock CPU tests. It does not establish a full regression pass for the patched GPU library."
    },
    {
      "id": "missing-model-negative",
      "passed": true,
      "evidence": "negative.log explicitly reports inability to open model.bin at the missing-model path. The result records exit 5, consistent with the fixture's exception handler.",
      "concern": null
    },
    {
      "id": "library-pairing-and-c550-use",
      "passed": true,
      "evidence": "CPU ldd resolves the stock CPU library; GPU ldd resolves candidate-gpu and MACA runtime/BLAS libraries. PIDs 443766 and 443866 run the GPU fixture against the expected inputs, map the candidate library and hold /dev/mxcd and renderD130 descriptors. Device inventory identifies the available C550 sGPU. Together with explicit Device::CUDA selection, successful inference and the device image, this supports scoped hardware execution.",
      "concern": "Both mx-smi process snapshots say 'no process found'. The positive process evidence comes from ps and /proc; no kernel trace or utilization measurement is supplied."
    }
  ],
  "critical_gaps": [],
  "reasoning": "The directly inspectable outputs, build diagnostics, runner logic, linkage and process records support the bounded functional E2 acceptance. The workload represents the stated regression path, with insufficient breadth for general CTranslate2 compatibility claims. Scores are ordered workload, MACA gap, deliverable, reuse and maintainability: 2 for the narrow regression workload; 3 for the reproduced compatibility failure and source remedy; 3 for the supplied patch, harness, plan and raw evidence; 2 for reusable but narrowly validated port changes; and 2 for pinned, reproducible validation with SDK coupling and unverified native-CUDA regressions. Applying weights 25/25/20/15/15 and dividing by 4 gives 61.25; every dimension meets 2/4. All 47/101/16/17 source-tree, patch, runner and applied-delta chunks are present in order. Their payload and full normalized hashes were not independently recomputed; integrity findings rely on supplied runtime verification records and textual consistency.",
  "e3_performance": {
    "status": "not_established",
    "performance_accepted": false,
    "reason": "No performance claim, comparative timing, throughput or independent NVIDIA CUDA B1 result is supplied. The missing CUDA comparison limits E3 qualification and does not automatically invalidate this functional E2 acceptance."
  },
  "public_release": {
    "status": "unverified",
    "goal_qualified": false,
    "reason": "public_default_branch_readback is null. Local artifacts and a passing trial do not verify a public GitLink default branch or bind this acceptance to a publicly verified release."
  }
}
