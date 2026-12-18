// Node graphs for 3cpp materials. Callers build expressions with the same
// surface as Three's shading language and the material pipeline lowers them
// to GLSL ES 3.00 statements inside the shared fragment template.
import noise from "./shaders/mx_noise.glsl";

const SIZE = { bool: 1, int: 1, uint: 1, float: 1, vec2: 2, vec3: 3, vec4: 4 };
const VECTOR = [null, "float", "vec2", "vec3", "vec4"];
const isInteger = (type) => type === "int" || type === "uint";
const AXES = { r: "x", g: "y", b: "z", a: "w", s: "x", t: "y", p: "z", q: "w" };

const handler = {
  get(target, key, receiver) {
    if (typeof key === "symbol" || key in target)
      return Reflect.get(target, key, receiver);
    if (/^[xyzw]{1,4}$|^[rgba]{1,4}$|^[stpq]{1,4}$/.test(key))
      return target.swizzle(key);
    return undefined;
  },
};

export class Node {
  constructor(nodeType, deps, emit, inline = false) {
    this.isNode = true;
    this.nodeType = nodeType;
    this.deps = deps;
    this.emit = emit;
    this.inline = inline;
    return new Proxy(this, handler);
  }
  swizzle(key) {
    const axes = [...key].map((c) => AXES[c] ?? c).join("");
    const size = SIZE[this.nodeType];
    if ([...axes].some((c) => "xyzw".indexOf(c) >= size))
      throw Error("Swizzle ." + key + " exceeds " + this.nodeType);
    const scalar = this.nodeType.startsWith("vec") ? "float" : this.nodeType;
    return new Node(
      axes.length === 1 ? scalar : VECTOR[axes.length],
      [this],
      (b) => (size === 1 ? b.build(this) : b.build(this) + "." + axes),
      true,
    );
  }
  toVar() {
    return this;
  }
  toConst() {
    return this;
  }
  convert(types) {
    const wanted = types.split("|");
    if (wanted.includes(this.nodeType)) return this;
    return construct(wanted[wanted.length - 1], this);
  }
}

function literal(type, value) {
  if (type === "bool") return value ? "true" : "false";
  if (type === "uint") return (value >>> 0) + "u";
  if (type === "int") {
    const whole = Math.trunc(value) | 0;
    return whole < 0 ? "(" + whole + ")" : String(whole);
  }
  if (!Number.isFinite(value)) return "0.0";
  const text = String(value);
  const number = /[.e]/.test(text) ? text : text + ".0";
  return value < 0 ? "(" + number + ")" : number;
}
const constant = (type, value) =>
  new Node(type, [], () => literal(type, value), true);

export function nodeObject(value, hint = "float") {
  if (value?.isNode) return value;
  if (typeof value === "number")
    return constant(isInteger(hint) ? hint : "float", value);
  if (typeof value === "boolean") return constant("bool", value);
  if (Array.isArray(value)) return construct(VECTOR[value.length], ...value);
  if (value?.isColor) return construct("vec3", value.r, value.g, value.b);
  if (value?.isVector4)
    return construct("vec4", value.x, value.y, value.z, value.w);
  if (value?.isVector3) return construct("vec3", value.x, value.y, value.z);
  if (value?.isVector2) return construct("vec2", value.x, value.y);
  throw TypeError("Cannot convert value to a shader node: " + value);
}

// Converts an already built expression between value types.
function cast(expr, from, to) {
  if (from === to) return expr;
  const a = SIZE[from],
    b = SIZE[to];
  if (a === 1 && b === 1) return to + "(" + expr + ")";
  if (a === 1)
    return to + "(" + (from === "float" ? expr : "float(" + expr + ")") + ")";
  if (b === 1) return cast(expr + ".x", "float", to);
  if (b < a) return expr + "." + "xyzw".slice(0, b);
  if (a === 3) return "vec4(" + expr + ",1.0)";
  return b === 3 ? "vec3(" + expr + ",0.0)" : "vec4(" + expr + ",0.0,1.0)";
}
const wide = (nodes) => VECTOR[Math.max(...nodes.map((n) => SIZE[n.nodeType]))];

