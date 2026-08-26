/*
 * EasyColor native core - C ABI.
 *
 * Implemented by the `easycolor-ffi` Rust crate; link against
 * `easycolor_ffi.lib` (MSVC) or `libeasycolor_ffi.a` (everything else).
 *
 * This header and `src/lib.rs` must agree on every struct layout. They are
 * checked against each other by `tests/abi_smoke.c`, which asserts the sizes
 * and field offsets at compile time and is run by `tests/run_abi_smoke.sh`.
 *
 * Threading: every function is reentrant and holds no global state. A LUT
 * handle may be shared across threads for reading, but must not be freed while
 * another thread is sampling it.
 */

#ifndef EASYCOLOR_H
#define EASYCOLOR_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Return code of every call. Zero is success. */
typedef enum EcStatus {
    EC_OK = 0,
    EC_NULL_POINTER = -1,
    EC_INVALID_ARGUMENT = -2,
    EC_BUFFER_TOO_SMALL = -3,
    EC_PARSE_FAILED = -4,
    EC_PANIC = -5
} EcStatus;

/* Input transfer function. */
enum {
    EC_SPACE_REC709 = 0,
    EC_SPACE_SLOG3 = 1,
    EC_SPACE_LOGC3 = 2
};

/* Chroma subsampling. */
enum {
    EC_CHROMA_444 = 0,
    EC_CHROMA_422 = 1,
    EC_CHROMA_420 = 2
};

/* YCbCr matrix. */
enum {
    EC_MATRIX_BT709 = 0,
    EC_MATRIX_BT601 = 1,
    EC_MATRIX_BT2020_NCL = 2
};

/* A full grade. Arrays are R, G, B. */
typedef struct EcGradeParams {
    int32_t input_space;
    float exposure;
    float temperature;
    float tint;
    float contrast;
    float pivot;
    float saturation;
    float vibrance;
    float lift[3];
    float gamma[3];
    float gain[3];
    float offset[3];
    float shadows[3];
    float midtones[3];
    float highlights[3];
    float shadows_color[3];
    float highlights_color[3];
    float hue_rotate;
    float film_density;
    float vignette_amount;
    float vignette_feather;
    int32_t bypass;
} EcGradeParams;

/* Layout of a planar YCbCr frame. */
typedef struct EcFrameFormat {
    uint32_t width;
    uint32_t height;
    int32_t chroma;    /* EC_CHROMA_* */
    int32_t bit_depth; /* 8, 10 or 12 */
    int32_t full_range;
    int32_t matrix; /* EC_MATRIX_* */
} EcFrameFormat;

/* Frame statistics, for shot matching. */
typedef struct EcImageStats {
    float mean[3];
    float std_dev[3];
    float luma_mean;
    float luma_std;
    float black_point;
    float white_point;
    float chroma_mean;
    uint64_t sample_count;
} EcImageStats;

/* Opaque 3D LUT handle. Release with ec_lut_free. */
typedef struct EcLut EcLut;

/* Version of the linked core. Never NULL; do not free. */
const char *ec_version(void);

/* Fill `out` with the neutral grade. */
EcStatus ec_grade_params_default(EcGradeParams *out);

/* Clamp every field into the range the pipeline accepts, in place. */
EcStatus ec_grade_params_clamp(EcGradeParams *params);

/*
 * Grade an interleaved RGB float image in place.
 * `pixel_count` is the number of floats, which must be at least width*height*3.
 */
EcStatus ec_grade_image_rgb_f32(float *pixels,
                                size_t pixel_count,
                                uint32_t width,
                                uint32_t height,
                                const EcGradeParams *params);

/*
 * Expand a planar YCbCr frame to interleaved RGB float, keeping full chroma
 * resolution and bit depth. This is the 4:2:2 entry point: hand it
 * yuv422p10le planes straight from the decoder.
 *
 * Plane lengths are counts of uint16_t samples. `dst_len` is a count of floats
 * and must be at least width*height*3.
 */
EcStatus ec_planar_to_rgb_f32(const EcFrameFormat *format,
                              const uint16_t *y,
                              size_t y_len,
                              const uint16_t *cb,
                              size_t cb_len,
                              const uint16_t *cr,
                              size_t cr_len,
                              float *dst,
                              size_t dst_len);

/* Measure a frame. `stride` of 1 samples every pixel. */
EcStatus ec_image_stats_measure(const float *pixels,
                                size_t pixel_count,
                                uint32_t stride,
                                EcImageStats *out);

/* Derive a grade moving `source` toward `reference`. `strength` is 0..1. */
EcStatus ec_match_grade(const EcImageStats *source,
                        const EcImageStats *reference,
                        float strength,
                        EcGradeParams *out);

/* Parse .cube text. On EC_OK, *out must later be passed to ec_lut_free. */
EcStatus ec_lut_parse_cube(const char *text, size_t text_len, EcLut **out);

/* Bake a grade into a LUT of `size` points per axis (2..256). */
EcStatus ec_lut_from_grade(const EcGradeParams *params, uint32_t size, EcLut **out);

/* Points per axis, or 0 if `lut` is NULL. */
uint32_t ec_lut_size(const EcLut *lut);

/* Look up one colour in place, blended with the source by `intensity` (0..1). */
EcStatus ec_lut_sample_mixed(const EcLut *lut, float *rgb, float intensity);

/* Apply a LUT across an interleaved RGB float image in place. */
EcStatus ec_lut_apply_image(const EcLut *lut,
                            float *pixels,
                            size_t pixel_count,
                            float intensity);

/* Release a LUT handle. Passing NULL is a no-op. */
void ec_lut_free(EcLut *lut);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* EASYCOLOR_H */
