#include "wasm/builtin_vpi.h"

#include <cassert>

extern "C" {
ivl_vlog_startup_routine_t system_vlog_startup_routines[] = {nullptr};
ivl_vlog_startup_routine_t v2005_math_vlog_startup_routines[] = {nullptr};
ivl_vlog_startup_routine_t v2009_vlog_startup_routines[] = {nullptr};
}

int main()
{
      assert(ivl_builtin_vpi_routines("system.vpi") ==
             system_vlog_startup_routines);
      assert(ivl_builtin_vpi_routines("/tmp/v2005_math.vpi") ==
             v2005_math_vlog_startup_routines);
      assert(ivl_builtin_vpi_routines("C:\\tmp\\v2009.vpi") ==
             v2009_vlog_startup_routines);
      assert(ivl_builtin_vpi_routines("custom.vpi") == nullptr);
}