function construct(type, ...args) {
  if (!args.length) return constant(type, 0);
  const nodes = args.map((a) => nodeObject(a, type));
  if (SIZE[type] === 1) {
    const [value] = nodes;
    if (!value.deps.length && value.inline && typeof args[0] === "number")
      return constant(type, args[0]);
    return new Node(type, [value], (b) =>
      cast(b.build(value), value.nodeType, type),
    );
  }
  const total = nodes.reduce((n, a) => n + SIZE[a.nodeType], 0);
  if (nodes.length === 1)
    return new Node(type, nodes, (b) =>
      cast(b.build(nodes[0]), nodes[0].nodeType, type),
    );
  if (total !== SIZE[type])
    throw Error(type + " needs " + SIZE[type] + " components, got " + total);
  return new Node(
    type,
    nodes,
    (b) =>
      type +
      "(" +
      nodes
        .map((n) =>
          isInteger(n.nodeType) || n.nodeType === "bool"
            ? "float(" + b.build(n) + ")"
            : b.build(n),
        )
        .join(",") +
      ")",
  );
}
export const float = (...a) => construct("float", ...a);
export const int = (...a) => construct("int", ...a);
export const uint = (...a) => construct("uint", ...a);
export const bool = (...a) => construct("bool", ...a);
export const vec2 = (...a) => construct("vec2", ...a);
export const vec3 = (...a) => construct("vec3", ...a);
export const vec4 = (...a) => construct("vec4", ...a);
export const color = (...a) =>
  a.length === 1 && typeof a[0] === "number"
    ? construct(
        "vec3",
        ((a[0] >> 16) & 255) / 255,
        ((a[0] >> 8) & 255) / 255,
        (a[0] & 255) / 255,
      )
    : construct("vec3", ...a);

function operator(symbol, integerOnly = false) {
  return function apply(first, second, ...rest) {
    const a = nodeObject(first);
    const b = nodeObject(second, a.nodeType);
    let type, left, right;
    if (isInteger(a.nodeType) && isInteger(b.nodeType)) {
      type = a.nodeType;
      // Shift counts keep their own signedness in GLSL.
      const keep = symbol === "<<" || symbol === ">>";
      left = (s) => s.build(a);
      right = (s) => (keep ? s.build(b) : cast(s.build(b), b.nodeType, type));
    } else {
      if (integerOnly) throw Error("Operator " + symbol + " needs integers");
      type = wide([a, b]);
      const operand = (n) => (s) =>
        SIZE[n.nodeType] === 1
          ? cast(s.build(n), n.nodeType, "float")
          : cast(s.build(n), n.nodeType, type);
      left = operand(a);
      right = operand(b);
    }
    const node = new Node(
      type,
      [a, b],
      (s) => "(" + left(s) + symbol + right(s) + ")",
    );
    return rest.length ? apply(node, ...rest) : node;
  };
}
export const add = operator("+");
export const sub = operator("-");
export const mul = operator("*");
export const div = operator("/");
export const bitXor = operator("^", true);
export const bitAnd = operator("&", true);
export const bitOr = operator("|", true);
export const shiftLeft = operator("<<", true);
export const shiftRight = operator(">>", true);

