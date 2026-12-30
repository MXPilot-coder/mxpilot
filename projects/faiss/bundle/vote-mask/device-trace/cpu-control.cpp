// Reuse the frozen vectors and CPU reference without executing a MACA query.
#define main optdigits_device_workload
#include "optdigits.cpp"
#undef main

int cpu_only(int argc, char** argv) try {
    if (argc != 3) {
        return 64;
    }
    const auto database = read_features(argv[1], database_size);
    const auto queries = read_features(argv[2], query_count);
    std::vector<faiss::idx_t> ids(query_count * k);
    std::vector<float> distances(query_count * k);
    faiss::IndexFlatL2 index(dimension);
    index.add(database_size, database.data());
    index.search(query_count, queries.data(), k, distances.data(), ids.data());
    if (!measure("cpu_control", database, queries, distances, distances, ids, true)) {
        return 2;
    }
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}

int main(int argc, char** argv) {
    const bool cpu = argc == 4 && std::string(argv[3]) == "--cpu-only";
    const int rc = cpu ? cpu_only(argc - 1, argv) : optdigits_device_workload(argc, argv);
    std::printf("workload_exit=%d\n", rc);
    return rc;
}
