/*
 * Unit tests for the pixel marshalling, run against the real easycolor-ffi
 * staticlib. No Adobe SDK needed — that is the whole reason this logic lives
 * apart from the SDK glue.
 *
 * Built and run by tests/run_tests.sh.
 */

#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

#include "easycolor_frame.h"

using easycolor::ChannelOrder;
using easycolor::CopyFrame;
using easycolor::FrameView;
using easycolor::GradeFrame;
using easycolor::GradeResult;

static int failures = 0;

static void check(bool condition, const char *what) {
    if (!condition) {
        std::printf("  FAIL: %s\n", what);
        failures++;
    } else {
        std::printf("  ok:   %s\n", what);
    }
}

/* A buffer with deliberate row padding, as Premiere hands over. */
struct TestBuffer {
    std::vector<float> data;
    int width;
    int height;
    std::size_t stride;

    TestBuffer(int w, int h, std::size_t pad_floats, ChannelOrder order_in)
        : width(w), height(h), stride(static_cast<std::size_t>(w) * 4 + pad_floats),
          order(order_in) {
        /* Fill padding with a sentinel so a stride bug is visible. */
        data.assign(stride * static_cast<std::size_t>(h), -999.0f);
    }

    ChannelOrder order;

    FrameView view() {
        FrameView v;
        v.data = data.data();
        v.width = width;
        v.height = height;
        v.stride_floats = stride;
        v.order = order;
        return v;
    }

    float *pixel(int x, int y) {
        return data.data() + static_cast<std::size_t>(y) * stride +
               static_cast<std::size_t>(x) * 4;
    }
};

static EcGradeParams neutral() {
    EcGradeParams p;
    ec_grade_params_default(&p);
    return p;
}

