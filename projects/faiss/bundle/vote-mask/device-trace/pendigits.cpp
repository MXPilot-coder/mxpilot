#include <cuda_runtime_api.h>
#include <faiss/IndexFlat.h>
#include <faiss/IndexIVFFlat.h>
#include <faiss/gpu/GpuIndexFlat.h>
#include <faiss/gpu/GpuIndexIVFFlat.h>
#include <faiss/gpu/StandardGpuResources.h>
#include <faiss/index_io.h>

#include <algorithm>
#include <cstdio>
#include <fstream>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

constexpr int dims = 16;
constexpr int rows = 7494;
constexpr int queries = 513;
constexpr int lists = 64;

void require(bool condition, const char* message) {
    if (!condition) {
        throw std::runtime_error(message);
    }
}

void device_check(cudaError_t code) {
    require(code == cudaSuccess, cudaGetErrorString(code));
}

std::vector<float> matrix(const char* filename, int size) {
    std::ifstream file(filename);
    std::string line;
    std::vector<float> values;
    while (std::getline(file, line)) {
        std::istringstream entries(line);
        for (int column = 0; column < dims; ++column) {
            int value;
            char delimiter;
            require(bool(entries >> value) && value >= 0 && value <= 100, "invalid feature value");
            if (column != dims - 1) {
                require(bool(entries >> delimiter) && delimiter == ',', "invalid feature separator");
            }
            values.push_back(float(value));
        }
        require((entries >> std::ws).eof(), "unexpected feature");
    }
    require(values.size() == size * dims, "wrong number of rows");
    return values;
}

std::unique_ptr<faiss::IndexIVFFlat> train(
        const std::vector<float>& database, faiss::IndexFlatL2& quantizer) {
    auto index = std::make_unique<faiss::IndexIVFFlat>(&quantizer, dims, lists);
    index->cp.seed = 1234;
    index->cp.niter = 25;
    index->cp.nredo = 1;
    index->train(rows, database.data());
    index->add(rows, database.data());
    require(index->ntotal == rows, "trained index size mismatch");
    size_t assigned = 0;
    for (int i = 0; i < lists; ++i) {
        assigned += index->get_list_size(i);
        std::printf("list=%d entries=%zu\n", i, index->get_list_size(i));
    }
    require(assigned == rows, "assignment size mismatch");
    return index;
}

int run(int argc, char** argv) {
    if (argc == 4 && std::string(argv[1]) == "prepare") {
        auto database = matrix(argv[2], rows);
        faiss::IndexFlatL2 quantizer(dims);
        auto index = train(database, quantizer);
        faiss::write_index(index.get(), argv[3]);
        return 0;
    }
    require(argc == 8, "expected mode, database, queries, CPU IVF index, k, batch size, output");
    const std::string mode(argv[1]);
    require(mode == "flat" || mode == "interleaved" || mode == "noninterleaved" || mode == "cpu",
            "unknown index mode");
    const int k = std::stoi(argv[5]);
    const int batch = std::stoi(argv[6]);
    require((k == 1 || k == 32 || k == 33) && (batch == 256 || batch == 513), "unfrozen configuration");
    const auto database = matrix(argv[2], rows);
    const auto input = matrix(argv[3], queries);
    std::vector<float> distances(queries * k);
    std::vector<faiss::idx_t> ids(queries * k);
    auto search = [&](faiss::Index& index, const float* query, const faiss::SearchParameters* params) {
        for (int first = 0; first < queries; first += batch) {
            const int count = std::min(batch, queries - first);
            index.search(count, query + first * dims, k, distances.data() + first * k,
                         ids.data() + first * k, params);
            if (mode != "cpu") {
                device_check(cudaDeviceSynchronize());
            }
            std::printf("batch_start=%d batch_size=%d\n", first, count);
        }
    };
    if (mode == "cpu") {
        faiss::IndexFlatL2 index(dims);
        index.add(rows, database.data());
        search(index, input.data(), nullptr);
    } else {
        cudaDeviceProp properties{};
        device_check(cudaGetDeviceProperties(&properties, 0));
        require(properties.warpSize == 64, "unexpected wave size");
        float* device_queries;
        device_check(cudaMalloc(reinterpret_cast<void**>(&device_queries), input.size() * sizeof(float)));
        device_check(cudaMemcpy(device_queries, input.data(), input.size() * sizeof(float), cudaMemcpyHostToDevice));
        cudaPointerAttributes attributes{};
        device_check(cudaPointerGetAttributes(&attributes, device_queries));
        require(attributes.type == cudaMemoryTypeDevice && attributes.device == 0, "queries not on the device");
        std::printf("device=%s memory=device wave_size=%d\n", properties.name, properties.warpSize);
        faiss::gpu::StandardGpuResources resources;
        if (mode == "flat") {
            faiss::gpu::GpuIndexFlatL2 index(&resources, dims);
            require(index.getDevice() == 0, "unexpected Flat device index");
            index.add(rows, database.data());
            search(index, device_queries, nullptr);
        } else {
            std::unique_ptr<faiss::Index> fixture(faiss::read_index(argv[4]));
            auto* source = dynamic_cast<faiss::IndexIVFFlat*>(fixture.get());
            require(source && source->ntotal == rows && source->nlist == lists, "invalid frozen IVF fixture");
            faiss::gpu::GpuIndexIVFFlatConfig config;
            config.interleavedLayout = mode == "interleaved";
            faiss::gpu::GpuIndexIVFFlat index(&resources, source, config);
            require(index.getDevice() == 0 && index.ntotal == rows, "unexpected IVF device or size");
            faiss::SearchParametersIVF params;
            params.nprobe = lists;
            search(index, device_queries, &params);
        }
        device_check(cudaFree(device_queries));
    }

    std::ofstream output(argv[7]);
    output.precision(9);
    output << "ordinal,rank,id,squared_l2\n";
    for (int ordinal = 0; ordinal < queries; ++ordinal) {
        for (int rank = 0; rank < k; ++rank) {
            const int position = ordinal * k + rank;
            output << ordinal << ',' << rank << ',' << ids[position] << ',' << distances[position] << '\n';
        }
    }
    output.close();
    require(bool(output), "could not save result rows");
    return 0;
}

int main(int argc, char** argv) {
    int rc = 1;
    try {
        rc = run(argc, argv);
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
    }
    std::printf("workload_exit=%d\n", rc);
    return rc;
}
