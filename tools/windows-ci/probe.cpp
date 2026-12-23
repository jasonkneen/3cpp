// Windows CI probe: the shared headers alone, filling outlines and hashing
// the result, so a Windows compiler (MSVC here; clang/llvm-mingw elsewhere)
// is proven to produce the same triangulation as every other target.
// Expected for tools/windows-ci/outlines.txt: 1 case, hash 75d2128f968d93b4
#include <cstdio>
#include <cstdint>
#include <vector>
#define API extern "C"
#include "abi.hpp"
#include "scene.hpp"
#include "maths.hpp"
#include "shapes.hpp"
int main() {
  int n;
  long cases = 0;
  uint64_t h = 1469598103934665603ull;
  while (scanf("%d", &n) == 1) {
    std::vector<unsigned> ends;
    std::vector<double> p;
    for (int k = 0; k < n; k++) {
      int m;
      scanf("%d", &m);
      for (int i = 0; i < 2 * m; i++) {
        double v;
        scanf("%lf", &v);
        p.push_back(v);
      }
      ends.push_back(p.size() / 2);
    }
    std::vector<unsigned> o;
    cpp3::Earcut(o).cut(p.data(), ends);
    cases++;
    for (unsigned x : o) {
      h ^= x;
      h *= 1099511628211ull;
    }
    h ^= 0xffffffff;
    h *= 1099511628211ull;
  }
  printf("%ld cases, hash %016llx\n", cases, (unsigned long long)h);
}
