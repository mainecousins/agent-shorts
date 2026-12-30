// Turns the film's canvas into H.264. The pictures stay on the GPU from the drawing to the encoder.

/** Picture quality of a film, 0 (perfect) to 51. At 24 a slides film weighs what x264 at crf 20 made of it, and no frame is worse. */
const QUANTIZER = 24;
const KEYFRAME_SECONDS = 4;

/**
 * Video players disagree about full-range colour, so every film is limited-range BT.709. A GPU encoder gets its colours
 * from Chrome in full range: squeezing them beforehand (luma to 16-235, chroma to 16-240) makes the result limited.
 */
function createSqueezer(source) {
  const canvas = new OffscreenCanvas(source.width, source.height),
    gl = canvas.getContext('webgl2', { antialias: false, alpha: false }),
    program = gl.createProgram(),
    attach = (type, code) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, `#version 300 es\n${code}`);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    };
  attach(
    gl.VERTEX_SHADER,
    `void main() {
      vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(corner * 2. - 1., 0., 1.);
    }`,
  );
  attach(
    gl.FRAGMENT_SHADER,
    `precision highp float;
    uniform sampler2D picture;
    uniform bool squeeze;
    out vec4 result;
    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy);
      vec3 color = texelFetch(picture, ivec2(at.x, ${source.height - 1} - at.y), 0).rgb;
      float luma = dot(color, vec3(.2126, .7152, .0722));
      result = vec4(squeeze ? (16. + 219. * luma + 224. * (color - luma)) / 255. : color, 1.);
    }`,
  );
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return (squeeze) => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.uniform1i(gl.getUniformLocation(program, 'squeeze'), squeeze);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return canvas;
  };
}

const configs = ({ width, height }, { fps, bitrate, hardware }) => {
  const common = {
    codec: 'avc1.640033',
    width,
    height,
    framerate: fps,
    latencyMode: 'quality',
    hardwareAcceleration: hardware ? 'prefer-hardware' : 'prefer-software',
    avc: { format: 'annexb' },
  };
  return { steady: { ...common, bitrateMode: 'quantizer' }, budget: { ...common, bitrateMode: 'variable', bitrate } };
};
const supports = async (config) => (await VideoEncoder.isConfigSupported(config)).supported;
// Chrome needs two seconds to look up the PC's encoders, so it starts while the page still waits for its film
supports(configs({ width: 1920, height: 1080 }, { fps: 30, hardware: true }).steady);

/** Opens an encoder for what is on `canvas`, or gives null when this browser has none. `bitrate` is for encoders without constant quality. */
export async function openEncoder(canvas, options) {
  const { fps, hardware } = options,
    { steady, budget } = configs(canvas, options),
    constantQuality = await supports(steady);
  if (!constantQuality && !(await supports(budget))) return null;

  const chunks = [],
    squeezed = createSqueezer(canvas);
  let failure = null,
    fullRange = hardware;
  const encoder = new VideoEncoder({
    error: (e) => {
      failure ??= e;
    },
    output: (chunk, meta) => {
      fullRange = meta?.decoderConfig?.colorSpace?.fullRange ?? fullRange;
      if (chunk.timestamp < 0) return;
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      chunks.push(bytes);
    },
  });
  encoder.configure(constantQuality ? steady : budget);

  const flush = () =>
    encoder.flush().catch((e) => {
      failure ??= e;
    });
  const add = (index) => {
    if (failure) return;
    const frame = new VideoFrame(squeezed(fullRange), {
      timestamp: Math.round((index * 1e6) / fps),
      duration: Math.round(1e6 / fps),
    });
    encoder.encode(frame, {
      keyFrame: index % (fps * KEYFRAME_SECONDS) === 0,
      ...(constantQuality && { avc: { quantizer: QUANTIZER } }),
    });
    frame.close();
  };
  // one throwaway picture tells which colour range this encoder gets, and starts it up
  add(-1);
  await flush();
  return {
    constantQuality,
    failure: () => failure,
    /** Encodes the canvas as frame `index`. Waits while the encoder is behind. */
    async add(index) {
      // a bitrate needs some pictures to settle, or the film would start blurred
      if (index === 0 && !constantQuality) for (let lead = -12; lead < 0; lead++) add(lead);
      add(index);
      while (encoder.encodeQueueSize > 6 && !failure)
        await new Promise((ok) => {
          encoder.addEventListener('dequeue', ok, { once: true });
          setTimeout(ok, 50);
        });
    },
    async finish() {
      await flush();
      if (!failure) encoder.close();
      return new Blob(chunks);
    },
  };
}