int main() {
    std::printf("EasyColor Premiere frame marshalling tests\n");
    std::vector<float> scratch;

    /* --- A neutral grade is the identity, and respects BGRA order. --- */
    {
        TestBuffer src(4, 3, 7, ChannelOrder::Bgra);
        TestBuffer dst(4, 3, 3, ChannelOrder::Bgra);
        for (int y = 0; y < 3; ++y) {
            for (int x = 0; x < 4; ++x) {
                float *px = src.pixel(x, y);
                px[0] = 0.10f; /* B */
                px[1] = 0.20f; /* G */
                px[2] = 0.30f; /* R */
                px[3] = 0.55f; /* A */
            }
        }
        EcGradeParams p = neutral();
        check(GradeFrame(src.view(), dst.view(), p, scratch) == GradeResult::Ok,
              "neutral grade runs");

        const float *out = dst.pixel(2, 1);
        check(std::fabs(out[0] - 0.10f) < 1e-4f, "blue survives in slot 0");
        check(std::fabs(out[1] - 0.20f) < 1e-4f, "green survives in slot 1");
        check(std::fabs(out[2] - 0.30f) < 1e-4f, "red survives in slot 2");
        check(std::fabs(out[3] - 0.55f) < 1e-4f, "alpha is passed through untouched");
    }

    /* --- Exposure applies to colour but must not touch alpha. --- */
    {
        TestBuffer src(2, 2, 0, ChannelOrder::Bgra);
        TestBuffer dst(2, 2, 0, ChannelOrder::Bgra);
        for (int y = 0; y < 2; ++y) {
            for (int x = 0; x < 2; ++x) {
                float *px = src.pixel(x, y);
                px[0] = px[1] = px[2] = 0.25f;
                px[3] = 0.5f;
            }
        }
        EcGradeParams p = neutral();
        p.exposure = 1.0f;
        check(GradeFrame(src.view(), dst.view(), p, scratch) == GradeResult::Ok,
              "exposure grade runs");
        const float *out = dst.pixel(1, 1);
        check(std::fabs(out[0] - 0.5f) < 1e-3f, "+1 stop doubles 0.25 to 0.5");
        check(std::fabs(out[3] - 0.5f) < 1e-4f,
              "alpha is NOT doubled by an exposure change");
    }

    /* --- Channel order really is respected, not assumed. --- */
    {
        TestBuffer src(1, 1, 0, ChannelOrder::Bgra);
        TestBuffer dst(1, 1, 0, ChannelOrder::Rgba);
        float *in = src.pixel(0, 0);
        in[0] = 0.1f; /* B */
        in[1] = 0.2f; /* G */
        in[2] = 0.9f; /* R */
        in[3] = 1.0f;

        EcGradeParams p = neutral();
        check(GradeFrame(src.view(), dst.view(), p, scratch) == GradeResult::Ok,
              "BGRA to RGBA grade runs");
        const float *out = dst.pixel(0, 0);
        check(std::fabs(out[0] - 0.9f) < 1e-4f, "red lands in RGBA slot 0");
        check(std::fabs(out[2] - 0.1f) < 1e-4f, "blue lands in RGBA slot 2");
    }

    /* --- Row padding is not written through. --- */
    {
        TestBuffer src(3, 2, 5, ChannelOrder::Bgra);
        TestBuffer dst(3, 2, 5, ChannelOrder::Bgra);
        for (int y = 0; y < 2; ++y) {
            for (int x = 0; x < 3; ++x) {
                float *px = src.pixel(x, y);
                px[0] = px[1] = px[2] = 0.4f;
                px[3] = 1.0f;
            }
        }
        EcGradeParams p = neutral();
        p.exposure = 0.5f;
        GradeFrame(src.view(), dst.view(), p, scratch);

        /* The five padding floats after row 0's three pixels must be untouched. */
        bool padding_intact = true;
        for (std::size_t i = 0; i < 5; ++i) {
            if (dst.data[3 * 4 + i] != -999.0f) {
                padding_intact = false;
            }
        }
        check(padding_intact, "row padding is left alone");
    }

    /* --- Bypass copies rather than grading. --- */
    {
        TestBuffer src(2, 2, 2, ChannelOrder::Bgra);
        TestBuffer dst(2, 2, 2, ChannelOrder::Bgra);
        for (int y = 0; y < 2; ++y) {
            for (int x = 0; x < 2; ++x) {
                float *px = src.pixel(x, y);
                px[0] = 0.11f;
                px[1] = 0.22f;
                px[2] = 0.33f;
                px[3] = 0.44f;
            }
        }
        EcGradeParams p = neutral();
        p.exposure = 3.0f; /* would be very visible if it ran */
        p.bypass = 1;
        check(GradeFrame(src.view(), dst.view(), p, scratch) == GradeResult::Ok,
              "bypassed grade runs");
        const float *out = dst.pixel(0, 0);
        check(std::fabs(out[2] - 0.33f) < 1e-5f,
              "bypass passes the source through unchanged");
    }

    /* --- Malformed views are refused, not walked. --- */
    {
        EcGradeParams p = neutral();
        FrameView bad;
        TestBuffer good(2, 2, 0, ChannelOrder::Bgra);
        check(GradeFrame(bad, good.view(), p, scratch) == GradeResult::InvalidFrame,
              "a null source is refused");
        check(GradeFrame(good.view(), bad, p, scratch) == GradeResult::InvalidFrame,
              "a null destination is refused");

        /* A stride narrower than the row is a lie about the buffer. */
        FrameView narrow = good.view();
        narrow.stride_floats = 4; /* claims 2 pixels fit in 4 floats */
        check(GradeFrame(narrow, good.view(), p, scratch) == GradeResult::InvalidFrame,
              "a stride narrower than the row is refused");

        TestBuffer other(4, 4, 0, ChannelOrder::Bgra);
        check(GradeFrame(good.view(), other.view(), p, scratch) == GradeResult::SizeMismatch,
              "mismatched sizes are refused");
    }

    /* --- A wild grade cannot produce NaN in the output. --- */
    {
        TestBuffer src(4, 4, 0, ChannelOrder::Bgra);
        TestBuffer dst(4, 4, 0, ChannelOrder::Bgra);
        for (int y = 0; y < 4; ++y) {
            for (int x = 0; x < 4; ++x) {
                float *px = src.pixel(x, y);
                px[0] = px[1] = px[2] = 0.5f;
                px[3] = 1.0f;
            }
        }
        EcGradeParams p = neutral();
        p.exposure = 1e9f;
        p.gamma[0] = 0.0f;
        p.gamma[1] = -1.0f;
        p.contrast = -50.0f;
        ec_grade_params_clamp(&p);
        GradeFrame(src.view(), dst.view(), p, scratch);

        bool all_finite = true;
        for (int y = 0; y < 4; ++y) {
            for (int x = 0; x < 4; ++x) {
                const float *px = dst.pixel(x, y);
                for (int c = 0; c < 4; ++c) {
                    if (!std::isfinite(px[c])) {
                        all_finite = false;
                    }
                }
            }
        }
        check(all_finite, "a clamped wild grade produces no NaN or infinity");
    }

    std::printf("\n%s (%d failure%s)\n", failures == 0 ? "PASS" : "FAIL", failures,
                failures == 1 ? "" : "s");
    return failures == 0 ? 0 : 1;
}