const VECTOR_COMPARE = {
  "<": "lessThan",
  "<=": "lessThanEqual",
  ">": "greaterThan",
  ">=": "greaterThanEqual",
  "==": "equal",
  "!=": "notEqual",
};
function comparison(symbol) {
  return (first, second) => {
    const a = nodeObject(first),
      b = nodeObject(second, a.nodeType);
    const type =
      isInteger(a.nodeType) && isInteger(b.nodeType) ? a.nodeType : "float";
    // Vectors compare by component and hold only where every one does, which
    // is what Three makes of a vector comparison used as a condition.
    const vector = wide([a, b]);
    if (type === "float" && vector !== "float")
      return new Node(
        "bool",
        [a, b],
        (s) =>
          "all(" +
          VECTOR_COMPARE[symbol] +
          "(" +
          cast(s.build(a), a.nodeType, vector) +
          "," +
          cast(s.build(b), b.nodeType, vector) +
          "))",
      );
    return new Node(
      "bool",
      [a, b],
      (s) =>
        "(" +
        cast(s.build(a), a.nodeType, type) +
        symbol +
        cast(s.build(b), b.nodeType, type) +
        ")",
    );
  };
}
export const lessThan = comparison("<");
export const lessThanEqual = comparison("<=");
export const greaterThan = comparison(">");
export const greaterThanEqual = comparison(">=");
export const equal = comparison("==");
export const notEqual = comparison("!=");
const logical = (symbol) => (a, b) => {
  a = nodeObject(a);
  b = nodeObject(b);
  return new Node(
    "bool",
    [a, b],
    (s) =>
      "(" +
      cast(s.build(a), a.nodeType, "bool") +
      symbol +
      cast(s.build(b), b.nodeType, "bool") +
      ")",
  );
};
export const and = logical("&&");
export const or = logical("||");
export const not = (a) => {
  a = nodeObject(a);
  return new Node(
    "bool",
    [a],
    (s) => "(!" + cast(s.build(a), a.nodeType, "bool") + ")",
  );
};
export function select(condition, yes, no) {
  const c = nodeObject(condition),
    a = nodeObject(yes),
    b = nodeObject(no, a.nodeType);
  const type =
    isInteger(a.nodeType) && isInteger(b.nodeType) ? a.nodeType : wide([a, b]);
  return new Node(
    type,
    [c, a, b],
    (s) =>
      "(" +
      cast(s.build(c), c.nodeType, "bool") +
      "?" +
      cast(s.build(a), a.nodeType, type) +
      ":" +
      cast(s.build(b), b.nodeType, type) +
      ")",
  );
}

// Every argument is widened to one float type, which keeps each call a valid
// genType overload whatever mix of scalars and vectors the graph supplies.
function builtin(glsl, result = "wide", template, input) {
  return (...args) => {
    const nodes = args.map((a) => nodeObject(a));
    const type = input ?? wide(nodes);
    return new Node(result === "wide" ? type : result, nodes, (s) => {
      const built = nodes.map((n) => cast(s.build(n), n.nodeType, type));
      return template ? template(...built) : glsl + "(" + built.join(",") + ")";
    });
  };
}
const functions = {
  abs: builtin("abs"),
  sign: builtin("sign"),
  floor: builtin("floor"),
  ceil: builtin("ceil"),
  round: builtin("round"),
  trunc: builtin("trunc"),
  fract: builtin("fract"),
  sin: builtin("sin"),
  cos: builtin("cos"),
  tan: builtin("tan"),
  sinh: builtin("sinh"),
  cosh: builtin("cosh"),
  tanh: builtin("tanh"),
  faceForward: builtin("faceforward"),
  asin: builtin("asin"),
  acos: builtin("acos"),
  atan: builtin("atan"),
  atan2: builtin("atan"),
  sqrt: builtin("sqrt"),
  inverseSqrt: builtin("inversesqrt"),
  exp: builtin("exp"),
  exp2: builtin("exp2"),
  log: builtin("log"),
  log2: builtin("log2"),
  radians: builtin("radians"),
  degrees: builtin("degrees"),
  dFdx: builtin("dFdx"),
  dFdy: builtin("dFdy"),
  fwidth: builtin("fwidth"),
  min: builtin("min"),
  max: builtin("max"),
  pow: builtin("pow"),
  mod: builtin("mod"),
  step: builtin("step"),
  mix: builtin("mix"),
  clamp: (x, low = 0, high = 1) => builtin("clamp")(x, low, high),
  smoothstep: builtin("smoothstep"),
  reflect: builtin("reflect"),
  cross: builtin("cross", "vec3", null, "vec3"),
  normalize: builtin("normalize"),
  length: builtin("length", "float"),
  distance: builtin("distance", "float"),
  dot: builtin("dot", "float"),
  saturate: builtin(null, "wide", (x) => "clamp(" + x + ",0.0,1.0)"),
  negate: builtin(null, "wide", (x) => "(-" + x + ")"),
  oneMinus: builtin(null, "wide", (x) => "(1.0-" + x + ")"),
  reciprocal: builtin(null, "wide", (x) => "(1.0/" + x + ")"),
  pow2: builtin(null, "wide", (x) => "(" + x + "*" + x + ")"),
  pow3: builtin(null, "wide", (x) => "(" + x + "*" + x + "*" + x + ")"),
  pow4: builtin(
    null,
    "wide",
    (x) => "((" + x + "*" + x + ")*(" + x + "*" + x + "))",
  ),
};
export const {
  abs,
  sign,
  floor,
  ceil,
  round,
  trunc,
  fract,
  sin,
  cos,
  tan,
  sinh,
  cosh,
  tanh,
  faceForward,
  asin,
  acos,
  atan,
  atan2,
  sqrt,
  inverseSqrt,
  exp,
  exp2,
  log,
  log2,
  radians,
  degrees,
  dFdx,
  dFdy,
  fwidth,
  min,
  max,
  pow,
  mod,
  step,
  mix,
  clamp,
  smoothstep,
  reflect,
  cross,
  normalize,
  length,
  distance,
  dot,
  saturate,
  negate,
  oneMinus,
  reciprocal,
  pow2,
  pow3,
  pow4,
} = functions;

