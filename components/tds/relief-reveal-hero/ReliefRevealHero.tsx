"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { OUT_FRAG, SIM_FRAG, VERT } from "./shaders";

export type ReliefRevealHeroProps = {
  /** The artwork hidden under the cover. Fills the hero like `object-fit: cover`. */
  image: string;
  /** Colour of the cover, as a six-digit hex (`#d6d5d3`). */
  color?: string;
  /** Your content (logo, menu, headline, call to action), drawn on top of the cover. */
  children?: ReactNode;
  className?: string;
};

type FrameInput = {
  mouse: [number, number]; // 0..1, origin bottom-left
  prevMouse: [number, number];
  strength: number; // 0..1: how much "ink" the cursor deposits this frame
  radius: number; // in hero-height units
  parallax: [number, number]; // -0.5..0.5 offset of the cursor from the centre
  time: number;
  dt: number; // in 60fps frames
  drift: number; // 0 turns the slow ambient flow off (reduced motion)
};

type Renderer = {
  rendersImage: boolean;
  resize: (w: number, h: number) => void;
  draw: (f: FrameInput, aspect: number) => void;
  dispose: () => void;
};

const FOLLOW = 0.14; // how far the brush closes on the pointer per 60fps frame
const RADIUS = 0.097; // brush radius, as a share of the hero's height
const SIM_SCALE = 0.5; // dye field resolution relative to CSS pixels
const MAX_DPR = 1.5;
const MAX_IMAGE_WIDTH = 2560;
const IDLE_FRAMES = 360; // after the pointer leaves, the loop runs this many 60fps frames (6s; the reveal heals), then stops

const DEFAULT_COLOR = "#d6d5d3";

