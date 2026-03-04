// Loads all scraped logo images, computes perceptual hashes and color histograms then groups them into clusters by visual similarity
// Outputs clusters_output.csv and clusters_report.html

#include <opencv2/opencv.hpp>
#include <filesystem>
#include <iostream>
#include <fstream>
#include <vector>
#include <string>
#include <algorithm>
#include <numeric>
#include <unordered_map>
#include <set>
#include <iomanip>
#include "ImageLoader.h"

namespace fs = std::filesystem;

// Thresholds for Phase 1 (intra-brand) and Phase 2 (cross-brand) comparisons
// PH = perceptual hash hamming distance, EH = edge hash hamming distance,
// HIST = histogram correlation (0-1, higher = more similar)
const int    PH_INTRA          = 10;
const int    EH_INTRA          = 25;
const double HIST_INTRA        = 0.40;
const int    BRAND_MERGE_PH    = 4;
const int    BRAND_MERGE_EH    = 6;
const double BRAND_MERGE_HIST  = 0.92;
const int    MONSTER_THRESHOLD = 20;  // clusters above this size are flagged in the report

struct LogoInfo {
    std::string filename, domain, brand;
    bool        isWeak;
    uint64_t    pHash, edgeHash;
    cv::Mat     hist;
};

// Extracts a normalised brand name from a domain string
// "kia-berlin_de" -> "kia", "lidl-immobilien_de" -> "lidl",
// "de-heus_nl" -> "de-heus" (short prefix kept), "medef31_fr" -> "medef"
std::string extractBrand(const std::string& domain) {
    size_t us = domain.find('_');
    std::string s = (us != std::string::npos) ? domain.substr(0, us) : domain;

    size_t dash = s.find('-');
    if (dash == std::string::npos) {
        std::string b = s;
        std::transform(b.begin(), b.end(), b.begin(), ::tolower);
        return b;
    }

    std::string prefix = s.substr(0, dash);
    std::string brand;
    if (prefix.size() >= 3) {
        brand = prefix;
    } else {
        // Short prefix ("de-") — keep the compound name up to the next dash
        size_t dash2 = s.find('-', dash + 1);
        brand = (dash2 == std::string::npos) ? s : s.substr(0, dash2);
    }

    std::transform(brand.begin(), brand.end(), brand.begin(), ::tolower);

    // Strip trailing digits so numbered franchises share a brand: "medef31" -> "medef"
    while (!brand.empty() && std::isdigit((unsigned char)brand.back()))
        brand.pop_back();
    if (brand.empty()) brand = s;

    return brand;
}

// Crops whitespace/black borders so hashes aren't thrown off by padding differences
cv::Mat cropToContent(const cv::Mat& img) {
    cv::Mat gray;
    cv::cvtColor(img, gray, cv::COLOR_BGR2GRAY);
    cv::Mat notWhite, notBlack, mask;
    cv::threshold(gray, notWhite, 240, 255, cv::THRESH_BINARY_INV);
    cv::threshold(gray, notBlack, 15,  255, cv::THRESH_BINARY);
    cv::bitwise_and(notWhite, notBlack, mask);
    cv::Rect bbox = cv::boundingRect(mask);
    if (bbox.width < 5 || bbox.height < 5) return img;
    int pad = 4;
    bbox.x      = std::max(0, bbox.x - pad);
    bbox.y      = std::max(0, bbox.y - pad);
    bbox.width  = std::min(img.cols - bbox.x, bbox.width  + pad * 2);
    bbox.height = std::min(img.rows - bbox.y, bbox.height + pad * 2);
    return img(bbox).clone();
}

cv::Mat normalizeForHashing(const cv::Mat& img) {
    cv::Mat cropped = cropToContent(img);
    const int SZ = 128;
    float scale = std::min(SZ / (float)cropped.cols, SZ / (float)cropped.rows);
    int nw = (int)(cropped.cols * scale), nh = (int)(cropped.rows * scale);
    cv::Mat resized;
    cv::resize(cropped, resized, cv::Size(nw, nh), 0, 0, cv::INTER_AREA);
    cv::Mat canvas(SZ, SZ, CV_8UC3, cv::Scalar(255, 255, 255));
    resized.copyTo(canvas(cv::Rect((SZ - nw) / 2, (SZ - nh) / 2, nw, nh)));
    return canvas;
}

uint64_t computePHash(const cv::Mat& img) {
    cv::Mat gray, resized, dctMat;
    cv::cvtColor(img, gray, cv::COLOR_BGR2GRAY);
    cv::resize(gray, resized, cv::Size(32, 32));
    resized.convertTo(resized, CV_32F);
    cv::dct(resized, dctMat);
    double mean = 0.0;
    for (int i = 0; i < 8; i++)
        for (int j = 0; j < 8; j++)
            mean += dctMat.at<float>(i, j);
    mean /= 64.0;
    uint64_t hash = 0;
    for (int i = 0; i < 8; i++)
        for (int j = 0; j < 8; j++)
            if (dctMat.at<float>(i, j) > mean)
                hash |= 1ULL << (i * 8 + j);
    return hash;
}

