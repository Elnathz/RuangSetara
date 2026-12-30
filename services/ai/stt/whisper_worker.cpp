// Linux little-endian PCM16. One process per room, one request at a time.
#include <whisper.h>
#include <ggml-backend.h>
#include <cstdint>
#include <iostream>
#include <memory>
#include <string>
#include <vector>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    ggml_backend_load_all();
    auto config = whisper_context_default_params();
    config.use_gpu = false;
    std::unique_ptr<whisper_context, decltype(&whisper_free)> ctx(
        whisper_init_from_file_with_params(argv[1], config), whisper_free);
    if (!ctx) return 2;

    auto params = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    params.n_threads = 2;
    params.language = "id";
    params.audio_ctx = 256;
    params.no_context = true;
    params.no_timestamps = true;
    params.greedy.best_of = 5;
    params.beam_search.beam_size = 5;
    params.print_progress = params.print_realtime = params.print_timestamps = false;
    std::cout.write("RS01", 4).flush();

    uint32_t size;
    while (std::cin.read(reinterpret_cast<char *>(&size), sizeof(size))) {
        if (!size || size > 160000 || size % 640) return 3;
        std::vector<int16_t> pcm(size / 2);
        if (!std::cin.read(reinterpret_cast<char *>(pcm.data()), size)) return 4;
        std::vector<float> samples;
        samples.reserve(pcm.size());
        for (auto value : pcm) samples.push_back(value / 32768.0f);
        if (whisper_full(ctx.get(), params, samples.data(), samples.size())) return 5;
        std::string text;
        for (int i = 0; i < whisper_full_n_segments(ctx.get()); ++i) {
            text += whisper_full_get_segment_text(ctx.get(), i);
        }
        if (text.size() > 16384) return 6;
        size = static_cast<uint32_t>(text.size());
        std::cout.write(reinterpret_cast<char *>(&size), sizeof(size));
        if (!std::cout.write(text.data(), size).flush()) return 7;
    }
    return std::cin.eof() && !std::cin.gcount() ? 0 : 8;
}
