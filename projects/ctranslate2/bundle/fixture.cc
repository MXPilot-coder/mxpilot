#include <ctranslate2/devices.h>
#include <ctranslate2/translator.h>

#include <chrono>
#include <fstream>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

static std::vector<std::vector<std::string>> read_inputs(const char* path) {
    std::ifstream input(path);
    if (!input) throw std::runtime_error("cannot open fixture");
    std::vector<std::vector<std::string>> cases;
    std::string line;
    while (std::getline(input, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) throw std::runtime_error("empty fixture line");
        std::vector<std::string> tokens;
        size_t start = 0;
        while (true) {
            const size_t end = line.find('\t', start);
            const size_t stop = end == std::string::npos ? line.size() : end;
            if (stop == start) throw std::runtime_error("empty token in fixture");
            tokens.push_back(line.substr(start, stop - start));
            if (end == std::string::npos) break;
            start = end + 1;
        }
        cases.push_back(std::move(tokens));
    }
    if (cases.empty()) throw std::runtime_error("fixture has no cases");
    return cases;
}

int main(int argc, char** argv) {
    if (argc != 7) return 2;
    const std::string device_name = argv[2];
    const std::string run_mode = argv[4];
    if ((device_name != "cpu" && device_name != "gpu")
        || (run_mode != "batch" && run_mode != "single")) return 2;
    const bool use_gpu = device_name == "gpu";
    try {
        const auto inputs = read_inputs(argv[3]);
        ctranslate2::Translator translator(
            argv[1], use_gpu ? ctranslate2::Device::CUDA : ctranslate2::Device::CPU,
            ctranslate2::ComputeType::FLOAT32);
        ctranslate2::TranslationOptions options;
        options.beam_size = std::stoul(argv[5]);
        std::vector<ctranslate2::TranslationResult> results;
        if (run_mode == "batch") {
            results = translator.translate_batch(inputs, options);
        } else {
            for (const auto& input : inputs) {
                auto result = translator.translate_batch({input}, options);
                if (result.size() != 1) return 3;
                results.push_back(std::move(result.front()));
            }
        }
        if (results.size() != inputs.size()) return 3;
        for (size_t index = 0; index < results.size(); ++index) {
            const auto& tokens = results[index].output();
            if (tokens.empty()) return 4;
            std::cout << index;
            for (const auto& token : tokens) std::cout << '\t' << token;
            std::cout << '\n';
        }
        std::cout.flush();
        const auto sleep_seconds = std::stoul(argv[6]);
        if (use_gpu && sleep_seconds > 0)
            std::this_thread::sleep_for(std::chrono::seconds(sleep_seconds));
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 5;
    }
}
