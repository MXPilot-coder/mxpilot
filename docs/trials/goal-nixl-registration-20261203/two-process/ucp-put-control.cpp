#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mcr/mc_runtime_api.h>
#include <string>
#include <thread>
#include <ucp/api/ucp.h>
#include <ucs/type/status.h>
#include <unistd.h>
#include <vector>
namespace fs = std::filesystem;
using namespace std::chrono_literals;
static void check(ucs_status_t s, const char *what) {
    if (s != UCS_OK) {
        std::cerr << what << ": " << ucs_status_string(s) << "\n";
        std::exit(1);
    }
}
static void check_ptr(ucs_status_ptr_t p, const char *what) {
    if (UCS_PTR_IS_ERR(p)) {
        std::cerr << what << ": " << ucs_status_string(UCS_PTR_STATUS(p))
                  << "\n";
        std::exit(1);
    }
}
static void finish_request(ucp_worker_h worker, ucs_status_ptr_t request,
                           const char *what) {
    check_ptr(request, what);
    if (!UCS_PTR_IS_PTR(request))
        return;
    ucs_status_t status;
    do {
        ucp_worker_progress(worker);
        status = ucp_request_check_status(request);
    } while (status == UCS_INPROGRESS);
    ucp_request_free(request);
    check(status, what);
}
static void wait_file(const fs::path &p) {
    for (int i = 0; i < 1000 && !fs::exists(p); ++i)
        std::this_thread::sleep_for(5ms);
    if (!fs::exists(p)) {
        std::cerr << "timeout waiting " << p << "\n";
        std::exit(3);
    }
}
static void write_bytes(const fs::path &p, const void *data, size_t n) {
    std::ofstream f(p, std::ios::binary);
    f.write((const char *)data, n);
    f.close();
    if (!f) {
        std::cerr << "write failed\n";
        std::exit(1);
    }
}
static std::vector<unsigned char> read_bytes(const fs::path &p) {
    std::ifstream f(p, std::ios::binary);
    return std::vector<unsigned char>((std::istreambuf_iterator<char>(f)), {});
}
int main(int argc, char **argv) {
    if (argc != 5 ||
        (std::string(argv[1]) != "0" && std::string(argv[1]) != "1"))
        return 64;
    int rank = std::atoi(argv[1]);
    fs::path dir = argv[2];
    fs::create_directories(dir);
    const size_t bytes = 262144;
    const std::string mode = argv[3];
    if (mode != "plain" && mode != "memh" && mode != "multi")
        return 64;
    const bool peer_errors = std::string(argv[4]) == "peer";
    mcError_t me = mcSetDevice(0);
    if (me != mcSuccess) {
        std::cerr << "mcSetDevice\n";
        return 1;
    }
    void *src = nullptr, *dst = nullptr;
    me = mcMalloc(&src, bytes);
    if (me != mcSuccess)
        return 1;
    me = mcMalloc(&dst, bytes);
    if (me != mcSuccess)
        return 1;
    me = mcMemset(src, 0x42 + rank, bytes);
    if (me != mcSuccess)
        return 1;
    me = mcMemset(dst, 0, bytes);
    if (me != mcSuccess)
        return 1;
    me = mcDeviceSynchronize();
    if (me != mcSuccess)
        return 1;
    ucp_config_t *config = nullptr;
    check(ucp_config_read(nullptr, nullptr, &config), "ucp_config_read");
    ucp_params_t params{};
    params.field_mask = UCP_PARAM_FIELD_FEATURES;
    params.features = UCP_FEATURE_RMA;
    ucp_context_h context = nullptr;
    check(ucp_init(&params, config, &context), "ucp_init");
    ucp_config_release(config);
    ucp_worker_params_t wp{};
    wp.field_mask = UCP_WORKER_PARAM_FIELD_THREAD_MODE;
    wp.thread_mode = UCS_THREAD_MODE_SINGLE;
    ucp_worker_h worker = nullptr;
    check(ucp_worker_create(context, &wp, &worker), "ucp_worker_create");
    ucp_address_t *waddr = nullptr;
    size_t wlen = 0;
    check(ucp_worker_get_address(worker, &waddr, &wlen), "worker_address");
    ucp_mem_map_params_t mp{};
    mp.field_mask =
        UCP_MEM_MAP_PARAM_FIELD_ADDRESS | UCP_MEM_MAP_PARAM_FIELD_LENGTH;
    mp.address = dst;
    mp.length = bytes;
    ucp_mem_h memh = nullptr;
    check(ucp_mem_map(context, &mp, &memh), "mem_map");
    void *rkeybuf = nullptr;
    size_t rkeylen = 0;
    check(ucp_rkey_pack(context, memh, &rkeybuf, &rkeylen), "rkey_pack");
    std::string prefix = (dir / ("rank" + std::to_string(rank))).string();
    write_bytes(prefix + ".worker", waddr, wlen);
    write_bytes(prefix + ".rkey", rkeybuf, rkeylen);
    std::ofstream info(prefix + ".tmp");
    info << (uintptr_t)dst << " " << rkeylen << " " << wlen << "\n";
    info.close();
    fs::rename(prefix + ".tmp", prefix + ".info");
    ucp_worker_release_address(worker, waddr);
    ucp_rkey_buffer_release(rkeybuf);
    int peer = 1 - rank;
    std::string pp = (dir / ("rank" + std::to_string(peer))).string();
    wait_file(pp + ".info");
    auto peerWorker = read_bytes(pp + ".worker");
    auto peerRkey = read_bytes(pp + ".rkey");
    std::ifstream pi(pp + ".info");
    uintptr_t remote = 0;
    size_t remoteRkeyLen = 0, remoteWlen = 0;
    pi >> remote >> remoteRkeyLen >> remoteWlen;
    if (peerRkey.size() != remoteRkeyLen || peerWorker.size() != remoteWlen) {
        std::cerr << "metadata length mismatch\n";
        return 1;
    }
    ucp_ep_params_t epParams{};
    epParams.field_mask = UCP_EP_PARAM_FIELD_REMOTE_ADDRESS;
    epParams.address = (const ucp_address_t *)peerWorker.data();
    if (peer_errors) {
        epParams.field_mask |= UCP_EP_PARAM_FIELD_ERR_HANDLING_MODE |
                               UCP_EP_PARAM_FIELD_ERR_HANDLER;
        epParams.err_mode = UCP_ERR_HANDLING_MODE_PEER;
        epParams.err_handler.cb = [](void *, ucp_ep_h, ucs_status_t s) {
            std::cerr << "peer_error=" << ucs_status_string(s) << "\n";
        };
    }
    ucp_ep_h ep = nullptr;
    check(ucp_ep_create(worker, &epParams, &ep), "ep_create");
    ucp_rkey_h rkey = nullptr;
    check(ucp_ep_rkey_unpack(ep, peerRkey.data(), &rkey), "rkey_unpack");
    ucp_mem_h source_mem = nullptr;
    ucp_request_param_t rp{};
    if (mode == "memh" || mode == "multi") {
        mp.address = src;
        check(ucp_mem_map(context, &mp, &source_mem), "source_mem_map");
        rp.op_attr_mask = UCP_OP_ATTR_FIELD_MEMH;
        rp.memh = source_mem;
    }
    if (mode == "multi")
        rp.op_attr_mask |= UCP_OP_ATTR_FLAG_MULTI_SEND;
    finish_request(worker, ucp_put_nbx(ep, src, bytes, remote, rkey, &rp),
                   "ucp_put_nbx");
    ucp_request_param_t fp{};
    finish_request(worker, ucp_ep_flush_nbx(ep, &fp), "ep_flush");
    std::ofstream(prefix + ".sent").close();
    for (int i = 0; i < 10000 && !fs::exists(pp + ".sent"); ++i) {
        ucp_worker_progress(worker);
        std::this_thread::sleep_for(1ms);
    }
    if (!fs::exists(pp + ".sent"))
        return 3;
    me = mcDeviceSynchronize();
    if (me != mcSuccess)
        return 1;
    std::vector<unsigned char> out(bytes);
    me = mcMemcpy(out.data(), dst, bytes, mcMemcpyDeviceToHost);
    if (me != mcSuccess)
        return 1;
    size_t bad = 0;
    for (auto x : out)
        bad += (x != (unsigned char)(0x42 + peer));
    std::cout << "rank=" << rank << " pid=" << getpid() << " bytes=" << bytes
              << " mismatches=" << bad << std::endl;
    std::ofstream(prefix + ".checked").close();
    for (int i = 0; i < 1000 && !fs::exists(pp + ".checked"); ++i) {
        ucp_worker_progress(worker);
        std::this_thread::sleep_for(1ms);
    }
    ucp_rkey_destroy(rkey);
    ucp_ep_destroy(ep);
    if (source_mem)
        check(ucp_mem_unmap(context, source_mem), "source_mem_unmap");
    check(ucp_mem_unmap(context, memh), "mem_unmap");
    ucp_worker_destroy(worker);
    ucp_cleanup(context);
    mcFree(src);
    mcFree(dst);
    return bad ? 2 : 0;
}
