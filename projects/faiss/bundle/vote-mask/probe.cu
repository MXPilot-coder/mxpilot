#include <cuda_runtime.h>
#include <cstdio>
#include <cstdlib>

constexpr int threads = 128;
constexpr int cases = 4;
struct Vote { int cuda_mask; int logical_mask; };

__global__ void test_vote(Vote* output) {
    const int lane = __lane_id();
    const int segment = lane / 32;
    const auto mask = 0xffffffffULL << (segment * 32);
    for (int pattern = 0; pattern < cases; ++pattern) {
        const int predicate = (lane % 32 == 7) && ((pattern & (1 << segment)) != 0);
        auto& vote = output[pattern * threads + threadIdx.x];
        vote.cuda_mask = __any_sync(0xffffffff, predicate);
        vote.logical_mask = __any_sync(mask, predicate);
    }
}

void check(cudaError_t code) {
    if (code != cudaSuccess) {
        std::fprintf(stderr, "%s\n", cudaGetErrorString(code));
        std::exit(1);
    }
}

int main() {
    cudaDeviceProp device{};
    check(cudaGetDeviceProperties(&device, 0));
    if (device.warpSize != 64) {
        return 1;
    }
    std::printf("device=%s wave=%d threads=%d cases=%d\n", device.name, device.warpSize, threads, cases);
    Vote* buffer;
    Vote result[threads * cases];
    check(cudaMalloc(reinterpret_cast<void**>(&buffer), sizeof(result)));
    test_vote<<<1, threads>>>(buffer);
    check(cudaGetLastError());
    check(cudaDeviceSynchronize());
    check(cudaMemcpy(result, buffer, sizeof(result), cudaMemcpyDeviceToHost));
    check(cudaFree(buffer));
    int before = 0, after = 0;
    for (int pattern = 0; pattern < cases; ++pattern) {
        int before_case = 0, after_case = 0;
        for (int thread = 0; thread < threads; ++thread) {
            const auto& vote = result[pattern * threads + thread];
            const bool expected = (pattern & (1 << ((thread % 64) / 32))) != 0;
            before_case += vote.cuda_mask != expected;
            after_case += vote.logical_mask != expected;
        }
        std::printf("predicate_groups=%d cuda_mask_errors=%d logical_mask_errors=%d\n", pattern, before_case, after_case);
        before += before_case;
        after += after_case;
    }
    std::printf("cuda_mask_errors=%d logical_mask_errors=%d\n", before, after);
    return before == 128 && after == 0 ? 0 : 2;
}
