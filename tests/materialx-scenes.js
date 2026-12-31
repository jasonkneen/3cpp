export function materialX(S,check) {
  const a = S.float(.2), b = S.float(.7);
  const q = S.vec2(.23,.61), v = S.vec3(.21,.52,.73);
  const xy = S.vec2(-1.327,3.591), xyz = S.vec3(-2.327,3.591,.412);
  const unit = n=>n.mul(.35).add(.5);
  check("mxRamp",S.vec3(S.mx_ramplr(a,b,q),S.mx_ramptb(a,b,q),S.mx_ramp4(a,b,b,a,q)));
  check("mxRotate",S.vec3(S.mx_rotate2d(q,25),S.mx_rotate3d(v,36).z));
  check("mxPlace",S.vec3(S.mx_place2d(q,S.vec2(.5),S.vec2(2),30,S.vec2(.1),1),
    S.mx_transform_uv(.5,.25,q).x));
  check("mxMath",S.vec3(S.mx_modulo(S.float(-.25)),S.mx_smoothstep(a,.1,.4),S.mx_atan2(a,b)));
  check("mxSelect",S.vec3(S.mx_ifgreater(a,b,a,b),S.mx_ifequal(b,b,b,a),S.mx_safepower(a,2)));
  check("mxHSV",S.mx_rgbtohsv(v));
  check("mxRGB",S.mx_hsvtorgb(v));
  check("mxNormal",S.mx_heighttonormal(S.uv().x.mul(3),2));
  check("perlin2",unit(S.mx_noise_vec3(xy)));
  check("perlin3",unit(S.mx_noise_vec3(xyz)));
  check("perlin4",unit(S.vec3(S.mx_noise_vec4(xy).w,S.mx_noise_vec4(xyz).w,S.mx_noise_float(xy))));
  check("cell2",S.mx_cell_noise_vec3(xy));
  check("cell3",S.mx_cell_noise_vec3(xyz));
  check("cells",S.vec3(S.mx_cell_noise_float(xy),S.mx_cell_noise_float(xyz),S.mx_noise_float(xyz,.5,.5)));
  check("fbm2",unit(S.vec3(S.mx_fractal_noise_float_2d(xy),S.mx_fractal_noise_vec2(xyz))));
  check("fbm3",unit(S.mx_fractal_noise_vec4(xyz).xyw));
  check("worley2",S.mx_worley_noise_vec3(xy,.7,0));
  check("worley3",S.mx_worley_noise_vec3(xyz,.8,1));
  check("worleyMetric",S.mx_worley_noise_vec3(xy,.75,2));
  check("worleyStyle",S.mx_worley_noise_vec3_style(xyz,.83,1,0));
  check("worleyFloat",S.vec3(S.mx_worley_noise_float_2d(xy,.65,0),
    S.mx_worley_noise_float_3d(xyz,.86,1),S.mx_worley_noise_float(xyz)));
  check("unified2",S.vec3(...[0,1,2].map(i=>S.mx_unifiednoise2d(i,xy))));
  check("unified3",S.vec3(...[0,1,2].map(i=>S.mx_unifiednoise3d(i,xyz))));
  check("unifiedFractal",unit(S.vec3(S.mx_unifiednoise2d(3,xy),S.mx_unifiednoise3d(3,xyz),
    S.mx_unifiednoise3d(S.uniform(2,"int"),xyz))));
}
