cmake_minimum_required(VERSION 3.20)
project(LogoCluster)
set(CMAKE_CXX_STANDARD 17)

find_package(OpenCV REQUIRED)
include_directories(${OpenCV_INCLUDE_DIRS})
include_directories(${CMAKE_CURRENT_SOURCE_DIR})

add_executable(app main.cpp ImageLoader.cpp)
target_link_libraries(app ${OpenCV_LIBS})

add_executable(debug_monster debug_monster.cpp ImageLoader.cpp)
target_link_libraries(debug_monster ${OpenCV_LIBS})

add_executable(debug_brand debug_brand.cpp ImageLoader.cpp)
target_link_libraries(debug_brand ${OpenCV_LIBS})