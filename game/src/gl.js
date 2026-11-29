// Small WebGL helpers: shader compilation with useful errors, column-major matrices, the
// camera basis, and buffer/VAO creation. The renderer is built on these and nothing else.

export function makeProgram(gl, vertexSource, fragmentSource) {
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error('shader compile failed: ' + log);
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vertexSource);
  const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error('program link failed: ' + log);
  }
  const uniforms = new Map();
  const attribs = new Map();
  return {
    program,
    u(name) {
      if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name));
      return uniforms.get(name);
    },
    a(name) {
      if (!attribs.has(name)) attribs.set(name, gl.getAttribLocation(program, name));
      return attribs.get(name);
    },
  };
}

export function orthoDepthFree() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

/** A perspective projection, column-major, for WebGL. */
export function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

/** The camera's basis vectors from a yaw (around y) and pitch. */
export function cameraBasis(yaw, pitch) {
  const cp = Math.cos(pitch);
  const forward = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  // up = right x forward
  const up = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  return { forward, right, up };
}

/** A view matrix looking along `yaw`/`pitch` from `eye`, column-major. */
export function viewMatrix(eye, yaw, pitch) {
  const { forward: f, right: r, up: u } = cameraBasis(yaw, pitch);
  return new Float32Array([
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]),
    -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
    f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2],
    1,
  ]);
}

/** Column-major matrix product, out = a * b. */
export function multiply(out, a, b) {
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** A translation in column-major form, for the held item's bob. */
export function translation(x, y, z) {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}

/** Build a VAO for a packed mesh buffer (positions, uvs, shades, indices). */
export function createMeshVAO(gl, mesh) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const attach = (data, size, location) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  };
  attach(mesh.positions, 3, 0);
  attach(mesh.uvs, 2, 1);
  attach(mesh.shades, 1, 2);
  const index = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: mesh.indices.length };
}

/** A dynamic VAO whose pos(3) and colour(4) arrays are rewritten every frame. */
export function createDynamicVAO(gl) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const positions = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positions);
  gl.bufferData(gl.ARRAY_BUFFER, 4, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const colors = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colors);
  gl.bufferData(gl.ARRAY_BUFFER, 4, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return { vao, positions, colors };
}

/**
 * Upload the nearest torch lights to a chunk program's light uniforms. Returns how many
 * were sent; the shader supports up to `max` pools at once.
 */
export function uploadLights(gl, program, lights, max = 4) {
  const count = Math.min(max, lights?.length ?? 0);
  const pos = new Float32Array(max * 3);
  const color = new Float32Array(max * 3);
  const range = new Float32Array(max);
  for (let i = 0; i < count; i += 1) {
    const light = lights[i];
    pos[i * 3] = light.x;
    pos[i * 3 + 1] = light.y;
    pos[i * 3 + 2] = light.z;
    const rgb = light.violet ? [0.66, 0.42, 1] : [1, 0.7, 0.34];
    color[i * 3] = rgb[0];
    color[i * 3 + 1] = rgb[1];
    color[i * 3 + 2] = rgb[2];
    range[i] = light.violet ? 8.5 : 10;
  }
  gl.uniform3fv(program.u('uLightPos'), pos);
  gl.uniform3fv(program.u('uLightColor'), color);
  gl.uniform1fv(program.u('uLightRange'), range);
  gl.uniform1i(program.u('uLightCount'), count);
  return count;
}

/** Upload a Float32Array into a dynamic VAO's two buffers and draw it as triangles. */
export function drawDynamic(gl, dyn, positions, colors, mode = gl.TRIANGLES) {
  if (positions.length === 0) return;
  gl.bindVertexArray(dyn.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, dyn.positions);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, dyn.colors);
  gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);
  gl.drawArrays(mode, 0, positions.length / 3);
  gl.bindVertexArray(null);
}
