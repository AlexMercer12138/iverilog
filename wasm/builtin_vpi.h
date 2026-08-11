#ifndef IVL_WASM_BUILTIN_VPI_H
#define IVL_WASM_BUILTIN_VPI_H

using ivl_vlog_startup_routine_t = void (*)(void);

extern "C" {
extern ivl_vlog_startup_routine_t system_vlog_startup_routines[];
extern ivl_vlog_startup_routine_t v2005_math_vlog_startup_routines[];
extern ivl_vlog_startup_routine_t v2009_vlog_startup_routines[];
}

ivl_vlog_startup_routine_t*
ivl_builtin_vpi_routines(const char*module_path);

#endif
