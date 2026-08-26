#include "easycolor_frame.h"

#include <cstring>

namespace easycolor {

GradeResult GradeFrame(const FrameView &src,
                       const FrameView &dst,
                       const EcGradeParams &params,
                       std::vector<float> &scratch,
                       EcStatus *core_status) {
    if (core_status != nullptr) {
        *core_status = EC_OK;
    }
    if (!src.valid() || !dst.valid()) {
        return GradeResult::InvalidFrame;
    }
    if (src.width != dst.width || src.height != dst.height) {
        return GradeResult::SizeMismatch;
    }

    /* A bypassed grade is a copy. Checking here means a disabled effect costs
     * a memcpy per row rather than a full pipeline run producing its input. */
    if (params.bypass != 0) {
        return CopyFrame(src, dst);
    }

    int sr, sg, sb, sa;
    int dr, dg, db, da;
    ChannelIndices(src.order, sr, sg, sb, sa);
    ChannelIndices(dst.order, dr, dg, db, da);

    scratch.resize(static_cast<std::size_t>(src.width) * 3);

    for (int y = 0; y < src.height; ++y) {
        const float *src_row = src.data + static_cast<std::size_t>(y) * src.stride_floats;
        float *dst_row = dst.data + static_cast<std::size_t>(y) * dst.stride_floats;

        for (int x = 0; x < src.width; ++x) {
            const float *px = src_row + static_cast<std::size_t>(x) * 4;
            scratch[static_cast<std::size_t>(x) * 3 + 0] = px[sr];
            scratch[static_cast<std::size_t>(x) * 3 + 1] = px[sg];
            scratch[static_cast<std::size_t>(x) * 3 + 2] = px[sb];
        }

        /* One row at a time: the core takes width x height, so a row is
         * width x 1. Position-dependent stages are evaluated per row. */
        const EcStatus status = ec_grade_image_rgb_f32(
            scratch.data(), scratch.size(), static_cast<uint32_t>(src.width), 1, &params);
        if (status != EC_OK) {
            if (core_status != nullptr) {
                *core_status = status;
            }
            /* Never leave the output undefined. Passing the source through is
             * visibly ungraded but safe; a garbage buffer is neither. */
            CopyFrame(src, dst);
            return GradeResult::CoreRejected;
        }

        for (int x = 0; x < src.width; ++x) {
            const float *spx = src_row + static_cast<std::size_t>(x) * 4;
            float *dpx = dst_row + static_cast<std::size_t>(x) * 4;
            dpx[dr] = scratch[static_cast<std::size_t>(x) * 3 + 0];
            dpx[dg] = scratch[static_cast<std::size_t>(x) * 3 + 1];
            dpx[db] = scratch[static_cast<std::size_t>(x) * 3 + 2];
            /* Alpha is the host's, not ours. */
            dpx[da] = spx[sa];
        }
    }

    return GradeResult::Ok;
}

GradeResult CopyFrame(const FrameView &src, const FrameView &dst) {
    if (!src.valid() || !dst.valid()) {
        return GradeResult::InvalidFrame;
    }
    if (src.width != dst.width || src.height != dst.height) {
        return GradeResult::SizeMismatch;
    }

    int sr, sg, sb, sa;
    int dr, dg, db, da;
    ChannelIndices(src.order, sr, sg, sb, sa);
    ChannelIndices(dst.order, dr, dg, db, da);

    for (int y = 0; y < src.height; ++y) {
        const float *src_row = src.data + static_cast<std::size_t>(y) * src.stride_floats;
        float *dst_row = dst.data + static_cast<std::size_t>(y) * dst.stride_floats;

        if (src.order == dst.order) {
            /* Same layout: one memcpy per row, skipping any row padding. */
            std::memcpy(dst_row, src_row,
                        static_cast<std::size_t>(src.width) * 4 * sizeof(float));
            continue;
        }
        for (int x = 0; x < src.width; ++x) {
            const float *spx = src_row + static_cast<std::size_t>(x) * 4;
            float *dpx = dst_row + static_cast<std::size_t>(x) * 4;
            dpx[dr] = spx[sr];
            dpx[dg] = spx[sg];
            dpx[db] = spx[sb];
            dpx[da] = spx[sa];
        }
    }
    return GradeResult::Ok;
}

} /* namespace easycolor */
