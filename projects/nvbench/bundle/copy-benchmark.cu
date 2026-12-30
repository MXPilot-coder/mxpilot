// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
#include <nvbench/nvbench.cuh>
#include <nvbench/cuda_call.cuh>
#include <nvbench/main.cuh>

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <vector>

namespace
{
struct device_buffers
{
  void *source = nullptr;
  void *destination = nullptr;

  ~device_buffers()
  {
    cudaFree(destination);
    cudaFree(source);
  }
};

struct copy_events
{
  cudaEvent_t start = nullptr;
  cudaEvent_t stop = nullptr;

  ~copy_events()
  {
    if (stop)
      cudaEventDestroy(stop);
    if (start)
      cudaEventDestroy(start);
  }
};

void copy_benchmark(nvbench::state &state)
{
  const auto bytes = static_cast<std::size_t>(state.get_int64("Bytes"));
  std::vector<std::uint8_t> expected(bytes);
  std::uint32_t generator = 0xa2742be1U;
  for (auto &byte : expected)
  {
    generator ^= generator << 13;
    generator ^= generator >> 17;
    generator ^= generator << 5;
    byte = static_cast<std::uint8_t>(generator);
  }

  device_buffers buffers;
  NVBENCH_CUDA_CALL(cudaMalloc(&buffers.source, bytes));
  NVBENCH_CUDA_CALL(cudaMalloc(&buffers.destination, bytes));
  NVBENCH_CUDA_CALL(cudaMemcpy(buffers.source, expected.data(), bytes, cudaMemcpyHostToDevice));
  NVBENCH_CUDA_CALL(cudaMemset(buffers.destination, 0, bytes));
  const auto enqueue = [&](cudaStream_t stream) {
    NVBENCH_CUDA_CALL(cudaMemcpyAsync(buffers.destination, buffers.source, bytes,
                                     cudaMemcpyDeviceToDevice, stream));
  };

  state.add_global_memory_reads<std::uint8_t>(bytes, "Read Bytes");
  state.add_global_memory_writes<std::uint8_t>(bytes, "Written Bytes");
  state.exec(nvbench::exec_tag::gpu | nvbench::exec_tag::no_batch, [&](nvbench::launch &launch) {
    enqueue(launch.get_stream());
  });

  std::vector<std::uint8_t> observed(bytes);
  const auto verify_copy = [&] {
    NVBENCH_CUDA_CALL(cudaMemcpy(observed.data(), buffers.destination, bytes, cudaMemcpyDeviceToHost));
    std::size_t mismatches = 0;
    for (std::size_t i = 0; i < bytes; ++i)
      mismatches += observed[i] != expected[i];
    return mismatches;
  };
  if (std::getenv("MXPILOT_CORRUPT_COPY"))
  {
    const auto changed_byte = expected[bytes / 2] ^ 0x80;
    NVBENCH_CUDA_CALL(cudaMemset(static_cast<std::uint8_t *>(buffers.destination) + bytes / 2,
                                changed_byte, 1));
  }
  const auto measured_mismatches = verify_copy();
  std::fprintf(stderr, "copy_check phase=nvbench bytes=%zu mismatches=%zu\n",
               bytes, measured_mismatches);
  if (measured_mismatches != 0)
    throw std::runtime_error("Device copy failed byte comparison.");

  NVBENCH_CUDA_CALL(cudaMemset(buffers.destination, 0, bytes));
  copy_events events;
  NVBENCH_CUDA_CALL(cudaEventCreate(&events.start));
  NVBENCH_CUDA_CALL(cudaEventCreate(&events.stop));
  const auto stream = state.get_cuda_stream().get_stream();
  constexpr int samples = 16;
  double reference_ms = 0;
  for (int sample = 0; sample < samples; ++sample)
  {
    NVBENCH_CUDA_CALL(cudaEventRecord(events.start, stream));
    enqueue(stream);
    NVBENCH_CUDA_CALL(cudaEventRecord(events.stop, stream));
    NVBENCH_CUDA_CALL(cudaEventSynchronize(events.stop));
    float elapsed_ms = 0;
    NVBENCH_CUDA_CALL(cudaEventElapsedTime(&elapsed_ms, events.start, events.stop));
    if (!std::isfinite(elapsed_ms) || elapsed_ms <= 0)
      throw std::runtime_error("Manual copy timing is not positive and finite.");
    reference_ms += elapsed_ms;
  }

  const auto mismatches = verify_copy();
  std::fprintf(stderr, "copy_check phase=manual bytes=%zu mismatches=%zu samples=%d manual_mean_ms=%.9g\n",
               bytes, mismatches, samples, reference_ms / samples);
  if (mismatches != 0)
    throw std::runtime_error("Device copy failed byte comparison.");
}
NVBENCH_BENCH(copy_benchmark).add_int64_axis("Bytes", {4096, 67108864});
}

NVBENCH_MAIN