export const inversesqrt = inverseSqrt;
export const faceforward = faceForward;
export function refract(incident, normal, eta) {
  const i = nodeObject(incident),
    n = nodeObject(normal),
    e = nodeObject(eta);
  const type = wide([i, n]);
  return new Node(
    type,
    [i, n, e],
    (s) =>
      "refract(" +
      cast(s.build(i), i.nodeType, type) +
      "," +
      cast(s.build(n), n.nodeType, type) +
      "," +
      cast(s.build(e), e.nodeType, "float") +
      ")",
  );
}
export function remap(value, inLow, inHigh, outLow = 0, outHigh = 1) {
  const t = div(sub(value, inLow), sub(inHigh, inLow));
  return add(mul(t, sub(outHigh, outLow)), outLow);
}
export function remapClamp(value, inLow, inHigh, outLow = 0, outHigh = 1) {
  const t = clamp(div(sub(value, inLow), sub(inHigh, inLow)));
  return add(mul(t, sub(outHigh, outLow)), outLow);
}
// Values are fixed when the material compiles, so a uniform is its value.
export const uniform = (value) => nodeObject(value);
export function sRGBTransferEOTF(value) {
  const c = nodeObject(value);
  return new Node(c.nodeType, [c], (s) => {
    const x = s.build(c),
      t = c.nodeType;
    return `mix(pow(${x}*0.9478672986+0.0521327014,${t}(2.4)),${x}*0.0773993808,${t}(lessThanEqual(${x},${t}(0.04045))))`;
  });
}
export function floatBitsToUint(value) {
  const v = nodeObject(value);
  return new Node(
    "uint",
    [v],
    (s) => "floatBitsToUint(" + cast(s.build(v), v.nodeType, "float") + ")",
  );
}

const chain = {
  ...functions,
  add,
  sub,
  mul,
  div,
  bitXor,
  bitAnd,
  bitOr,
  shiftLeft,
  shiftRight,
  lessThan,
  lessThanEqual,
  greaterThan,
  greaterThanEqual,
  equal,
  notEqual,
  and,
  or,
  not,
};
for (const [name, fn] of Object.entries(chain))
  Node.prototype[name] = function (...args) {
    return fn(this, ...args);
  };
Node.prototype.toFloat = function () {
  return float(this);
};
Node.prototype.toVec3 = function () {
  return vec3(this);
};

// Surface inputs resolve to the names each shader stage uses for them.
const input = (type, name, fragment, vertex = fragment) =>
  new Node(
    type,
    [],
    (s) => {
      s.inputs.add(name);
      return s.vertex ? vertex : fragment;
    },
    true,
  );
