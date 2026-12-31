//! GLSL permits an unsized gl_ClipDistance output inferred from static
//! writes. WGSL requires the size in the vertex entry point's result type.
use naga::{ArraySize, Binding, BuiltIn, Module, TypeInner};
use std::num::NonZeroU32;

pub fn size_output(module: &mut Module, count: u32) -> Result<(), String> {
    let size = NonZeroU32::new(count)
        .filter(|n| n.get() <= 8)
        .ok_or("Expected one to eight clip distances")?;
    let result = module.entry_points[0]
        .function
        .result
        .as_ref()
        .ok_or("Missing vertex output")?
        .ty;
    let mut output = module.types[result].clone();
    let TypeInner::Struct { members, span } = &mut output.inner else {
        return Err("Expected a vertex output struct".into());
    };
    let distance = members
        .iter()
        .find(|m| m.binding == Some(Binding::BuiltIn(BuiltIn::ClipDistances)))
        .ok_or("Missing clip distance output")?
        .ty;
    let mut ty = module.types[distance].clone();
    let TypeInner::Array { size: length, .. } = &mut ty.inner else {
        return Err("Invalid clip distance type".into());
    };
    *length = ArraySize::Constant(size);
    ty.name = Some("Cpp3ClipDistances".into());
    if module.types.get(&ty).is_some() {
        return Err("Conflicting clip distance type".into());
    }
    module.types.replace(distance, ty);
    // The frontend computed member offsets with a one-element placeholder.
    *span = 0;
    for m in members {
        m.offset = *span;
        *span += module.types[m.ty].inner.size(module.to_ctx());
    }
    if output != module.types[result] {
        module.types.replace(result, output);
    }
    Ok(())
}
