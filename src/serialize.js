import { writeBatch } from "./batch-document.js";

// A scene document stores shared resources once and refers to them by UUID.
// JSON.stringify passes a string key to toJSON, so only objects carry a cache.
function table(meta,key) {
  return meta[key] ??= Object.create(null);
}
function resource(meta,key,item) {
  const cache = table(meta,key);
  if (!Object.hasOwn(cache,item.uuid)) cache[item.uuid] = item.toJSON(meta);
  return item.uuid;
}
function fields(target,source,keys) {
  for (const key of keys) if (source[key] != null) target[key] = source[key];
}
export function serializeObject(o, cache) {
  const root = !cache || typeof cache !== "object";
  const meta = root ? {} : cache;
  const object = {uuid:o.uuid,type:o.type,layers:o.layers.mask};
  if (o.name) object.name = o.name;
  if (Object.keys(o.userData).length) object.userData = o.userData;
  if (o.matrixAutoUpdate) o.updateMatrix();
  object.matrix = Array.from(o.matrix.elements);
  object.up = o.up.toArray();
  if (o.isBundleGroup && !o.static) object.static=false;
  for (const key of ["visible","frustumCulled","matrixAutoUpdate","matrixWorldAutoUpdate"])
    if (!o[key]) object[key] = false;
  for (const key of ["renderOrder","castShadow","receiveShadow"]) if (o[key]) object[key] = o[key];
  if (o.pivot != null) object.pivot = o.pivot.toArray();
  if (o.isScene) {
    if (o.background?.isColor) object.background = o.background.getHex();
    for (const key of ["background","environment"]) if (o[key]?.isTexture)
      object[key] = resource(meta,"textures",o[key]);
    fields(object,o,["backgroundBlurriness","backgroundIntensity","environmentIntensity"]);
    for (const key of ["backgroundRotation","environmentRotation"])
      if (o[key]) object[key] = o[key].toArray();
    if (o.fog) {
      const f = o.fog;
      object.fog = {type:f.isFogExp2 ? "FogExp2" : "Fog",color:f.color.getHex()};
      fields(object.fog,f,["name","density","near","far"]);
    }
  }
  if (o.isLight) {
    object.color = o.color.getHex();
    fields(object,o,["intensity","distance","decay","angle","penumbra","width","height"]);
    if (o.groundColor) object.groundColor = o.groundColor.getHex();
    if (o.target) object.target = o.target.uuid;
    if (o.isSpotLight) {
      if (o.isProjectorLight) object.type="ProjectorLight";
      if (o.isIESSpotLight) object.type="IESSpotLight";
      if (o.aspect!=null) object.aspect=o.aspect;
      for (const key of ["map","iesMap"])
        if (o[key]?.isTexture) object[key]=resource(meta,"textures",o[key]);
    }
    if (o.sh) object.sh = o.sh.toArray();
    if (o.shadow) {
      const s = o.shadow;
      object.shadow = s.toJSON();
      if (!s.autoUpdate) object.shadow.autoUpdate = false;
    }
  }
  if (o.isCamera) fields(object,o,["fov","zoom","near","far","focus","aspect","view",
    "filmGauge","filmOffset","left","right","top","bottom"]);
  if (o.isBatchedMesh) writeBatch(o,object,meta);
  if (o.isInstancedMesh) {
    object.type = "InstancedMesh";
    object.count = o.count;
    object.instanceMatrix = o.instanceMatrix.toJSON();
    if (o.instanceColor) object.instanceColor = o.instanceColor.toJSON();
  }
  if (o.isSkinnedMesh && o.skeleton) {
    object.skeleton = resource(meta,"skeletons",o.skeleton);
    object.bindMatrix = o.bindMatrix.toArray();
    object.bindMode = o.bindMode;
  }
  if (o.isSprite) object.center = o.center.toArray();
  if (o.isLOD) {
    object.autoUpdate = o.autoUpdate;
    object.levels = o.levels.map(level => ({...level,object:level.object.uuid}));
  }
  if (o.geometry && !o.isSprite) {
    const g = o.geometry;
    object.geometry = resource(meta,"geometries",g);
    if (g.parameters?.shapes)
      for (const shape of [g.parameters.shapes].flat())
        table(meta,"shapes")[shape.uuid] ??= shape.toJSON();
    if (o.morphTargetInfluences) object.morphTargetInfluences = [...o.morphTargetInfluences];
  }
  if (o.material) object.material = Array.isArray(o.material) ?
    o.material.map(m=>resource(meta,"materials",m)) : resource(meta,"materials",o.material);
  if (o.animations?.length) object.animations = o.animations.map(a=>resource(meta,"animations",a));
  if (o.children.length) object.children = o.children.map(c => c.toJSON(meta).object);
  if (!root) return {object};
  const result = {metadata:{version:4.6,type:"Object",generator:"3cpp"},object};
  for (const [name,entries] of Object.entries(meta)) result[name] = Object.values(entries);
  return result;
}

function uniformValue(v,meta) {
  if (v?.isTexture) return {type:"t",value:resource(meta,"textures",v)};
  if (v?.isColor) return {type:"c",value:v.getHex()};
  for (const [key,type] of Object.entries({Vector2:"v2",Vector3:"v3",Vector4:"v4",Matrix3:"m3",Matrix4:"m4"}))
    if (v?.["is"+key]) return {type,value:v.toArray()};
  return {value:ArrayBuffer.isView(v) ? Array.from(v) : v};
}

export function serializeMaterial(m,cache) {
  const root = !cache || typeof cache !== "object";
  const meta = root ? {} : cache;
  const data = {uuid:m.uuid,type:m.type};
  if (m.isLine2NodeMaterial) fields(data,m,["dashed","worldUnits","alphaToCoverage"]);
  for (const [key,v] of Object.entries(m)) {
    if (m.isNodeMaterial && v?.isNode) {
      (data.inputNodes ??= {})[key] = resource(meta,"nodes",v);
      continue;
    }
    if (["id","uuid","type","version","uniformsGroups"].includes(key) || key.startsWith("_") ||
        key.startsWith("is") || typeof v === "function" || v?.isNode) continue;
    if (key === "uniforms")
      data.uniforms = Object.fromEntries(Object.entries(v).map(([k,u])=>[k,uniformValue(u.value,meta)]));
    else if (v?.isColor) data[key] = v.getHex();
    else if (v?.isTexture) data[key] = resource(meta,"textures",v);
    else if (v?.toArray) data[key] = v.toArray();
    else data[key] = v;
  }
  if (root) {
    data.metadata = {version:4.6,type:"Material",generator:"3cpp"};
    for (const k of ["images","textures","nodes"]) if (meta[k]) data[k] = Object.values(meta[k]);
  }
  return data;
}
