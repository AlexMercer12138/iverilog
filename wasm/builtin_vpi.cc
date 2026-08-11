#include "builtin_vpi.h"

#include <cstring>

ivl_vlog_startup_routine_t*
ivl_builtin_vpi_routines(const char*module_path)
{
      const char*module_name = module_path;
      for (const char*cursor = module_path; *cursor; ++cursor) {
            if (*cursor == '/' || *cursor == '\\') module_name = cursor + 1;
      }

      if (std::strcmp(module_name, "system.vpi") == 0)
            return system_vlog_startup_routines;
      if (std::strcmp(module_name, "v2005_math.vpi") == 0)
            return v2005_math_vlog_startup_routines;
      if (std::strcmp(module_name, "v2009.vpi") == 0)
            return v2009_vlog_startup_routines;
      return nullptr;
}
