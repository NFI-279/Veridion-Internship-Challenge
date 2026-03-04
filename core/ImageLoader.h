#pragma once
#include <opencv2/opencv.hpp>
#include <string>

class ImageLoader {
public:
    // Loads an image from disk and transforms any transparency onto a white background and returns a BGR Mat or an empty Mat if it failed
    static cv::Mat loadImage(const std::string &path);
};