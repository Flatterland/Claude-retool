/**
 * EasyColor - Adobe Premiere Pro Native C++ / CUDA GPU Filter Bridge
 * Implements the Adobe Premiere Pro SDK PrGPUFilter interface for real-time CUDA acceleration.
 */

#include "PrGPUFilter.h"
#include <cuda_runtime.h>

// CUDA Kernel for 32-bit Floating Point Color Grading
__global__ void EasyColor_GradeKernel_32f(
    const float4* __restrict__ src,
    float4* __restrict__ dst,
    int width,
    int height,
    int pitchElements,
    float exposure,
    float temp,
    float tint,
    float contrast,
    float pivot,
    float4 lift,
    float4 gamma,
    float4 gain,
    float saturation
) {
    int x = blockIdx.x * blockDim.x + threadIdx.x;
    int y = blockIdx.y * blockDim.y + threadIdx.y;

    if (x >= width || y >= height) return;

    int idx = y * pitchElements + x;
    float4 inPixel = src[idx];

    // 1. Exposure (stops in linear space)
    float expMult = __powf(2.0f, exposure);
    float3 c = make_float3(inPixel.x * expMult, inPixel.y * expMult, inPixel.z * expMult);

    // 2. White Balance (Temperature / Tint)
    c.x *= (1.0f + temp * 0.25f + tint * 0.1f);
    c.y *= (1.0f - tint * 0.2f);
    c.z *= (1.0f - temp * 0.25f + tint * 0.1f);

    // 3. Contrast & Pivot
    c.x = (c.x - pivot) * contrast + pivot;
    c.y = (c.y - pivot) * contrast + pivot;
    c.z = (c.z - pivot) * contrast + pivot;

    // 4. Lift, Gamma, Gain (Resolve Formula)
    c.x = gain.x * (c.x * (1.0f - lift.x) + lift.x);
    c.y = gain.y * (c.y * (1.0f - lift.y) + lift.y);
    c.z = gain.z * (c.z * (1.0f - lift.z) + lift.z);

    c.x = __powf(fmaxf(c.x, 0.0f), 1.0f / fmaxf(gamma.x, 0.01f));
    c.y = __powf(fmaxf(c.y, 0.0f), 1.0f / fmaxf(gamma.y, 0.01f));
    c.z = __powf(fmaxf(c.z, 0.0f), 1.0f / fmaxf(gamma.z, 0.01f));

    // 5. Saturation
    float luma = 0.2126f * c.x + 0.7152f * c.y + 0.0722f * c.z;
    c.x = luma + (c.x - luma) * saturation;
    c.y = luma + (c.y - luma) * saturation;
    c.z = luma + (c.z - luma) * saturation;

    dst[idx] = make_float4(c.x, c.y, c.z, inPixel.w);
}

class EasyColorGPUFilter : public PrGPUFilter {
public:
    EasyColorGPUFilter() {}
    virtual ~EasyColorGPUFilter() {}

    virtual prMALError Initialize(PrGPUFilterInstance* inInstance) override {
        return malNoError;
    }

    virtual prMALError Render(
        PrGPUFilterRenderParams* inRenderParams,
        const PPixHand* inSourceFrames,
        csSDK_size_t inSourceFrameCount,
        PPixHand* outRenderedFrame
    ) override {
        // Direct pointer access in CUDA Device Memory
        void* srcDeviceData = nullptr;
        void* dstDeviceData = nullptr;
        inRenderParams->GetDeviceBuffer(inSourceFrames[0], &srcDeviceData);
        inRenderParams->GetDeviceBuffer(*outRenderedFrame, &dstDeviceData);

        int width = inRenderParams->inFrameWidth;
        int height = inRenderParams->inFrameHeight;
        int pitch = inRenderParams->inPitch / sizeof(float4);

        dim3 block(16, 16);
        dim3 grid((width + block.x - 1) / block.x, (height + block.y - 1) / block.y);

        // Launch real-time CUDA Kernel
        EasyColor_GradeKernel_32f<<<grid, block>>>(
            (const float4*)srcDeviceData,
            (float4*)dstDeviceData,
            width,
            height,
            pitch,
            0.0f, // Exposure
            0.0f, // Temp
            0.0f, // Tint
            1.0f, // Contrast
            0.435f, // Pivot
            make_float4(0,0,0,0), // Lift
            make_float4(1,1,1,0), // Gamma
            make_float4(1,1,1,0), // Gain
            1.0f  // Saturation
        );

        cudaDeviceSynchronize();
        return malNoError;
    }
};
