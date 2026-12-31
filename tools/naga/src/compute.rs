//! Lower 3cpp's generated synchronization helpers to Naga IR before validation.
//! Naga's GLSL reader cannot parse GLSL atomic builtins and translates a
//! plain barrier() to *all* scopes (including optional subgroup barriers).
//! The JS compiler emits one reserved helper per operation and resource.
//! Pointer expressions never have to cross a WGSL function boundary.
use naga::{
    AddressSpace, AtomicFunction as Atomic, Barrier, Block, Expression as Expr, Function,
    GlobalVariable, Handle, Module, Range, Span, Statement as Stmt, Type, TypeInner, UniqueArena,
};

fn upgrade(types: &mut UniqueArena<Type>, ty: Handle<Type>) -> Result<Handle<Type>, String> {
    let mut result = types[ty].clone();
    match &mut result.inner {
        TypeInner::Struct { members, .. } if members.len() == 1 => {
            members[0].ty = upgrade(types, members[0].ty)?;
        }
        TypeInner::Array { base, .. } => *base = upgrade(types, *base)?,
        TypeInner::Scalar(s) if *s == naga::Scalar::U32 || *s == naga::Scalar::I32 => {
            result.inner = TypeInner::Atomic(*s)
        }
        TypeInner::Atomic(_) => return Ok(ty),
        _ => return Err("Expected an int or uint atomic array".into()),
    }
    Ok(types.insert(result, Span::default()))
}

fn resource(m: &mut Module, name: &str) -> Result<(Handle<GlobalVariable>, bool), String> {
    for (id, global) in m.global_variables.iter_mut() {
        let block = match (&global.space, &m.types[global.ty].inner) {
            (AddressSpace::WorkGroup, TypeInner::Array { .. })
                if global.name.as_deref() == Some(name) =>
            {
                false
            }
            (AddressSpace::Storage { .. }, TypeInner::Struct { members, .. })
                if members.len() == 1 && members[0].name.as_deref() == Some(name) =>
            {
                true
            }
            _ => continue,
        };
        global.ty = upgrade(&mut m.types, global.ty)?;
        return Ok((id, block));
    }
    Err(format!("Unknown atomic resource {name}"))
}

fn atomic(
    f: &mut Function,
    op: &str,
    global: Handle<GlobalVariable>,
    block: bool,
) -> Result<(), String> {
    let span = Span::default();
    let mut expr = naga::Arena::new();
    let array = expr.append(Expr::GlobalVariable(global), span);
    let index = expr.append(Expr::FunctionArgument(0), span);
    let value = expr.append(Expr::FunctionArgument(1), span);
    let base = if block {
        expr.append(
            Expr::AccessIndex {
                base: array,
                index: 0,
            },
            span,
        )
    } else {
        array
    };
    let pointer = expr.append(Expr::Access { base, index }, span);
    let mut body = Block::new();
    body.push(
        Stmt::Emit(Range::new_from_bounds(
            if block { base } else { pointer },
            pointer,
        )),
        span,
    );
    let returned = match op {
        "store" => {
            body.push(Stmt::Store { pointer, value }, span);
            None
        }
        "load" => {
            let read = expr.append(Expr::Load { pointer }, span);
            body.push(Stmt::Emit(Range::new_from_bounds(read, read)), span);
            Some(read)
        }
        _ => {
            let fun = match op {
                "add" => Atomic::Add,
                "sub" => Atomic::Subtract,
                "max" => Atomic::Max,
                "min" => Atomic::Min,
                "and" => Atomic::And,
                "or" => Atomic::InclusiveOr,
                "xor" => Atomic::ExclusiveOr,
                _ => return Err(format!("Unknown atomic operation {op}")),
            };
            let ty = f.result.as_ref().ok_or("Missing atomic result type")?.ty;
            let result = expr.append(
                Expr::AtomicResult {
                    ty,
                    comparison: false,
                },
                span,
            );
            body.push(
                Stmt::Atomic {
                    pointer,
                    fun,
                    value,
                    result: Some(result),
                },
                span,
            );
            Some(result)
        }
    };
    body.push(Stmt::Return { value: returned }, span);
    f.expressions = expr;
    f.named_expressions.clear();
    f.local_variables.clear();
    f.body = body;
    Ok(())
}

pub fn lower(m: &mut Module) -> Result<(), String> {
    let helpers: Vec<_> = m
        .functions
        .iter()
        .filter_map(|(id, f)| {
            let name = f.name.as_ref()?;
            if name.starts_with("cpp3atomic_") || name.starts_with("cpp3barrier_") {
                Some((id, name.clone()))
            } else {
                None
            }
        })
        .collect();
    for (id, name) in helpers {
        if let Some(op) = name.strip_prefix("cpp3atomic_") {
            let (op, resource_name) = op.split_once('_').ok_or("Expected atomic resource")?;
            if m.functions[id].arguments.len() != 2 {
                return Err("Invalid atomic helper".into());
            }
            let (global, block) = resource(m, resource_name)?;
            atomic(&mut m.functions[id], op, global, block)?;
        } else if let Some(scope) = name.strip_prefix("cpp3barrier_") {
            let flags = match scope {
                "workgroup" => Barrier::WORK_GROUP,
                "storage" => Barrier::STORAGE,
                "texture" => Barrier::TEXTURE,
                _ => return Err(format!("Unknown barrier scope {scope}")),
            };
            let f = &mut m.functions[id];
            f.body = Block::new();
            f.body.push(Stmt::ControlBarrier(flags), Span::default());
            f.body.push(Stmt::Return { value: None }, Span::default());
        }
    }
    Ok(())
}
