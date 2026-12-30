#include <cuda_runtime_api.h>
#include <faiss/IndexFlat.h>
#include <faiss/IndexIVF.h>
#include <faiss/gpu/GpuIndexFlat.h>
#include <faiss/gpu/GpuIndexIVFFlat.h>
#include <faiss/gpu/StandardGpuResources.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>

int main(int argc, char**) {
    constexpr int size = 1024;
    constexpr int dims = 48;
    constexpr int lists = 8;
    constexpr int queries = 16;
    constexpr int k = 10;
    constexpr float tolerance = 0.0002f;
    cudaDeviceProp props{};
    if (cudaGetDeviceProperties(&props, 0) != cudaSuccess || props.warpSize != 64) {
        return 1;
    }
    std::printf("device=%s runtime_warp_size=%d\n", props.name, props.warpSize);
    std::vector<float> database(size * dims);
    std::uint32_t random = 0x312abc42;
    for (auto& value : database) {
        random ^= random << 13;
        random ^= random >> 17;
        random ^= random << 5;
        value = static_cast<float>(random >> 8) / 8388608.0f - 1.0f;
    }
    std::array<float, queries * dims> input{};
    for (int i = 0; i < queries; ++i) {
        for (int dim = 0; dim < dims; ++dim) {
            input[i * dims + dim] = database[i * 61 * dims + dim] + 1.0f / 64;
        }
    }

    std::array<faiss::idx_t, queries * k> expected_ids{}, flat_ids{}, ivf_ids{};
    std::array<float, queries * k> expected_distances{}, flat_distances{}, ivf_distances{};
    faiss::IndexFlatL2 cpu(dims);
    cpu.add(size, database.data());
    cpu.search(queries, input.data(), k, expected_distances.data(), expected_ids.data());

    faiss::gpu::StandardGpuResources resources;
    faiss::gpu::GpuIndexFlatL2 flat(&resources, dims);
    flat.add(size, database.data());
    flat.search(queries, input.data(), k, flat_distances.data(), flat_ids.data());
    faiss::gpu::GpuIndexIVFFlatConfig cfg;
    cfg.interleavedLayout = true;
    faiss::gpu::GpuIndexIVFFlat ivf(&resources, dims, lists, faiss::METRIC_L2, cfg);
    ivf.train(size, database.data());
    ivf.add(size, database.data());
    faiss::SearchParametersIVF search;
    search.nprobe = lists;
    ivf.search(queries, input.data(), k, ivf_distances.data(), ivf_ids.data(), &search);
    if (cudaDeviceSynchronize() != cudaSuccess || flat.getDevice() != 0 || ivf.getDevice() != 0) {
        return 1;
    }
    if (argc == 2) {
        ++ivf_ids[0];
    }
    std::puts("query,rank,cpu_id,flat_id,ivf_id,cpu_l2,flat_l2,ivf_l2");
    int flat_failure = 0, ivf_failure = 0;
    for (int i = 0; i < queries * k; ++i) {
        flat_failure += flat_ids[i] != expected_ids[i] ||
                !(std::abs(flat_distances[i] - expected_distances[i]) <= tolerance);
        ivf_failure += ivf_ids[i] != expected_ids[i] ||
                !(std::abs(ivf_distances[i] - expected_distances[i]) <= tolerance);
        std::printf("%d,%d,%lld,%lld,%lld,%.8g,%.8g,%.8g\n", i / k, i % k,
                    static_cast<long long>(expected_ids[i]), static_cast<long long>(flat_ids[i]),
                    static_cast<long long>(ivf_ids[i]), expected_distances[i], flat_distances[i], ivf_distances[i]);
    }
    std::printf("queries=%d k=%d flat_failures=%d ivf_failures=%d\n", queries, k, flat_failure, ivf_failure);
    return flat_failure == 0 && ivf_failure == 0 ? 0 : 2;
}
