#include "ImageLoader.h"
#include <fstream>
#include <iostream>

cv::Mat ImageLoader::loadImage(const std::string &path) {
    cv::Mat img;
    try {
        img = cv::imread(path, cv::IMREAD_UNCHANGED);

        // imread can fail on some valid files apparently so fall back to reading raw bytes and decoding from memory
        if (img.empty()) {
            std::ifstream file(path, std::ios::binary);
            if (file) {
                std::vector<uchar> buffer(
                    (std::istreambuf_iterator<char>(file)),
                     std::istreambuf_iterator<char>()
                );
                if (!buffer.empty())
                    img = cv::imdecode(buffer, cv::IMREAD_UNCHANGED);
            }
        }

        if (img.empty()) {
            std::cerr << "[WARN] Could not load: " << path << "\n";
            return cv::Mat();
        }

        if (img.channels() == 1) {
            cv::cvtColor(img, img, cv::COLOR_GRAY2BGR);
        }
        else if (img.channels() == 4) {
            // BGRA onto a white background using per-pixel alpha blending
            cv::Mat result(img.size(), CV_8UC3, cv::Scalar(255, 255, 255));
            std::vector<cv::Mat> ch;
            cv::split(img, ch); // ch[0]=B, ch[1]=G, ch[2]=R, ch[3]=A

            cv::Mat alpha;
            ch[3].convertTo(alpha, CV_32F, 1.0f / 255.0f);

            cv::Mat bgr;
            cv::merge(std::vector<cv::Mat>{ch[0], ch[1], ch[2]}, bgr);
            bgr.convertTo(bgr, CV_32FC3);

            cv::Mat bg(img.size(), CV_32FC3, cv::Scalar(255, 255, 255));

            for (int y = 0; y < img.rows; ++y) {
                for (int x = 0; x < img.cols; ++x) {
                    float a = alpha.at<float>(y, x);
                    cv::Vec3f fg_px = bgr.at<cv::Vec3f>(y, x);
                    cv::Vec3f bg_px = bg.at<cv::Vec3f>(y, x);
                    cv::Vec3f out = fg_px * a + bg_px * (1.0f - a);
                    result.at<cv::Vec3b>(y, x) = cv::Vec3b(
                        cv::saturate_cast<uchar>(out[0]),
                        cv::saturate_cast<uchar>(out[1]),
                        cv::saturate_cast<uchar>(out[2])
                    );
                }
            }
            img = result;
        }

        return img;

    } catch (...) {
        std::cerr << "[WARN] Exception loading: " << path << "\n";
        return cv::Mat();
    }
}