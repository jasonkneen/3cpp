export const ACESFilmicToneMapping = 4,
  AddEquation = 100,
  AdditiveBlending = 2,
  CustomBlending = 5,
  EquirectangularReflectionMapping = 303,
  HalfFloatType = 1016,
  LessDepth = 2,
  LessEqualDepth = 3,
  LinearSRGBColorSpace = "srgb-linear",
  LoopOnce = 2200,
  LoopRepeat = 2201,
  MOUSE = { LEFT: 0, MIDDLE: 1, RIGHT: 2, ROTATE: 0, DOLLY: 1, PAN: 2 },
  NormalBlending = 1,
  OneFactor = 201,
  PCFShadowMap = 1,
  PCFSoftShadowMap = 2,
  DepthFormat = 1026,
  RGBFormat = 1022,
  RGFormat = 1030,
  RedFormat = 1028,
  SRGBTransfer = "srgb",
  StaticDrawUsage = 35044,
  UnsignedInt101111Type = 35899,
  UnsignedIntType = 1014,
  WebGLCoordinateSystem = 2000;
export const ColorManagement = {
  enabled: true,
  workingColorSpace: LinearSRGBColorSpace,
  getTransfer(space) {
    return space === "srgb" ? "srgb" : "linear";
  },
  convert(c, src, dst) {
    if (this.enabled && src && dst && src !== dst) {
      if (src === "srgb") c.convertSRGBToLinear();
      if (dst === "srgb") c.convertLinearToSRGB();
    }
    return c;
  },
};
export const AlwaysDepth = 1,
  NoToneMapping = 0,
  FloatType = 1015;
