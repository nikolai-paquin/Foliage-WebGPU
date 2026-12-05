// Compile cost in a software renderer (T-897). Chromium's SwiftShader compiles each program to machine code and unrolls
// a loop whose bound is a constant; the pointer brush's twelve-step loop, unrolled in every wind vertex shader, cost
// about three seconds a plant's bark program. Its bound is read from a uniform instead, which runs the same steps.
import { describe, expect, it } from 'vitest';
import { windPars } from '../src/glsl/wind';
import { BRUSH_POINTS } from '../src/brush';

describe('wind shader compile cost', () => {
  it('bounds the brush loop by a uniform, not a constant the compiler can unroll', () => {
    expect(windPars).not.toMatch(/for \(int i = 0; i < FW_BRUSH; i\+\+\)/);
    expect(windPars).toContain('for (int i = 0; i < int(uBrushOn) * FW_BRUSH; i++)');
  });

  it('still walks every brush point when the brush is on (uBrushOn is 0 or 1)', () => {
    // (the loop returns before it starts when uBrushOn < 0.5; on, it runs FW_BRUSH steps, as many as the uniform array)
    expect(windPars).toContain('if (uBrushOn < 0.5) return acc;');
    expect(windPars).toContain(`#define FW_BRUSH ${BRUSH_POINTS}`);
  });
});
