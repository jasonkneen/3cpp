//! Translates the GLSL 3cpp writes for WebGL into WGSL for WebGPU.
//! The host passes UTF-8 through linear memory; no JavaScript glue is needed.
mod clip;
mod compute;
mod subgroup;
use naga::{back::wgsl, front::glsl, valid, ShaderStage};

static mut OUTPUT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn reserve(length: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(length);
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

#[no_mangle]
pub unsafe extern "C" fn release(pointer: *mut u8, length: usize) {
    drop(Vec::from_raw_parts(pointer, 0, length));
}

fn run(source: &str, stage: u32) -> Result<String, String> {
    let stage = match stage {
        0 => ShaderStage::Fragment,
        1 => ShaderStage::Vertex,
        2 => ShaderStage::Compute,
        _ => return Err(format!("Unknown shader stage {stage}")),
    };
    let mut module = glsl::Frontend::default()
        .parse(&glsl::Options::from(stage), source)
        .map_err(|e| e.emit_to_string(source))?;
    if stage == ShaderStage::Compute {
        compute::lower(&mut module)?;
    }
    let subgroups = source.contains("cpp3sg_") || source.contains("cpp3Subgroup");
    let enabled = subgroups && subgroup::lower(&mut module)?;
    let mut caps = if enabled {
        valid::Capabilities::SUBGROUP
    } else {
        valid::Capabilities::empty()
    };
    if stage != ShaderStage::Compute {
        caps |=
            valid::Capabilities::LINEAR_INTERPOLATION | valid::Capabilities::MULTISAMPLED_SHADING;
    }
    if stage == ShaderStage::Vertex {
        if let Some(count) = source
            .lines()
            .find_map(|line| line.strip_prefix("#define CPP3_CLIP_COUNT "))
        {
            clip::size_output(
                &mut module,
                count.trim().parse().map_err(|_| "Bad clip count")?,
            )?;
            caps |= valid::Capabilities::CLIP_DISTANCES;
        }
    }
    let info = valid::Validator::new(valid::ValidationFlags::all(), caps)
        .validate(&module)
        .map_err(|e| e.emit_to_string(source))?;
    let mut output = wgsl::write_string(&module, &info, wgsl::WriterFlags::empty())
        .map_err(|e| e.to_string())?;
    if enabled {
        output.insert_str(0, "enable subgroups;\n");
    }
    Ok(output)
}

/// Returns 1 with WGSL in the output, or 0 with the diagnostics there.
#[no_mangle]
pub unsafe extern "C" fn translate(pointer: *const u8, length: usize, stage: u32) -> u32 {
    let source = std::str::from_utf8_unchecked(std::slice::from_raw_parts(pointer, length));
    let (ok, text) = match run(source, stage) {
        Ok(text) => (1, text),
        Err(text) => (0, text),
    };
    OUTPUT = text.into_bytes();
    ok
}

#[no_mangle]
pub unsafe extern "C" fn output() -> *const u8 {
    (*std::ptr::addr_of!(OUTPUT)).as_ptr()
}

#[no_mangle]
pub unsafe extern "C" fn output_length() -> usize {
    (*std::ptr::addr_of!(OUTPUT)).len()
}
