// The C++ half of probe.m: a try that unwinds, so the probe's image carries the C++ personality
// routine as the app's does through React Native.

#include <stdexcept>

extern "C" int probe_cxx_unwinds(void) {
  try {
    throw std::runtime_error("probe");
  } catch (const std::exception &) {
    return 1;
  }
  return 0;
}
