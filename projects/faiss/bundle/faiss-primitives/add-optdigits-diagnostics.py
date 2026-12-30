"""Generate a diagnostic variant without changing the frozen workload source."""

from pathlib import Path


original = Path('optdigits.cpp').read_text(encoding='utf-8')


def replace(source, old, new):
    if source.count(old) != 1:
        raise ValueError('Unexpected frozen source')
    return source.replace(old, new)


variant = replace(original, '    int invalid = 0;\n', '''    int invalid = 0;
    int bad_id = 0, duplicate = 0, out_of_order = 0, wrong_l2 = 0, different_rank = 0;
    float rank_error = 0;
''')
variant = replace(variant, '''            if (id < 0 || id >= database_size || std::find(begin, ids.begin() + pos, id) != ids.begin() + pos ||
                (rank && actual[pos] < actual[pos - 1])) {
                ++invalid;
                continue;
            }''', '''            if (id < 0 || id >= database_size) {
                ++bad_id;
                ++invalid;
                continue;
            }
            const bool repeated = std::find(begin, ids.begin() + pos, id) != ids.begin() + pos;
            const bool decreasing = rank && actual[pos] < actual[pos - 1];
            duplicate += repeated;
            out_of_order += decreasing;''')
variant = replace(variant, '''            invalid += !(error <= tolerance) || (exhaustive && std::abs(cpu[pos] - exact) > tolerance);''', '''            const bool distance_wrong = !(error <= tolerance);
            const bool rank_wrong = exhaustive && std::abs(cpu[pos] - exact) > tolerance;
            wrong_l2 += distance_wrong;
            different_rank += rank_wrong;
            rank_error = std::max(rank_error, std::abs(cpu[pos] - exact));
            invalid += repeated || decreasing || distance_wrong || rank_wrong;''')
variant = replace(variant, '''    const double recall = static_cast<double>(hits)''', '''    std::printf("%s diagnosis invalid_id=%d duplicate=%d unsorted=%d wrong_l2=%d different_rank=%d max_rank_error=%.9g\\n",
                name, bad_id, duplicate, out_of_order, wrong_l2, different_rank, rank_error);
    const double recall = static_cast<double>(hits)''')
variant = replace(variant, '''    faiss::gpu::StandardGpuResources resources;''', '''    int cpu_rank_disagreements = 0;
    std::vector<int> all_distances(database_size);
    for (int query = 0; query < query_count; ++query) {
        for (int id = 0; id < database_size; ++id) {
            int sum = 0;
            for (int dim = 0; dim < dimension; ++dim) {
                const int diff = int(queries[query * dimension + dim]) - int(database[id * dimension + dim]);
                sum += diff * diff;
            }
            all_distances[id] = sum;
        }
        std::partial_sort(all_distances.begin(), all_distances.begin() + k, all_distances.end());
        for (int rank = 0; rank < k; ++rank) {
            const int pos = query * k + rank;
            cpu_rank_disagreements += std::abs(reference[pos] - all_distances[rank]) > tolerance;
            reference[pos] = static_cast<float>(all_distances[rank]);
        }
    }
    std::printf("faiss_cpu_vs_integer_reference_different_ranks=%d\\n", cpu_rank_disagreements);
    faiss::gpu::StandardGpuResources resources;''')

Path('optdigits-diagnostic.cpp').write_text(variant, encoding='utf-8', newline='\n')
