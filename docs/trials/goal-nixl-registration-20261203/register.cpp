#include <mcr/mc_runtime_api.h>
#include <ucp/api/ucp.h>

#include <array>
#include <cstdio>
#include <cstdlib>

void check(ucs_status_t status) {
    if (status != UCS_OK) {
        std::fprintf(stderr, "UCX: %s\n", ucs_status_string(status));
        std::exit(1);
    }
}

void check(mcError_t status) {
    if (status != mcSuccess) {
        std::fprintf(stderr, "MACA: %s\n", mcGetErrorString(status));
        std::exit(1);
    }
}

void verify(ucp_context_h context, void* address, const char* role, ucs_memory_type_t expected) {
    ucp_mem_map_params_t mapping{};
    mapping.field_mask = UCP_MEM_MAP_PARAM_FIELD_ADDRESS | UCP_MEM_MAP_PARAM_FIELD_LENGTH;
    mapping.address = address;
    mapping.length = 65536;
    ucp_mem_h handle;
    check(ucp_mem_map(context, &mapping, &handle));

    ucp_mem_attr_t attribute{};
    attribute.field_mask = UCP_MEM_ATTR_FIELD_ADDRESS | UCP_MEM_ATTR_FIELD_LENGTH | UCP_MEM_ATTR_FIELD_MEM_TYPE;
    check(ucp_mem_query(handle, &attribute));
    void* key;
    size_t key_size;
    check(ucp_rkey_pack(context, handle, &key, &key_size));
    std::printf("role=%s memory=%s packed_key_bytes=%zu address_match=%d length=%zu\n", role,
                ucs_memory_type_names[attribute.mem_type], key_size, attribute.address == address, attribute.length);
    ucp_rkey_buffer_release(key);
    check(ucp_mem_unmap(context, handle));
    if (attribute.mem_type != expected || attribute.address != address || attribute.length != mapping.length || key_size == 0) {
        std::exit(2);
    }
}

int main() {
    check(mcSetDevice(0));
    mcDeviceProp_t properties{};
    check(mcGetDeviceProperties(&properties, 0));
    std::printf("device=%s\n", properties.name);
    void* gpu;
    check(mcMalloc(&gpu, 65536));
    check(mcMemset(gpu, 0x7a, 65536));
    check(mcDeviceSynchronize());

    ucp_config_t* config;
    check(ucp_config_read(nullptr, nullptr, &config));
    ucp_params_t params{};
    params.field_mask = UCP_PARAM_FIELD_FEATURES;
    params.features = UCP_FEATURE_RMA;
    ucp_context_h context;
    check(ucp_init(&params, config, &context));
    ucp_config_release(config);
    std::array<unsigned char, 65536> host{};
    verify(context, host.data(), "control", UCS_MEMORY_TYPE_HOST);
    verify(context, gpu, "device", UCS_MEMORY_TYPE_MACA);
    ucp_cleanup(context);
    check(mcFree(gpu));
}