const viewPoint = "(modelViewMatrix*vec4(position,1.)).xyz";
export const positionLocal = input(
  "vec3",
  "positionLocal",
  "nodePositionLocal",
  "position",
);
export const positionWorld = input(
  "vec3",
  "positionWorld",
  "nodePositionWorld",
  "(modelMatrix*vec4(position,1.)).xyz",
);
export const positionView = input(
  "vec3",
  "positionView",
  "(-vViewPosition)",
  viewPoint,
);
export const positionViewDirection = input(
  "vec3",
  "viewDirection",
  "normalize(vViewPosition)",
  "normalize(-" + viewPoint + ")",
);
export const normalLocal = input(
  "vec3",
  "normalLocal",
  "nodeNormalLocal",
  "normal",
);
export const normalView = input(
  "vec3",
  "normalView",
  "geometryNormal",
  "normalize(normalMatrix*normal)",
);
export const normalWorld = input(
  "vec3",
  "normalWorld",
  "normalize(transpose(mat3(viewMatrix))*geometryNormal)",
  "normalize(mat3(modelMatrix)*normal)",
);
export const cameraPosition = input("vec3", "cameraPosition", "cameraPosition");
// The interpolated normal before it is turned to face the viewer.
export const normalViewGeometry = input(
  "vec3",
  "normalViewGeometry",
  "normalize(viewNormal)",
  "normalize(mat3(normalMatrix)*normal)",
);
const direction = (value, wrap) => {
  const v = nodeObject(value);
  return new Node("vec3", [v], (s) =>
    wrap(cast(s.build(v), v.nodeType, "vec3"), s),
  );
};
export function negateOnBackSide(value) {
  const v = nodeObject(value);
  return new Node(v.nodeType, [v], (s) =>
    s.vertex ? s.build(v) : "(" + s.build(v) + "*faceDirection)",
  );
}
export const directionToFaceDirection = negateOnBackSide;
export const transformNormalToView = (value) =>
  direction(value, (v) => "normalize(mat3(normalMatrix)*" + v + ")");
// Matrices multiply vectors and transform directions; nothing else reads them.
function matrix(size, emit) {
  const node = new Node("mat" + size, [], emit, true);
  node.mul = (value) => {
    const v = nodeObject(value);
    return new Node(
      "vec" + size,
      [node, v],
      (s) =>
        "(" +
        s.build(node) +
        "*" +
        cast(s.build(v), v.nodeType, "vec" + size) +
        ")",
    );
  };
  // Three types the result after the direction it was given, so a vec4
  // direction comes back as a point with w = 1.
  node.transformDirection = (value) => {
    const v = nodeObject(value);
    const type = v.nodeType === "vec4" ? "vec4" : "vec3";
    return new Node(type, [node, v], (s) => {
      const d = cast(s.build(v), v.nodeType, "vec3");
      const moved =
        "normalize(" +
        (size === 4
          ? "(" + s.build(node) + "*vec4(" + d + ",0.)).xyz"
          : s.build(node) + "*" + d) +
        ")";
      return type === "vec4" ? "vec4(" + moved + ",1.)" : moved;
    });
  };
  return node;
}
export const cameraViewMatrix = matrix(4, () => "viewMatrix");
export const modelWorldMatrix = matrix(4, () => "modelMatrix");
export const modelWorldMatrixInverse = matrix(4, () => "inverse(modelMatrix)");
// Tangent frame from screen-space derivatives of the first UV set, as Three
// builds it for geometry without a tangent attribute.
const frame = (s) => {
  s.functions.add("frame");
  return "nodeTangentFrame(geometryNormal,baseUV)";
};
export const TBNViewMatrix = matrix(3, frame);
export const tangentView = new Node("vec3", [], (s) => frame(s) + "[0]");
// Three interpolates the world tangent from the tangent attribute, so
// geometry without one has no tangent here either.
const tangentAttribute = attribute("tangent", "vec4");
export const tangentWorld = new Node(
  "vec3",
  [tangentAttribute],
  (s) => "normalize(mat3(modelMatrix)*" + s.build(tangentAttribute) + ".xyz)",
);
// A read-only table of vectors, indexed with element().
export function buffer(data, type = "vec4", count = data.length / SIZE[type]) {
  const size = SIZE[type];
  const rows = [];
  for (let i = 0; i < count; i++)
    rows.push(
      type +
        "(" +
        Array.from(data.subarray(i * size, i * size + size), (v) =>
          literal("float", v),
        ).join(",") +
        ")",
    );
  const table = { text: "", name: "" };
  return {
    isNode: true,
    element(index) {
      const at = nodeObject(index);
      return new Node(type, [at], (s) => {
        const name = s.table(table, type, rows);
        return name + "[int(" + s.build(at) + ")]";
      });
    },
  };
}
export const time = input("float", "time", "nodeTime");
export function uv(index = 0) {
  if (index) throw Error("Only the first UV set is available");
  return input("vec2", "uv", "baseUV", "uv");
}
export function attribute(name, type = "vec3") {
  if (!/^[A-Za-z_]\w*$/.test(name)) throw Error("Invalid attribute name");
  if (!/^(float|vec[234])$/.test(type))
    throw Error("Unsupported attribute type " + type);
  return new Node(
    type,
    [],
    (s) => {
      s.attributes.set(name, type);
      return s.vertex ? name : "nodeAttribute_" + name;
    },
    true,
  );
}
export function texture(value, coordinate) {
  if (!value?.isTexture) throw TypeError("texture() expects a texture");
  const at = coordinate ? nodeObject(coordinate) : uv();
  const node = new Node("vec4", [at], (s) => {
    const name = s.sampler(value);
    const coord = s.context.getUV ? s.build(s.context.getUV(at)) : s.build(at);
    return "texture(" + name + "," + cast(coord, at.nodeType, "vec2") + ")";
  });
  node.isTextureNode = true;
  node.value = value;
  node.sample = (next) => texture(value, next);
  return node;
}

