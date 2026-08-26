/*
 * Compiles against easycolor.h, links the real staticlib, and checks that the
 * header and the Rust ABI actually agree — layouts at compile time, behaviour
 * at run time.
 *
 * This is what stops the header drifting away from src/lib.rs. A mismatch here
 * would otherwise show up as silent memory corruption inside Premiere.
 *
 * Built and run by tests/run_abi_smoke.sh.
 */

#include <stdio.h>
#include <string.h>
#include <math.h>
#include <stddef.h>

#include "easycolor.h"

/* C11 static assertions; the build script asks for -std=c11. */
#define CHECK_OFFSET(type, field, expected) \
    _Static_assert(offsetof(type, field) == (expected), \
                   #type "." #field " moved; header and Rust disagree")

/*
 * EcGradeParams: one int, seven floats, nine float[3]s, four floats, one int.
 * 4 + 28 = 32, then 9*12 = 108 -> 140, then 16 -> 156, then 4 -> 160.
 */
_Static_assert(sizeof(EcGradeParams) == 160, "EcGradeParams size changed");
CHECK_OFFSET(EcGradeParams, input_space, 0);
CHECK_OFFSET(EcGradeParams, exposure, 4);
CHECK_OFFSET(EcGradeParams, lift, 32);
CHECK_OFFSET(EcGradeParams, gamma, 44);
CHECK_OFFSET(EcGradeParams, highlights_color, 128);
CHECK_OFFSET(EcGradeParams, hue_rotate, 140);
CHECK_OFFSET(EcGradeParams, bypass, 156);

_Static_assert(sizeof(EcFrameFormat) == 24, "EcFrameFormat size changed");
CHECK_OFFSET(EcFrameFormat, width, 0);
CHECK_OFFSET(EcFrameFormat, chroma, 8);
CHECK_OFFSET(EcFrameFormat, matrix, 20);

/*
 * mean[3] + std_dev[3] = 24, then five scalar floats -> 44. sample_count is a
 * uint64_t and needs 8-byte alignment, so four bytes of padding land at 44 and
 * it starts at 48, giving a total of 56.
 */
_Static_assert(sizeof(EcImageStats) == 56, "EcImageStats size changed");
CHECK_OFFSET(EcImageStats, mean, 0);
CHECK_OFFSET(EcImageStats, std_dev, 12);
CHECK_OFFSET(EcImageStats, luma_mean, 24);
CHECK_OFFSET(EcImageStats, chroma_mean, 40);
CHECK_OFFSET(EcImageStats, sample_count, 48);

static int failures = 0;

static void check(int condition, const char *what) {
    if (!condition) {
        printf("  FAIL: %s\n", what);
        failures++;
    } else {
        printf("  ok:   %s\n", what);
    }
}

int main(void) {
    printf("EasyColor C ABI smoke test\n");

    const char *version = ec_version();
    check(version != NULL && strlen(version) > 0, "ec_version returns a string");
    printf("  core version: %s\n", version ? version : "(null)");

    /* Null handling must not crash. */
    check(ec_grade_params_default(NULL) == EC_NULL_POINTER,
          "NULL is refused, not dereferenced");
    ec_lut_free(NULL); /* must be a no-op */
    check(ec_lut_size(NULL) == 0, "ec_lut_size(NULL) is 0");

    EcGradeParams params;
    check(ec_grade_params_default(&params) == EC_OK, "default params fill");
    check(params.contrast == 1.0f && params.saturation == 1.0f,
          "defaults are neutral");
    check(params.gamma[0] == 1.0f && params.gain[0] == 1.0f,
          "default gamma and gain are 1.0 (struct layout agrees)");

    /* A neutral grade must leave pixels alone: proves field alignment. */
    float pixels[12];
    for (int i = 0; i < 12; i++) {
        pixels[i] = 0.4f;
    }
    check(ec_grade_image_rgb_f32(pixels, 12, 2, 2, &params) == EC_OK,
          "neutral grade runs");
    int unchanged = 1;
    for (int i = 0; i < 12; i++) {
        if (fabsf(pixels[i] - 0.4f) > 1e-4f) {
            unchanged = 0;
        }
    }
    check(unchanged, "neutral grade is the identity");

    /* One stop of exposure doubles the signal. */
    params.exposure = 1.0f;
    check(ec_grade_image_rgb_f32(pixels, 12, 2, 2, &params) == EC_OK,
          "exposure grade runs");
    check(fabsf(pixels[0] - 0.8f) < 1e-3f, "+1 stop doubles 0.4 to 0.8");

    /* Buffer guards. */
    check(ec_grade_image_rgb_f32(pixels, 12, 64, 64, &params) == EC_BUFFER_TOO_SMALL,
          "an undersized buffer is refused");
    check(ec_grade_image_rgb_f32(pixels, 12, 0, 4, &params) == EC_INVALID_ARGUMENT,
          "a zero dimension is refused");

    /* 10-bit 4:2:2 decode: limited-range white must land on 1.0. */
    EcFrameFormat fmt;
    fmt.width = 4;
    fmt.height = 2;
    fmt.chroma = EC_CHROMA_422;
    fmt.bit_depth = 10;
    fmt.full_range = 0;
    fmt.matrix = EC_MATRIX_BT709;

    uint16_t y[8], cb[4], cr[4];
    for (int i = 0; i < 8; i++) {
        y[i] = 940;
    }
    for (int i = 0; i < 4; i++) {
        cb[i] = 512;
        cr[i] = 512;
    }
    float rgb[24];
    EcStatus st = ec_planar_to_rgb_f32(&fmt, y, 8, cb, 4, cr, 4, rgb, 24);
    check(st == EC_OK, "4:2:2 10-bit frame decodes");
    check(fabsf(rgb[0] - 1.0f) < 1e-3f, "limited-range white decodes to 1.0");

    /* 10-bit precision must survive: two codes one apart stay distinct. */
    for (int i = 0; i < 8; i++) {
        y[i] = 600;
    }
    float a[24];
    ec_planar_to_rgb_f32(&fmt, y, 8, cb, 4, cr, 4, a, 24);
    for (int i = 0; i < 8; i++) {
        y[i] = 601;
    }
    float b[24];
    ec_planar_to_rgb_f32(&fmt, y, 8, cb, 4, cr, 4, b, 24);
    check(fabsf(a[0] - b[0]) > 1e-5f,
          "adjacent 10-bit codes stay distinguishable");

    /* Undersized plane must be refused rather than read past the end. */
    st = ec_planar_to_rgb_f32(&fmt, y, 8, cb, 1, cr, 1, rgb, 24);
    check(st == EC_BUFFER_TOO_SMALL, "a short chroma plane is refused");

    /* LUT round trip. */
    const char *cube =
        "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n"
        "0 0 1\n1 0 1\n0 1 1\n1 1 1\n";
    EcLut *lut = NULL;
    check(ec_lut_parse_cube(cube, strlen(cube), &lut) == EC_OK, "cube parses");
    check(lut != NULL && ec_lut_size(lut) == 2, "LUT size is 2");

    float probe[3] = {0.25f, 0.5f, 0.75f};
    check(ec_lut_sample_mixed(lut, probe, 0.0f) == EC_OK, "LUT mix at 0 runs");
    check(fabsf(probe[0] - 0.25f) < 1e-5f, "0% mix returns the source");
    ec_lut_free(lut);

    EcLut *bad = NULL;
    check(ec_lut_parse_cube("garbage", 7, &bad) == EC_PARSE_FAILED,
          "malformed cube reports EC_PARSE_FAILED");
    check(bad == NULL, "a failed parse leaves the handle NULL");

    /* Shot matching. */
    float dark[300], bright[300];
    for (int i = 0; i < 300; i++) {
        dark[i] = 0.2f;
        bright[i] = 0.6f;
    }
    EcImageStats ds, bs;
    check(ec_image_stats_measure(dark, 300, 1, &ds) == EC_OK, "stats measure");
    check(ec_image_stats_measure(bright, 300, 1, &bs) == EC_OK, "stats measure");
    check(ds.sample_count == 100, "sample_count reads back correctly");

    EcGradeParams matched;
    check(ec_match_grade(&ds, &bs, 1.0f, &matched) == EC_OK, "match runs");
    check(matched.exposure > 0.0f, "matching dark to bright raises exposure");

    printf("\n%s (%d failure%s)\n", failures == 0 ? "PASS" : "FAIL", failures,
           failures == 1 ? "" : "s");
    return failures == 0 ? 0 : 1;
}