// Catches shape differences that pHash can miss (e.g. same colours, different shape).
uint64_t computeEdgeHash(const cv::Mat& img) {
    cv::Mat gray, blurred, edges, small;
    cv::cvtColor(img, gray, cv::COLOR_BGR2GRAY);
    cv::GaussianBlur(gray, blurred, cv::Size(3, 3), 0);
    cv::Canny(blurred, edges, 50, 150);
    cv::resize(edges, small, cv::Size(16, 16));
    uint64_t hash = 0;
    for (int i = 0; i < 16; i++)
        for (int j = 0; j < 16; j++)
            if (small.at<uchar>(i, j) > 0)
                hash |= 1ULL << (i * 16 + j);
    return hash;
}

// histogram — catches colour differences that hashes can miss
cv::Mat computeHistogram(const cv::Mat& img) {
    cv::Mat hsv;
    cv::cvtColor(img, hsv, cv::COLOR_BGR2HSV);
    int histSize[] = {32, 32};
    float h_range[] = {0, 180}, s_range[] = {0, 256};
    const float* ranges[] = {h_range, s_range};
    int channels[] = {0, 1};
    cv::Mat hist;
    cv::calcHist(&hsv, 1, channels, cv::Mat(), hist, 2, histSize, ranges);
    cv::normalize(hist, hist, 0, 1, cv::NORM_MINMAX);
    return hist;
}

inline int popcount64(uint64_t x) { // Claude FIX
#ifdef _MSC_VER
    return (int)__popcnt64(x);
#else
    return __builtin_popcountll(x);
#endif
}

inline int hamming(uint64_t a, uint64_t b) { return popcount64(a ^ b); }

// Logos with almost no edge bits are blank/white scrape failures which means they match everything and must be excluded from cross-brand comparisons
bool isBlank(const LogoInfo& logo) { return popcount64(logo.edgeHash) < 8; }

// Iterative union-find with path halving
struct UnionFind {
    std::vector<int> parent, rank_;
    UnionFind(int n) : parent(n), rank_(n, 0) {
        std::iota(parent.begin(), parent.end(), 0);
    }
    int find(int x) {
        while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x]; }
        return x;
    }
    void unite(int a, int b) {
        a = find(a); b = find(b);
        if (a == b) return;
        if (rank_[a] < rank_[b]) std::swap(a, b);
        parent[b] = a;
        if (rank_[a] == rank_[b]) rank_[a]++;
    }
};

bool visuallySimilar(const LogoInfo& a, const LogoInfo& b,
                     int ph_t, int eh_t, double hist_t) {
    return hamming(a.pHash, b.pHash) <= ph_t
        && hamming(a.edgeHash, b.edgeHash) <= eh_t
        && cv::compareHist(a.hist, b.hist, cv::HISTCMP_CORREL) >= hist_t;
}

// Two-phase clustering:
//
// Phase 1 : logos that share a brand name are compared pairwise
//           They only merge if visually similar, so wrongly-scraped logos stay separate
//
// Phase 2 : groups are sorted largest-first and each gets a fixed center representative. Smaller groups merge into a center only if they match
//           it directly to prevent monster clusters

