import test from 'node:test';
import assert from 'node:assert/strict';
import { ScreenMultisample } from '../dist/screen-multisample.mjs';

// A stand-in for WebGL that keeps a list of what matters here.
function fakeRenderer({ refuse = () => 0 } = {}) {
  const calls = [], listeners = {}, bound = {};
  let error = 0, lost = false;
  const gl = {
    drawingBufferWidth: 1000, drawingBufferHeight: 500, NO_ERROR: 0, FRAMEBUFFER: 1, READ_FRAMEBUFFER: 2, DRAW_FRAMEBUFFER: 3,
    RENDERBUFFER: 4, FRAMEBUFFER_COMPLETE: 5, COLOR_BUFFER_BIT: 6, NEAREST: 7, RGBA8: 8, RGB8: 9, SAMPLES: 10, COLOR_ATTACHMENT0: 0x8ce0, DEPTH_ATTACHMENT: 0x8d00,
    getContextAttributes: () => ({ alpha: true }), getInternalformatParameter: () => [8, 4], getParameter: () => 4,
    getError() { const now = error; error = 0; return now; }, isContextLost: () => lost,
    bindFramebuffer(target, framebuffer) { bound[target] = framebuffer; }, bindRenderbuffer() {}, framebufferRenderbuffer() {},
    renderbufferStorageMultisample(target, samples, format, width, height) { calls.push(['storage', samples, width, height]); error ||= refuse(width, height); },
    createFramebuffer: () => ({}), createRenderbuffer: () => ({}), checkFramebufferStatus: () => 5,
    deleteFramebuffer() { calls.push(['deleted']); }, deleteRenderbuffer() {},
    invalidateFramebuffer(target, what) { calls.push(['forget', what[0]]); }, blitFramebuffer() { calls.push(['resolve']); },
  };
  return {
    calls, bound, gl, getContext: () => gl, setRenderTarget() { gl.bindFramebuffer(1, null); }, getDrawingBufferSize: size => size.set(gl.drawingBufferWidth, gl.drawingBufferHeight),
    domElement: { addEventListener: (type, call) => { listeners[type] = call; } },
    lose() { lost = true; listeners.webglcontextlost(); },
  };
}

test('the picture goes through four samples, and nothing is kept that is not read again', () => {
  const renderer = fakeRenderer(), smooth = new ScreenMultisample(renderer, 1e6);
  let within = null;
  smooth.draw(() => { renderer.gl.bindFramebuffer(1, null); within = renderer.bound[1]; });
  assert.ok(within, 'drawing to the screen lands in the multisampled buffer');
  assert.equal(renderer.bound[1], null, 'and the screen is bound afterwards');
  const [resolve, depth, color] = [['resolve'], ['forget', 0x8d00], ['forget', 0x8ce0]].map(wanted => renderer.calls.findIndex(call => String(call) === String(wanted)));
  assert.ok(depth >= 0 && depth < resolve && color > resolve);
  // The size it already has is not asked for again, but another is.
  const stored = () => renderer.calls.filter(call => call[0] === 'storage').length, before = stored();
  smooth.draw(() => {});
  assert.equal(stored(), before);
  renderer.gl.drawingBufferWidth = 800;
  smooth.draw(() => {});
  assert.ok(stored() > before);
});

test('a phone short of memory, or one that lost its card, draws straight to the screen from then on', () => {
  const refused = fakeRenderer({ refuse: width => width > 900 ? 0x505 : 0 }), smooth = new ScreenMultisample(refused, 1e6);
  let drawn = 0;
  smooth.draw(() => { drawn++; refused.gl.bindFramebuffer(1, null); assert.equal(refused.bound[1], null); });
  assert.ok(smooth.failed && drawn === 1 && !refused.calls.some(call => call[0] === 'resolve'));

  const renderer = fakeRenderer(), lost = new ScreenMultisample(renderer, 1e6);
  lost.draw(() => {});
  renderer.lose();
  const { length } = renderer.calls;
  assert.equal(lost.framebuffer, null);
  lost.draw(() => { drawn++; });
  assert.equal(drawn, 2);
  assert.equal(renderer.calls.length, length, 'nothing is asked of a card that is gone');
});