function normalizeHex(hex: string): string {
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return `#${trimmed}`;
  const short = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
  if (short) {
    const [r, g, b] = short[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return DEFAULT_COLOR;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(normalizeHex(hex).slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function sanitizeImageUrl(src: string): string {
  const trimmed = src.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return "";
  // Reject protocol-relative ("//...") and backslash-prefixed ("\\...", "/\\...") URLs.
  if (/^(?:\/\/|\/\\|\\)/.test(trimmed)) return "";
  // Allow relative paths without a URI scheme (e.g. "/plaster.webp", "./plaster.webp", "plaster.webp").
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return "";
  }
  return "";
}

function createWebglRenderer(canvas: HTMLCanvasElement, color: string, imageSrc: string): Renderer | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: false });
  if (!gl) return null;

  const program = (frag: string) => {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        gl.deleteShader(s);
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, frag);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const p = gl.createProgram();
    if (!p) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    gl.detachShader(p, vs);
    gl.detachShader(p, fs);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      gl.deleteProgram(p);
      return null;
    }
    return p;
  };
  const sim = program(SIM_FRAG);
  const out = program(OUT_FRAG);
  if (!sim || !out) {
    if (sim) gl.deleteProgram(sim);
    if (out) gl.deleteProgram(out);
    return null;
  }

  // One triangle that covers the screen.
  const buf = gl.createBuffer();
  if (!buf) {
    gl.deleteProgram(sim);
    gl.deleteProgram(out);
    return null;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const u = (p: WebGLProgram, name: string) => gl.getUniformLocation(p, name);
  const simU = {
    prev: u(sim, "uPrev"), texel: u(sim, "uTexel"), aspect: u(sim, "uAspect"), time: u(sim, "uTime"),
    dt: u(sim, "uDt"), mouse: u(sim, "uMouse"), prevMouse: u(sim, "uPrevMouse"), radius: u(sim, "uRadius"),
    strength: u(sim, "uStrength"), drift: u(sim, "uDrift"),
  };
  const outU = {
    dye: u(out, "uDye"), image: u(out, "uImage"), dyeTexel: u(out, "uDyeTexel"), imgTexel: u(out, "uImgTexel"),
    imgScale: u(out, "uImgScale"), parallax: u(out, "uParallax"), mouse: u(out, "uMouse"),
    color: u(out, "uColor"), time: u(out, "uTime"), aspect: u(out, "uAspect"),
  };
  const rgb = hexToRgb(color);

  // The artwork texture: a 1px cover-coloured placeholder until the image has decoded.
  let imgW = 1;
  let imgH = 1;
  const imageTex = gl.createTexture();
  if (!imageTex) {
    gl.deleteBuffer(buf);
    gl.deleteProgram(sim);
    gl.deleteProgram(out);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, imageTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([...rgb.map((c) => Math.round(c * 255)), 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  let disposed = false;
  if (imageSrc) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.src = imageSrc;
    image.decode().then(() => {
      if (disposed || gl.isContextLost()) return;
      if (!image.naturalWidth || !image.naturalHeight) return;
      // Shrink oversized art to about the displayed size: extra texels cost GPU time, not detail.
      const imgAspect = image.naturalWidth / image.naturalHeight;
      const displayW = Math.max(canvas.width, canvas.height * imgAspect, 1) * 1.1;
      const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number | null) || MAX_IMAGE_WIDTH;
      const maxW = Math.max(1, Math.min(MAX_IMAGE_WIDTH, displayW, maxTex));
      const scale = Math.min(1, maxW / image.naturalWidth);
      let source: TexImageSource = image;
      let nextW = image.naturalWidth;
      let nextH = image.naturalHeight;
      if (scale < 1) {
        const cw = Math.max(1, Math.round(image.naturalWidth * scale));
        const ch = Math.max(1, Math.round(image.naturalHeight * scale));
        const c = document.createElement("canvas");
        c.width = cw;
        c.height = ch;
        const cx = c.getContext("2d");
        if (cx) {
          cx.imageSmoothingQuality = "high";
          cx.drawImage(image, 0, 0, cw, ch);
          source = c;
          nextW = cw;
          nextH = ch;
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, imageTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      imgW = nextW;
      imgH = nextH;
    }, () => {});
  }

  // Half-float dye keeps the slow fades free of 8-bit banding where supported.
  const half = gl.getExtension("OES_texture_half_float");
  const halfLinear = gl.getExtension("OES_texture_half_float_linear");
  let dyeType: number = half && halfLinear ? half.HALF_FLOAT_OES : gl.UNSIGNED_BYTE;

  type Target = { tex: WebGLTexture; fb: WebGLFramebuffer };
  let targets: Target[] = [];
  const freeTarget = (t: Target | null) => {
    if (!t) return;
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fb);
  };
  let simW = 1;
  let simH = 1;
  const makeTarget = (type: number) => {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, simW, simH, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    if (!fb) {
      gl.deleteTexture(tex);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fb);
      return null;
    }
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fb };
  };

  return {
    rendersImage: true,
    resize(w, h) {
      for (const t of targets) freeTarget(t);
      targets = [];
      if (gl.isContextLost()) return;
      simW = Math.max(2, Math.round(w * SIM_SCALE));
      simH = Math.max(2, Math.round(h * SIM_SCALE));
      let a = makeTarget(dyeType);
      let b = a && makeTarget(dyeType);
      if (!a || !b) {
        freeTarget(a);
        freeTarget(b);
        dyeType = gl.UNSIGNED_BYTE;
        a = makeTarget(dyeType);
        b = a && makeTarget(dyeType);
      }
      if (!a || !b) {
        freeTarget(a);
        freeTarget(b);
        return;
      }
      targets = [a, b];
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
    dispose() {
      disposed = true;
      if (gl.isContextLost()) {
        targets = [];
        return;
      }
      for (const t of targets) freeTarget(t);
      targets = [];
      gl.deleteTexture(imageTex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(sim);
      gl.deleteProgram(out);
    },
    draw(f, aspect) {
      if (targets.length < 2 || gl.isContextLost()) return;
      const [read, write] = targets;
      gl.useProgram(sim);
      gl.bindFramebuffer(gl.FRAMEBUFFER, write.fb);
      gl.viewport(0, 0, simW, simH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, read.tex);
      gl.uniform1i(simU.prev, 0);
      gl.uniform2f(simU.texel, 1 / simW, 1 / simH);
      gl.uniform1f(simU.aspect, aspect);
      gl.uniform1f(simU.time, f.time);
      gl.uniform1f(simU.dt, f.dt);
      gl.uniform2fv(simU.mouse, f.mouse);
      gl.uniform2fv(simU.prevMouse, f.prevMouse);
      gl.uniform1f(simU.radius, f.radius);
      gl.uniform1f(simU.strength, f.strength);
      gl.uniform1f(simU.drift, f.drift);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      targets = [write, read];

      // Cover-fit the art to the hero, like CSS object-fit: cover.
      const imgAspect = imgW / imgH;
      const sx = aspect > imgAspect ? 1 : aspect / imgAspect;
      const sy = aspect > imgAspect ? imgAspect / aspect : 1;

      gl.useProgram(out);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, write.tex);
      gl.uniform1i(outU.dye, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, imageTex);
      gl.uniform1i(outU.image, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform2f(outU.dyeTexel, 1 / simW, 1 / simH);
      gl.uniform2f(outU.imgTexel, 1 / imgW, 1 / imgH);
      gl.uniform2f(outU.imgScale, sx, sy);
      gl.uniform2fv(outU.parallax, f.parallax);
      gl.uniform2fv(outU.mouse, f.mouse);
      gl.uniform3fv(outU.color, rgb);
      gl.uniform1f(outU.time, f.time);
      gl.uniform1f(outU.aspect, aspect);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

/** Fallback without WebGL: the cover is a 2D canvas with a soft, slowly healing hole cut along the cursor's path. */
function create2dRenderer(canvas: HTMLCanvasElement, color: string): Renderer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const size = 256;
  const brush = document.createElement("canvas");
  brush.width = brush.height = size;
  const b = brush.getContext("2d");
  const mask = document.createElement("canvas");
  const m = mask.getContext("2d");
  if (!b || !m) return null;
  const g = b.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  b.fillStyle = g;
  b.fillRect(0, 0, size, size);
  return {
    rendersImage: false,
    dispose() {},
    resize(w, h) {
      mask.width = Math.max(1, Math.round(w * SIM_SCALE));
      mask.height = Math.max(1, Math.round(h * SIM_SCALE));
      m.fillStyle = "#000";
      m.fillRect(0, 0, mask.width, mask.height);
    },
    draw(f) {
      m.globalCompositeOperation = "source-over";
      m.fillStyle = `rgba(0,0,0,${0.035 * f.dt})`;
      m.fillRect(0, 0, mask.width, mask.height);
      if (f.strength > 0.01) {
        const r = f.radius * mask.height * 1.6;
        m.globalCompositeOperation = "destination-out";
        m.globalAlpha = 0.35 * f.strength;
        m.drawImage(brush, f.mouse[0] * mask.width - r, (1 - f.mouse[1]) * mask.height - r, r * 2, r * 2);
        m.globalAlpha = 1;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    },
  };
}

export function ReliefRevealHero({ image, color = DEFAULT_COLOR, children, className }: ReliefRevealHeroProps) {
  const safeColor = normalizeHex(color);
  const safeImage = sanitizeImageUrl(image);
  const rootRef = useRef<HTMLElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Bumped when the GPU drops the WebGL context: a fresh canvas is mounted.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    let raf = 0;
    let contextLost = false;
    const onLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onRestored = () => setGeneration((n) => n + 1);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);

    const renderer = createWebglRenderer(canvas, safeColor, safeImage) ?? create2dRenderer(canvas, safeColor);
    if (!renderer) {
      root.dataset.ready = ""; // nothing can draw the cover: just show the art
      return () => {
        delete root.dataset.ready;
        canvas.removeEventListener("webglcontextlost", onLost);
        canvas.removeEventListener("webglcontextrestored", onRestored);
      };
    }
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduceMotion = mql.matches;
    const onMotionChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches;
      if (reduceMotion && artRef.current) artRef.current.style.transform = "";
    };
    mql.addEventListener("change", onMotionChange);

    let width = 1;
    let height = 1;
    const resize = () => {
      if (contextLost) return;
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      width = Math.max(1, root.clientWidth);
      height = Math.max(1, root.clientHeight);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      renderer.resize(width, height);
      wake();
    };

    const target = { x: 0, y: 0 };
    const pos = { x: 0, y: 0 };
    let active = false;
    let presence = 0;
    let started = false;
    let idle = IDLE_FRAMES; // 60fps frames simulated since the pointer was last here
    let visible = true;

    const onMove = (e: PointerEvent) => {
      const rect = root.getBoundingClientRect();
      target.x = e.clientX - rect.left;
      target.y = e.clientY - rect.top;
      if (!started) {
        pos.x = target.x;
        pos.y = target.y;
        started = true;
      }
      active = true;
      idle = 0;
      wake();
    };
    const onLeave = () => {
      active = false;
    };
    // A finger lifting off ends the stroke; a mouse button going up does not.
    const onUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") onLeave();
    };
    root.addEventListener("pointermove", onMove, { passive: true });
    root.addEventListener("pointerdown", onMove, { passive: true });
    root.addEventListener("pointerup", onUp);
    root.addEventListener("pointerleave", onLeave);
    root.addEventListener("pointercancel", onLeave);
    window.addEventListener("blur", onLeave);

    let prev = performance.now();
    const start = prev;
    const frame = (now: number) => {
      const dt = Math.min(Math.max(0, (now - prev) / 16.667), 3);
      prev = now;

      const prevMouse: [number, number] = [pos.x / width, 1 - pos.y / height];
      const k = reduceMotion ? 1 : 1 - Math.pow(1 - FOLLOW, dt);
      pos.x += (target.x - pos.x) * k;
      pos.y += (target.y - pos.y) * k;
      const mouse: [number, number] = [pos.x / width, 1 - pos.y / height];

      presence += ((active ? 1 : 0) - presence) * (1 - Math.pow(0.9, dt));
      idle = active ? 0 : idle + dt;

      renderer.draw(
        {
          mouse,
          prevMouse,
          strength: presence,
          radius: RADIUS,
          parallax: started ? [mouse[0] - 0.5, mouse[1] - 0.5] : [0, 0],
          time: (now - start) / 1000,
          dt,
          drift: reduceMotion ? 0 : 1,
        },
        width / height,
      );
      if (!("ready" in root.dataset)) root.dataset.ready = "";

      // WebGL moves the art in its shader; the fallback moves the image behind the 2D cover.
      const el = renderer.rendersImage ? null : artRef.current;
      if (el && !reduceMotion && started) {
        const px = (pos.x / width - 0.5) * -24;
        const py = (pos.y / height - 0.5) * -24;
        el.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(2)}px, 0) scale(1.06)`;
      }

      // Keep drawing while the pointer is here or the reveal is still healing; then rest until it returns.
      // Counted in simulated frames, not seconds, so a slow device that skips frames still heals fully first.
      raf = visible && idle < IDLE_FRAMES ? requestAnimationFrame(frame) : 0;
    };
    function wake() {
      if (raf || !visible || contextLost) return;
      prev = performance.now();
      raf = requestAnimationFrame(frame);
    }

    const ro = new ResizeObserver(resize);
    ro.observe(root);
    resize();
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) wake();
      else {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    io.observe(root);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      renderer.dispose();
      delete root.dataset.ready;
      mql.removeEventListener("change", onMotionChange);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerdown", onMove);
      root.removeEventListener("pointerup", onUp);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("pointercancel", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, [safeColor, safeImage, generation]);

  return (
    <section ref={rootRef} className={["tds-rrh", className].filter(Boolean).join(" ")} style={{ backgroundColor: safeColor }}>
      <div ref={artRef} className="tds-rrh__art" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- the art is also a WebGL texture */}
        {safeImage ? <img src={safeImage} alt="" /> : null}
      </div>
      <canvas key={generation} ref={canvasRef} className="tds-rrh__cover" aria-hidden="true" />
      <div className="tds-rrh__content">{children}</div>
    </section>
  );
}
