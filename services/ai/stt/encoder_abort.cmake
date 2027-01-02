# Build-only change for whisper.cpp v1.9.6. Fail closed on upstream drift.
file(READ "src/whisper.cpp" source)
set(anchor [=[        if (!ggml_graph_compute_helper(sched, gf, n_threads)) {
            return false;
        }
    }

    // cross
]=])
set(replacement [=[        // Abort within the synchronous CPU encoder. Never retain request data.
        auto set_abort = [&](ggml_abort_callback callback, void *data) {
            for (int i = 0; i < ggml_backend_sched_get_n_backends(sched); ++i) {
                auto backend = ggml_backend_sched_get_backend(sched, i);
                auto dev = ggml_backend_get_device(backend);
                if (!dev || ggml_backend_dev_type(dev) != GGML_BACKEND_DEVICE_TYPE_CPU) continue;
                auto reg = ggml_backend_dev_backend_reg(dev);
                auto set = (ggml_backend_set_abort_callback_t) ggml_backend_reg_get_proc_address(
                    reg, "ggml_backend_set_abort_callback");
                if (set) set(backend, callback, data);
            }
        };
        set_abort(abort_callback, abort_callback_data);
        const bool ok = ggml_graph_compute_helper(sched, gf, n_threads);
        set_abort(nullptr, nullptr);
        if (!ok) return false;
    }

    // cross
]=])
string(FIND "${source}" "${anchor}" first)
string(FIND "${source}" "${anchor}" last REVERSE)
if(first EQUAL -1 OR NOT first EQUAL last)
    message(FATAL_ERROR "Unexpected whisper encoder layout. Review the CPU cancellation hook.")
endif()
string(REPLACE "${anchor}" "${replacement}" patched "${source}")
file(WRITE "src/whisper.cpp" "${patched}")
