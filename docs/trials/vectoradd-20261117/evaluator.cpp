// MXPilot frozen CPU-reference evaluator; not a performance benchmark.
#define main upstream_sample_main
#include "vectorAdd.maca.cpp"
#undef main
#include <vector>
#include <cmath>
#include <cstdio>
#include <cstdlib>

static void checked(mcError_t code, const char* operation) {
  if (code != mcSuccess) { std::fprintf(stderr, "%s failed: %s\n", operation, mcGetErrorString(code)); std::exit(2); }
}
int main() {
  int count = 0;
  checked(mcGetDeviceCount(&count), "device_count");
  if (count < 1) return 3;
  checked(mcSetDevice(0), "select_device");
  const int sizes[] = {1, 255, 256, 257, 1024, 65537};
  int verified = 0;
  double max_error = 0;
  for (int n : sizes) {
    std::vector<float> a(n), b(n), result(n);
    for (int i=0; i<n; ++i) { a[i] = float(i%97-48)/16.0f; b[i] = float(i%31-15)/32.0f; }
    float *da=nullptr, *db=nullptr, *dc=nullptr;
    checked(mcMalloc((void**)&da, n*sizeof(float)), "allocate_a");
    checked(mcMalloc((void**)&db, n*sizeof(float)), "allocate_b");
    checked(mcMalloc((void**)&dc, n*sizeof(float)), "allocate_c");
    checked(mcMemcpy(da,a.data(),n*sizeof(float),mcMemcpyHostToDevice), "upload_a");
    checked(mcMemcpy(db,b.data(),n*sizeof(float),mcMemcpyHostToDevice), "upload_b");
    vecAdd<<<(n+255)/256,256>>>(da,db,dc,n);
    checked(mcGetLastError(), "launch");
    checked(mcDeviceSynchronize(), "synchronize");
    checked(mcMemcpy(result.data(),dc,n*sizeof(float),mcMemcpyDeviceToHost), "download");
    for (int i=0; i<n; ++i) {
      const double expected = double(a[i])+double(b[i]);
      const double error = std::fabs(double(result[i])-expected);
      if (!std::isfinite(result[i]) || error > 1e-6) { std::fprintf(stderr,"mismatch n=%d i=%d\n",n,i); return 4; }
      if (error > max_error) max_error = error;
      ++verified;
    }
    checked(mcFree(da),"free_a"); checked(mcFree(db),"free_b"); checked(mcFree(dc),"free_c");
  }
  std::printf("MXPILOT_EVALUATOR {\"cases_passed\":6,\"cases_total\":6,\"elements_checked\":%d,\"max_abs_error\":%.12g,\"device_count\":%d}\n",verified,max_error,count);
  return 0;
}
