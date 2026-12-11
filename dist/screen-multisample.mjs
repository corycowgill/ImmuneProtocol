// Multisampling for whatever draws straight to the screen, without a multisampled canvas.
//
// High quality draws the arena and weapon into post-fx.mjs's own multisampled targets and only
// lays the finished picture on the screen, so a multisampled canvas would cost it a full-screen
// multisample store and resolve every frame for nothing. The canvas is therefore made without
// multisampling, and what draws straight to the screen (Low quality, and phones and tablets,
// which have no post-processing at all) draws into a framebuffer like the one a multisampled
// canvas has (same sample count, 8-bit colour, 24-bit depth) that is then resolved onto it.
//
// three.js decides tone mapping and colour output by whether it draws to the screen, so it still
// believes it does: while this draws, binding the screen (framebuffer null) binds this one.
const SAMPLES = 4;

export class ScreenMultisample {
  // Above `maxPixels` (a large tablet's screen on a tight memory budget) it draws directly.
  constructor(renderer, maxPixels = Infinity) {
    this.renderer = renderer;
    this.maxPixels = maxPixels;
    const gl = this.gl = renderer.getContext();
    this.samples = Math.min(SAMPLES, gl.getParameter(gl.MAX_SAMPLES) || 0);
    this.alpha = gl.getContextAttributes()?.alpha !== false;
    this.framebuffer = this.color = this.depth = null;
    this.width = this.height = 0;
    this.active = false;
    this.failed = this.samples < 2;
    const bind = this.bind = gl.bindFramebuffer.bind(gl);
    gl.bindFramebuffer = (target, framebuffer) => bind(target, framebuffer === null && this.active ? this.framebuffer : framebuffer);
  }

  // Runs `draw` (which renders to the screen) into the multisampled framebuffer, then resolves it
  // onto the canvas. Without multisampling (allocation failed) it draws to the canvas as is.
  draw(draw) {
    const { gl } = this;
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    if (width * height > this.maxPixels) this.release();
    if (this.failed || width * height > this.maxPixels || !this.allocate(width, height)) return draw();
    // three.js binds the real screen first (setting it up for the screen the first time, which
    // a framebuffer would refuse), then this framebuffer stands in for it: three.js now considers
    // the screen bound and will not bind it again.
    this.renderer.setRenderTarget(null);
    this.bind(gl.FRAMEBUFFER, this.framebuffer);
    this.active = true;
    try {
      draw();
      this.renderer.setRenderTarget(null);
    } finally {
      this.active = false;
      const { width, height } = this;
      // The first resolve is checked: clear anything already pending first.
      if (!this.checked) gl.getError();
      this.bind(gl.READ_FRAMEBUFFER, this.framebuffer);
      this.bind(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      // three.js's record says the screen is bound; now it truly is.
      this.bind(gl.FRAMEBUFFER, null);
      if (!this.checked) {
        // Once: a canvas whose format the resolve cannot write to falls back to drawing directly.
        this.checked = true;
        if (gl.getError() !== gl.NO_ERROR) {
          this.failed = true;
          this.release();
          draw();
        }
      }
    }
  }

  allocate(width, height) {
    if (this.framebuffer && width === this.width && height === this.height) return true;
    const { gl } = this;
    this.release();
    const color = gl.createRenderbuffer(), depth = gl.createRenderbuffer(), framebuffer = gl.createFramebuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    // The resolve needs the canvas's own format: no alpha channel when the canvas has none.
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, this.alpha ? gl.RGBA8 : gl.RGB8, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    this.bind(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    // Back to what three.js last bound (its record of the screen).
    this.bind(gl.FRAMEBUFFER, null);
    Object.assign(this, { framebuffer, color, depth, width, height });
    if (!complete) {
      this.failed = true;
      this.release();
    }
    return complete;
  }

  // High quality has no use for it; it is made again the next time the screen is drawn directly.
  release() {
    const { gl } = this;
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    if (this.color) gl.deleteRenderbuffer(this.color);
    if (this.depth) gl.deleteRenderbuffer(this.depth);
    this.framebuffer = this.color = this.depth = null;
    this.width = this.height = 0;
  }
}
