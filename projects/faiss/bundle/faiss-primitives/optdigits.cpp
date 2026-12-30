#include <cuda_runtime_api.h>
#include <faiss/IndexFlat.h>
#include <faiss/IndexIVF.h>
#include <faiss/gpu/GpuIndexFlat.h>
#include <faiss/gpu/GpuIndexIVFFlat.h>
#include <faiss/gpu/StandardGpuResources.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

constexpr int dimension = 64;
constexpr int database_size = 3823;
constexpr int query_count = 1797;
constexpr int k = 10;
constexpr int lists = 8;
constexpr float tolerance = 0.001f;

std::vector<float> read_features(const char* path, int rows) {
    std::ifstream input(path);
    std::string line;
    std::vector<float> features;
    while (std::getline(input, line)) {
        std::istringstream row(line);
        int value;
        char delimiter;
        for (int dim = 0; dim < dimension; ++dim) {
            if (!(row >> value >> delimiter) || delimiter != ',' || value < 0 || value > 16) {
                throw std::runtime_error("invalid Optdigits feature");
            }
            features.push_back(static_cast<float>(value));
        }
        if (!(row >> value) || value < 0 || value > 9 || (row >> delimiter)) {
            throw std::runtime_error("invalid Optdigits label");
        }
    }
    if (features.size() != static_cast<size_t>(rows * dimension)) {
        throw std::runtime_error("unexpected number of rows");
    }
    return features;
}

void check(cudaError_t error) {
    if (error != cudaSuccess) {
        throw std::runtime_error(cudaGetErrorString(error));
    }
}

bool measure(
        const char* name,
        const std::vector<float>& database,
        const std::vector<float>& queries,
        const std::vector<float>& cpu,
        const std::vector<float>& actual,
        const std::vector<faiss::idx_t>& ids,
        bool exhaustive) {
    int invalid = 0;
    int hits = 0;
    float max_distance_error = 0;
    for (int query = 0; query < query_count; ++query) {
        for (int rank = 0; rank < k; ++rank) {
            const int pos = query * k + rank;
            const auto id = ids[pos];
            const auto begin = ids.begin() + query * k;
            if (id < 0 || id >= database_size || std::find(begin, ids.begin() + pos, id) != ids.begin() + pos ||
                (rank && actual[pos] < actual[pos - 1])) {
                ++invalid;
                continue;
            }
            float exact = 0;
            for (int dim = 0; dim < dimension; ++dim) {
                const float delta = queries[query * dimension + dim] - database[id * dimension + dim];
                exact += delta * delta;
            }
            const float error = std::abs(actual[pos] - exact);
            max_distance_error = std::max(max_distance_error, error);
            invalid += !(error <= tolerance) || (exhaustive && std::abs(cpu[pos] - exact) > tolerance);
            hits += exact <= cpu[(query + 1) * k - 1] + tolerance;
        }
    }
    const double recall = static_cast<double>(hits) / (query_count * k);
    std::printf("%s rows=%d invalid=%d recall_at_10_tie_aware=%.9f max_distance_error=%.9g\n",
                name, query_count * k, invalid, recall, max_distance_error);
    return invalid == 0 && (exhaustive ? hits == query_count * k : recall >= 0.90);
}

int main(int argc, char** argv) try {
    if (argc != 3 && argc != 4) {
        return 64;
    }
    const auto database = read_features(argv[1], database_size);
    const auto queries = read_features(argv[2], query_count);
    cudaDeviceProp props{};
    check(cudaGetDeviceProperties(&props, 0));
    if (props.warpSize != 64) {
        return 1;
    }
    std::printf("device=%s runtime_warp_size=%d\n", props.name, props.warpSize);
    float* gpu_input;
    check(cudaMalloc(reinterpret_cast<void**>(&gpu_input), queries.size() * sizeof(float)));
    check(cudaMemcpy(gpu_input, queries.data(), queries.size() * sizeof(float), cudaMemcpyHostToDevice));
    cudaPointerAttributes attributes{};
    check(cudaPointerGetAttributes(&attributes, gpu_input));
    if (attributes.type != cudaMemoryTypeDevice || attributes.device != 0) {
        return 1;
    }

    std::vector<faiss::idx_t> ids(query_count * k);
    std::vector<float> reference(query_count * k), distances(query_count * k);
    faiss::IndexFlatL2 cpu(dimension);
    cpu.add(database_size, database.data());
    cpu.search(query_count, queries.data(), k, reference.data(), ids.data());
    faiss::gpu::StandardGpuResources resources;
    faiss::gpu::GpuIndexFlatL2 flat(&resources, dimension);
    flat.add(database_size, database.data());
    flat.search(query_count, gpu_input, k, distances.data(), ids.data());
    check(cudaDeviceSynchronize());
    const bool flat_ok = measure("flat", database, queries, reference, distances, ids, true);

    faiss::gpu::GpuIndexIVFFlatConfig config;
    config.interleavedLayout = true;
    faiss::gpu::GpuIndexIVFFlat ivf(&resources, dimension, lists, faiss::METRIC_L2, config);
    ivf.train(database_size, database.data());
    ivf.add(database_size, database.data());
    faiss::SearchParametersIVF params;
    params.nprobe = lists;
    ivf.search(query_count, gpu_input, k, distances.data(), ids.data(), &params);
    check(cudaDeviceSynchronize());
    if (argc == 4) {
        ids[0] = -2;
    }
    const bool ivf_full_ok = measure("ivf_all_lists", database, queries, reference, distances, ids, true);

    params.nprobe = 4;
    ivf.search(query_count, gpu_input, k, distances.data(), ids.data(), &params);
    check(cudaDeviceSynchronize());
    const bool ivf_approx_ok = measure("ivf_four_lists", database, queries, reference, distances, ids, false);
    check(cudaFree(gpu_input));
    return flat_ok && ivf_full_ok && ivf_approx_ok ? 0 : 2;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
