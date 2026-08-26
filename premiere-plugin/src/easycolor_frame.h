/*
 * Pixel marshalling between Premiere's frame buffers and easycolor-core.
 *
 * Deliberately free of every Adobe SDK type. Premiere hands out BGRA or VUYA
 * float rows with a stride that may exceed the visible width; this header does
 * the conversion to and from the interleaved RGB the core grades, and nothing
 * else.
 *
 * Keeping it SDK-free is the point: this is the part that actually touches
 * pixels, and it can therefore be compiled and unit tested by anyone, on any
 * machine, without the Adobe SDK. tests/test_frame.cpp does exactly that. The
 * SDK glue in easycolor_premiere.cpp is a thin shell around it.
 */

#ifndef EASYCOLOR_FRAME_H
#define EASYCOLOR_FRAME_H

#include <cstddef>
#include <cstdint>
#include <vector>

#include "easycolor.h"

namespace easycolor {

/* Channel order of a host frame buffer. */
enum class ChannelOrder {
    /* Premiere's PrPixelFormat_BGRA_4444_32f and friends. */
    Bgra,
    /* Straight RGBA, which is what most other hosts hand over. */
    Rgba
};

/*
 * A borrowed view of one float frame buffer.
 *
 * `stride_floats` is the distance between the start of consecutive rows
 * measured in floats, not bytes and not pixels. Premiere pads rows for
 * alignment, so it is usually larger than width * 4.
 */
struct FrameView {
    float *data = nullptr;
    int width = 0;
    int height = 0;
    std::size_t stride_floats = 0;
    ChannelOrder order = ChannelOrder::Bgra;

    /* True when the view describes a buffer we can safely walk. */
    bool valid() const {
        return data != nullptr && width > 0 && height > 0 &&
               stride_floats >= static_cast<std::size_t>(width) * 4;
    }
};

/* Why a grade did not run. */
enum class GradeResult {
    Ok,
    /* One of the frame views did not describe a usable buffer. */
    InvalidFrame,
    /* The source and destination disagreed on size. */
    SizeMismatch,
    /* The core rejected the call; the status code is reported alongside. */
    CoreRejected
};

/*
 * Grades `src` into `dst`, one row at a time.
 *
 * Alpha is copied from the source untouched: a colour grade must not alter
 * transparency, and Premiere composites against it.
 *
 * `scratch` is the caller's row buffer, reused across frames so a 4K render
 * does not allocate per row. It is resized as needed.
 */
GradeResult GradeFrame(const FrameView &src,
                       const FrameView &dst,
                       const EcGradeParams &params,
                       std::vector<float> &scratch,
                       EcStatus *core_status = nullptr);

/* Copies `src` into `dst` unchanged, for a bypassed effect. */
GradeResult CopyFrame(const FrameView &src, const FrameView &dst);

/*
 * Index of each colour channel within a pixel, for the given order.
 * Alpha is always the fourth component in both layouts Premiere uses.
 */
inline void ChannelIndices(ChannelOrder order, int &r, int &g, int &b, int &a) {
    if (order == ChannelOrder::Bgra) {
        b = 0;
        g = 1;
        r = 2;
    } else {
        r = 0;
        g = 1;
        b = 2;
    }
    a = 3;
}

} /* namespace easycolor */

#endif /* EASYCOLOR_FRAME_H */
