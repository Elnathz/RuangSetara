#!/usr/bin/env bash
set -euo pipefail
out=$1
cmake -P "$out/encoder_abort.cmake"
cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON \
  -DGGML_NATIVE=OFF -DGGML_BACKEND_DL=ON -DGGML_OPENMP=ON \
  -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF
cmake --build build --target whisper -j2
g++ -O2 -std=c++17 -Iinclude -Iggml/include "$out/worker.cpp" \
  -Lbuild/bin -lwhisper -lggml -Wl,-rpath-link,build/bin -o "$out/rs02"
cp -L build/bin/libwhisper.so.1 "$out/"