function dependsOnTexture(root) {
  const seen = new Set(),
    stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (seen.has(node)) continue;
    seen.add(node);
    if (node.isTextureNode) return true;
    stack.push(...node.deps);
  }
  return false;
}
// Forward differences of the height are taken by resampling textures at
// neighbouring pixels. A height with no texture input has no such difference,
// so the shading normal is the interpolated one, as in Three.
export function bumpMap(height, scale = 1) {
  const h = nodeObject(height),
    k = nodeObject(scale);
  if (!dependsOnTexture(h)) return normalView;
  return new Node("vec3", [h, k, normalView], (s) => {
    const sample = (shift) =>
      cast(s.isolated({ getUV: shift }, h), h.nodeType, "float");
    const base = sample((at) => at);
    const dx = sample((at) => add(at, dFdx(at)));
    const dy = sample((at) => add(at, dFdy(at)));
    s.functions.add("bump");
    return (
      "nodePerturbNormal(geometryNormal,vec2(" +
      dx +
      "-" +
      base +
      "," +
      dy +
      "-" +
      base +
      ")*" +
      cast(s.build(k), k.nodeType, "float") +
      ")"
    );
  });
}

function noiseCall(name, type, pairs) {
  return new Node(
    type,
    pairs.map(([node]) => node),
    (s) => {
      s.functions.add("noise");
      return (
        name +
        "(" +
        pairs.map(([n, to]) => cast(s.build(n), n.nodeType, to)).join(",") +
        ")"
      );
    },
  );
}
const point = (value) => {
  const node = nodeObject(value ?? uv());
  if (node.nodeType === "vec2")
    throw Error("Two dimensional MaterialX noise is not implemented");
  return [node, "vec3"];
};
const arg = (value, type) => [nodeObject(value, type), type];
export const mx_noise_float = (coordinate, amplitude = 1, pivot = 0) =>
  noiseCall("mx_perlin_noise_float", "float", [point(coordinate)])
    .mul(amplitude)
    .add(pivot);
export const mx_noise_vec3 = (coordinate, amplitude = 1, pivot = 0) =>
  noiseCall("mx_perlin_noise_vec3", "vec3", [point(coordinate)])
    .mul(amplitude)
    .add(pivot);
export const mx_cell_noise_float = (coordinate) =>
  noiseCall("mx_cell_noise_float", "float", [point(coordinate)]);
export const mx_worley_noise_vec2 = (coordinate, jitter = 1) =>
  noiseCall("mx_worley_noise_vec2", "vec2", [
    point(coordinate),
    arg(jitter, "float"),
    arg(int(1), "int"),
  ]);