std::vector<std::vector<int>> clusterLogos(const std::vector<LogoInfo>& logos) {
    int n = (int)logos.size();
    UnionFind uf(n);

    std::cout << "[INFO] Phase 1: building brand map...\n";
    std::unordered_map<std::string, std::vector<int>> brandMap;
    for (int i = 0; i < n; i++) brandMap[logos[i].brand].push_back(i);

    std::cout << "[INFO] Phase 1: comparing within "
              << brandMap.size() << " brand groups...\n";

    for (auto& [brand, members] : brandMap) {
        int m = (int)members.size();
        for (int ii = 0; ii < m; ii++) {
            for (int jj = ii + 1; jj < m; jj++) {
                int i = members[ii], j = members[jj];
                int ph_t = PH_INTRA, eh_t = EH_INTRA;
                double hi_t = HIST_INTRA;
                // Relax thresholds slightly when comparing a strong logo against a weak one
                if (logos[i].isWeak != logos[j].isWeak) {
                    ph_t = 8; eh_t = 15; hi_t = 0.50;
                }
                if (visuallySimilar(logos[i], logos[j], ph_t, eh_t, hi_t))
                    uf.unite(i, j);
            }
        }
    }

    std::unordered_map<int, std::vector<int>> groupMap;
    for (int i = 0; i < n; i++) groupMap[uf.find(i)].push_back(i);
    std::cout << "[INFO] Visual sub-clusters after Phase 1: "
              << groupMap.size() << "\n";

    std::cout << "[INFO] Phase 2: cross-brand merging...\n";

    std::vector<std::pair<int,int>> sortedGroups;
    sortedGroups.reserve(groupMap.size());
    for (auto& [root, members] : groupMap)
        sortedGroups.push_back({(int)members.size(), root});
    std::sort(sortedGroups.rbegin(), sortedGroups.rend());

    std::vector<int> centerReps;
    std::vector<int> centerWeakReps;
    std::vector<int> centerRoots;
    int merges = 0;

    for (auto& [sz, root] : sortedGroups) {
        const auto& group = groupMap[root];

        int rep     = -1;
        int weakRep = group[0];
        for (int i : group) {
            if (!logos[i].isWeak && !isBlank(logos[i])) { rep = i; break; }
        }

        int  useRep   = (rep != -1) ? rep : weakRep;
        bool isStrong = (rep != -1);

        // Blank-only groups are registered as centers but never compared since a blank image matches everything and would create false merges
        if (isBlank(logos[useRep])) {
            centerReps.push_back(rep);
            centerWeakReps.push_back(weakRep);
            centerRoots.push_back(root);
            continue;
        }

        bool merged = false;
        for (int ci = 0; ci < (int)centerRoots.size(); ci++) {
            int cRep = (centerReps[ci] != -1) ? centerReps[ci] : centerWeakReps[ci];
            if (cRep == -1) continue;
            if (isBlank(logos[cRep])) continue;
            if (logos[useRep].brand == logos[cRep].brand) continue;

            bool cIsStrong = (centerReps[ci] != -1);

            // Use stricter thresholds when either side only has weak logos
            int    ph_t, eh_t;
            double h_t;
            if (isStrong && cIsStrong) {
                ph_t = BRAND_MERGE_PH;
                eh_t = BRAND_MERGE_EH;
                h_t  = BRAND_MERGE_HIST;
            } else {
                ph_t = 3;
                eh_t = 5;
                h_t  = 0.95;
            }

            int ph = hamming(logos[useRep].pHash,    logos[cRep].pHash);
            int eh = hamming(logos[useRep].edgeHash, logos[cRep].edgeHash);
            double h = cv::compareHist(logos[useRep].hist, logos[cRep].hist,
                                       cv::HISTCMP_CORREL);

            if (ph <= ph_t && eh <= eh_t && h >= h_t) {
                std::cout << "[P2] " << logos[useRep].brand
                          << " -> " << logos[cRep].brand
                          << " pH=" << ph << " eH=" << eh
                          << " hist=" << std::fixed << std::setprecision(3) << h
                          << (isStrong ? "" : " [weak]")
                          << " (" << logos[useRep].filename
                          << " <-> " << logos[cRep].filename << ")\n";
                uf.unite(root, centerRoots[ci]);
                merges++;
                merged = true;
                break;
            }
        }

        if (!merged) {
            centerReps.push_back(rep);
            centerWeakReps.push_back(weakRep);
            centerRoots.push_back(root);
        }
    }

    std::cout << "[INFO] Cross-brand merges in Phase 2: " << merges << "\n";

    std::unordered_map<int, std::vector<int>> finalMap;
    for (int i = 0; i < n; i++) finalMap[uf.find(i)].push_back(i);

    std::vector<std::vector<int>> clusters;
    clusters.reserve(finalMap.size());
    for (auto& [r, m] : finalMap) clusters.push_back(std::move(m));
    std::sort(clusters.begin(), clusters.end(),
        [](const auto& a, const auto& b){ return a.size() > b.size(); });
    return clusters;
}

