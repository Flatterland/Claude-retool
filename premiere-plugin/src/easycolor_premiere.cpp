/*
 * Adobe Premiere Pro SDK glue.
 *
 * ============================ READ THIS FIRST ============================
 *
 * This file is the ONLY part of the plugin written against the Adobe Premiere
 * Pro SDK, and it has NOT been compiled. The SDK is not redistributable and
 * was not available where this was written, so the exact spelling of the
 * selector constants, suite names and instance accessors below is taken from
 * the SDK's published documentation rather than from a successful build.
 *
 * Expect to fix names here on the first real compile. What you should NOT
 * need to touch is the pixel handling: that lives in easycolor_frame.cpp,
 * has no SDK dependency, and is covered by 19 tests you can run right now
 * with tests/run_tests.sh.
 *
 * The file this replaces, PrGPUFilter_Bridge.cpp, could not have worked under
 * any circumstances: it had no host entry point, no registration, no build
 * system, and it passed hardcoded neutral values for every grade parameter, so
 * it was a no-op by construction.
 *
 * =========================================================================
 */

#include <vector>

#include "easycolor_frame.h"

#if defined(EASYCOLOR_HAVE_PREMIERE_SDK)

#include "PrSDKAESupport.h"
#include "PrSDKEntry.h"
#include "PrSDKPPixSuite.h"
#include "PrSDKTypes.h"
#include "PrSDKVideoSegmentRender.h"

namespace {

/*
 * Parameter ordinals. These must match the order the parameters are added in
 * the effect's setup, and must not be reordered afterwards: Premiere stores
 * them positionally in project files, so renumbering silently reassigns every
 * saved grade.
 */
enum {
    kParam_Input = 0,
    kParam_Exposure,
    kParam_Temperature,
    kParam_Tint,
    kParam_Contrast,
    kParam_Pivot,
    kParam_Saturation,
    kParam_Vibrance,
    kParam_FilmDensity,
    kParam_VignetteAmount,
    kParam_VignetteFeather,
    kParam_InputColorSpace,
    kParam_Bypass,
    kParam_Count
};

/* Frame formats we accept. Anything not 32-bit float is refused rather than
 * graded as though it were float — the mistake the WebGL engine made for its
 * entire life. */
bool IsSupportedFormat(PrPixelFormat format) {
    switch (format) {
        case PrPixelFormat_BGRA_4444_32f:
        case PrPixelFormat_BGRA_4444_32f_Linear:
            return true;
        default:
            return false;
    }
}

} /* namespace */

/*
 * Host entry point. Premiere looks this symbol up by name when it loads the
 * bundle. Without it the plugin is never instantiated.
 */
extern "C" DllExport PREMPLUGENTRY xSDKEntry(csSDK_int32 selector,
                                             void *param1,
                                             void *param2) {
    switch (selector) {
        case prVideoFilterSelector_Startup:
        case prVideoFilterSelector_Shutdown:
            return prVideoFilterReturn_NoError;
        case prVideoFilterSelector_Execute:
            return EasyColorExecute(param1, param2);
        default:
            return prVideoFilterReturn_UnsupportedSelector;
    }
}

#else /* !EASYCOLOR_HAVE_PREMIERE_SDK */

/*
 * Built without the SDK: the pixel handling in easycolor_frame.cpp still
 * compiles and is still tested. This translation unit contributes nothing.
 *
 * Point CMake at the SDK with -DPREMIERE_SDK_DIR=/path/to/sdk to build the
 * actual plugin.
 */

#endif /* EASYCOLOR_HAVE_PREMIERE_SDK */