export const mx_fractal_noise_float = (
  position,
  octaves = 3,
  lacunarity = 2,
  diminish = 0.5,
  amplitude = 1,
) =>
  noiseCall("mx_fractal_noise_float", "float", [
    point(position),
    arg(int(octaves), "int"),
    arg(lacunarity, "float"),
    arg(diminish, "float"),
  ]).mul(amplitude);

const chunks = {
  noise,
  frame: `
mat3 nodeTangentFrame(vec3 N,vec2 st){
 vec3 q0=dFdx(-vViewPosition),q1=dFdy(-vViewPosition);
 vec2 st0=dFdx(st),st1=dFdy(st);
 vec3 q1perp=cross(q1,N),q0perp=cross(N,q0);
 vec3 T=q1perp*st0.x+q0perp*st1.x,B=q1perp*st0.y+q0perp*st1.y;
 float det=max(dot(T,T),dot(B,B));
 float scale=det==0.?0.:inversesqrt(det);
 return mat3(T*scale,B*scale,N);
}`,
  bump: `
vec3 nodePerturbNormal(vec3 surfaceNormal,vec2 dHdxy){
 vec3 sigmaX=normalize(dFdx(-vViewPosition)),sigmaY=normalize(dFdy(-vViewPosition));
 vec3 r1=cross(sigmaY,surfaceNormal),r2=cross(surfaceNormal,sigmaX);
 float det=dot(sigmaX,r1)*(gl_FrontFacing?1.:-1.);
 vec3 gradient=sign(det)*(dHdxy.x*r1+dHdxy.y*r2);
 return normalize(abs(det)*surfaceNormal-gradient);
}`,
};

class Stage {
  constructor(vertex, textures) {
    this.vertex = vertex;
    this.lines = [];
    this.names = new Map();
    this.inputs = new Set();
    this.attributes = new Map();
    this.functions = new Set();
    this.tables = new Map();
    this.textures = textures;
    this.context = {};
    this.count = 0;
  }
  table(key, type, rows) {
    if (!this.tables.has(key))
      this.tables.set(
        key,
        `const ${type} nodeTable${this.tables.size}[${rows.length}]=${type}[${rows.length}](${rows.join(",")});`,
      );
    return "nodeTable" + [...this.tables.keys()].indexOf(key);
  }
  sampler(value) {
    let index = this.textures.indexOf(value);
    if (index < 0) index = this.textures.push(value) - 1;
    return "nodeTexture" + index;
  }
  // Emits dependencies first without recursing through long hash chains.
  build(root) {
    const done = this.names;
    const stack = [[root, false]];
    while (stack.length) {
      const [node, ready] = stack.pop();
      if (done.has(node)) continue;
      if (!ready) {
        stack.push([node, true]);
        for (const dep of node.deps)
          if (!done.has(dep)) stack.push([dep, false]);
        continue;
      }
      const expr = node.emit(this);
      if (node.inline) done.set(node, expr);
      else {
        const name = (this.vertex ? "v" : "n") + this.count++;
        this.lines.push(node.nodeType + " " + name + "=" + expr + ";");
        done.set(node, name);
      }
    }
    return done.get(root);
  }
  // Rebuilds a subgraph under another context with its own statements, so
  // nothing built outside can observe the override.
  isolated(context, root) {
    const names = this.names,
      previous = this.context;
    this.names = new Map();
    this.context = { ...previous, ...context };
    try {
      return this.build(root);
    } finally {
      this.names = names;
      this.context = previous;
    }
  }
}

// Lowers named outputs to statements for one shader stage. Returns the body,
// each output's expression, the surface inputs read and resources to bind.
export function compileNodes(outputs, vertex = false, textures = []) {
  const stage = new Stage(vertex, textures);
  const results = {};
  for (const [key, { node, type }] of Object.entries(outputs)) {
    const value = nodeObject(node);
    results[key] = cast(stage.build(value), value.nodeType, type);
  }
  return {
    results,
    body: stage.lines.join("\n"),
    inputs: stage.inputs,
    attributes: stage.attributes,
    textures: stage.textures,
    functions: [
      ...[...stage.functions].map((name) => chunks[name]),
      ...stage.tables.values(),
    ].join("\n"),
  };
}