int main(int argc, char** argv) {
    std::string logoFolder = (argc > 1) ? argv[1] : "../../scraper/output/logos";
    std::vector<LogoInfo> logos;
    int loadFailed = 0;

    std::cout << "[INFO] Loading from: " << logoFolder << "\n";

    for (auto& entry : fs::directory_iterator(logoFolder)) {
        if (!entry.is_regular_file()) continue;
        std::string ext = entry.path().extension().string();
        std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);
        if (ext != ".png" && ext != ".jpg" && ext != ".jpeg" && ext != ".webp") continue;

        cv::Mat raw = ImageLoader::loadImage(entry.path().string());
        if (raw.empty()) { loadFailed++; continue; }
        cv::Mat img = normalizeForHashing(raw);
        if (img.empty()) { loadFailed++; continue; }

        LogoInfo logo;
        logo.filename = entry.path().filename().string();
        // Domain is everything before the first "__" in the filename
        logo.domain   = logo.filename.substr(0, logo.filename.find("__"));
        logo.isWeak   = (logo.filename.find("__weak") != std::string::npos);
        logo.brand    = extractBrand(logo.domain);
        logo.pHash    = computePHash(img);
        logo.edgeHash = computeEdgeHash(img);
        logo.hist     = computeHistogram(img);
        logos.push_back(logo);
    }

    int n = (int)logos.size();
    std::cout << "[INFO] Loaded: " << n << " (" << loadFailed << " failed)\n";

    auto clusters = clusterLogos(logos);

    int large = 0;
    for (auto& c : clusters) if ((int)c.size() > MONSTER_THRESHOLD) large++;
    std::cout << "[INFO] Final clusters: " << clusters.size() << "\n";
    if (large)
        std::cout << "[WARN] " << large << " large clusters (>"
                  << MONSTER_THRESHOLD << ")\n";

    std::ofstream csv("clusters_output.csv");
    csv << "cluster_id,domain,brand,filename,is_weak\n";
    for (size_t i = 0; i < clusters.size(); i++)
        for (int idx : clusters[i])
            csv << i << "," << logos[idx].domain << "," << logos[idx].brand
                << "," << logos[idx].filename << ","
                << (logos[idx].isWeak ? "1" : "0") << "\n";
    csv.close();

    std::ofstream html("clusters_report.html");
    html << "<html><head><meta charset='UTF-8'><style>"
         << "body{font-family:Arial,sans-serif;background:#f0f2f5;margin:20px}"
         << "h1{color:#222}"
         << ".stats{background:#fff;padding:12px 16px;border-radius:8px;"
            "margin-bottom:20px;box-shadow:0 1px 3px rgba(0,0,0,.1)}"
         << ".cluster{background:#fff;margin-bottom:14px;border-radius:8px;"
            "overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,.1)}"
         << ".ct{background:#3a6ea5;color:#fff;padding:8px 14px;"
            "font-weight:bold;font-size:13px;display:flex;"
            "justify-content:space-between;align-items:center}"
         << ".ct.large{background:#c0392b}"
         << ".logos{padding:8px 6px}"
         << ".logo{display:inline-block;margin:5px;text-align:center;"
            "width:110px;vertical-align:top}"
         << ".logo img{width:90px;height:66px;object-fit:contain;"
            "border:1px solid #e0e0e0;background:#fafafa;border-radius:3px}"
         << ".name{display:block;font-size:10px;color:#555;"
            "word-break:break-all;margin-top:3px;line-height:1.3}"
         << ".tag{display:inline-block;font-size:9px;border-radius:3px;"
            "padding:1px 5px;margin-top:2px}"
         << ".bt{background:#e8f0fe;color:#1a56db}"
         << ".wt{background:#fde8e8;color:#c0392b}"
         << "</style></head><body>"
         << "<h1>Logo Clusters</h1>"
         << "<div class='stats'>"
         << "<b>Logos:</b> " << n
         << " &nbsp;|&nbsp; <b>Clusters:</b> " << clusters.size()
         << " &nbsp;|&nbsp; <b>Large (&gt;" << MONSTER_THRESHOLD << "):</b> "
         << large << "</div>\n";

    for (size_t i = 0; i < clusters.size(); i++) {
        const auto& c = clusters[i];
        bool isLarge = (int)c.size() > MONSTER_THRESHOLD;

        std::set<std::string> brands;
        for (int idx : c) brands.insert(logos[idx].brand);
        std::string bl; int bc = 0;
        for (auto& b : brands) {
            if (bc++ >= 4) { bl += " +more"; break; }
            if (!bl.empty()) bl += ", ";
            bl += b;
        }

        html << "<div class='cluster'>"
             << "<div class='ct" << (isLarge ? " large" : "") << "'>"
             << "Cluster " << i << " - " << c.size() << " logo(s)"
             << (isLarge ? " WARNING" : "")
             << "<span style='font-weight:normal;font-size:11px;opacity:.85'>"
             << "[" << bl << "]</span></div>"
             << "<div class='logos'>";

        for (int idx : c) {
            html << "<div class='logo'>"
                 << "<img src='" << logoFolder << "/" << logos[idx].filename
                 << "' title='" << logos[idx].filename
                 << "' onerror=\"this.style.border='2px solid red'\">"
                 << "<span class='name'>" << logos[idx].domain << "</span>"
                 << "<span class='tag bt'>" << logos[idx].brand << "</span>";
            if (logos[idx].isWeak)
                html << "<span class='tag wt'>weak</span>";
            html << "</div>";
        }
        html << "</div></div>\n";
    }

    html << "</body></html>\n";
    html.close();

    std::cout << "[INFO] Done - CSV + HTML written.\n";
    return 0;
}