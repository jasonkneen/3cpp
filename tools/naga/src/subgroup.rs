//! Preserve subgroup collectives as typed operations all the way to WGSL.
//! The GLSL frontend doesn't know the KHR subgroup extensions. On WebGPU
//! only, 3cpp emits reserved, typed helper calls and private builtin inputs.
use naga::{
    Binding, Block, BuiltIn, CollectiveOperation as Scan, Direction, Expression as Expr, Function,
    FunctionArgument, GatherMode as Gather, Literal, Module, Span, Statement as Stmt,
    SubgroupOperation as Op,
};

fn operation(f: &mut Function, name: &str) -> Result<(), String> {
    let mut fields = name.split('_');
    let op = fields.next().ok_or("Expected subgroup operation")?;
    let _overload = fields.next().ok_or("Expected subgroup type")?;
    let ty = f.result.as_ref().ok_or("Missing subgroup result")?.ty;
    let span = Span::default();
    let mut expr = naga::Arena::new();
    if f.arguments.is_empty() {
        return Err("Missing subgroup argument".into());
    }
    let argument = expr.append(Expr::FunctionArgument(0), span);
    let result = expr.append(
        if op == "subgroupBallot" {
            Expr::SubgroupBallotResult
        } else {
            Expr::SubgroupOperationResult { ty }
        },
        span,
    );
    let mut body = Block::new();
    let stmt = if op == "subgroupBallot" {
        Stmt::SubgroupBallot {
            result,
            predicate: Some(argument),
        }
    } else if op.starts_with("quad")
        || op.starts_with("subgroupBroadcast")
        || op.starts_with("subgroupShuffle")
    {
        let mode = match op {
            "subgroupBroadcastFirst" => Gather::BroadcastFirst,
            "quadSwapX" => Gather::QuadSwap(Direction::X),
            "quadSwapY" => Gather::QuadSwap(Direction::Y),
            "quadSwapDiagonal" => Gather::QuadSwap(Direction::Diagonal),
            "subgroupBroadcast" | "quadBroadcast" => {
                // WGSL requires a constant source lane for broadcast.
                let lane: u32 = fields
                    .next()
                    .ok_or("Expected broadcast lane")?
                    .parse()
                    .map_err(|_| "Invalid broadcast lane")?;
                let id = expr.append(Expr::Literal(Literal::U32(lane)), span);
                if op == "quadBroadcast" {
                    Gather::QuadBroadcast(id)
                } else {
                    Gather::Broadcast(id)
                }
            }
            _ => {
                if f.arguments.len() != 2 {
                    return Err("Expected shuffle index".into());
                }
                let id = expr.append(Expr::FunctionArgument(1), span);
                match op {
                    "subgroupShuffle" => Gather::Shuffle(id),
                    "subgroupShuffleUp" => Gather::ShuffleUp(id),
                    "subgroupShuffleDown" => Gather::ShuffleDown(id),
                    "subgroupShuffleXor" => Gather::ShuffleXor(id),
                    _ => return Err(format!("Unknown subgroup gather {op}")),
                }
            }
        };
        Stmt::SubgroupGather {
            mode,
            argument,
            result,
        }
    } else {
        let (op, collective_op) = match op {
            "subgroupAll" => (Op::All, Scan::Reduce),
            "subgroupAny" => (Op::Any, Scan::Reduce),
            "subgroupAdd" => (Op::Add, Scan::Reduce),
            "subgroupMul" => (Op::Mul, Scan::Reduce),
            "subgroupMin" => (Op::Min, Scan::Reduce),
            "subgroupMax" => (Op::Max, Scan::Reduce),
            "subgroupAnd" => (Op::And, Scan::Reduce),
            "subgroupOr" => (Op::Or, Scan::Reduce),
            "subgroupXor" => (Op::Xor, Scan::Reduce),
            "subgroupExclusiveAdd" => (Op::Add, Scan::ExclusiveScan),
            "subgroupInclusiveAdd" => (Op::Add, Scan::InclusiveScan),
            "subgroupExclusiveMul" => (Op::Mul, Scan::ExclusiveScan),
            "subgroupInclusiveMul" => (Op::Mul, Scan::InclusiveScan),
            _ => return Err(format!("Unknown subgroup operation {op}")),
        };
        Stmt::SubgroupCollectiveOperation {
            op,
            collective_op,
            argument,
            result,
        }
    };
    body.push(stmt, span);
    body.push(
        Stmt::Return {
            value: Some(result),
        },
        span,
    );
    f.expressions = expr;
    f.named_expressions.clear();
    f.local_variables.clear();
    f.body = body;
    Ok(())
}

// GLSL builtins are read inside the original main function. Connect them
// to the WGSL entry point, just like the frontend does for global_id.
pub fn lower(module: &mut Module) -> Result<bool, String> {
    let mut used = false;
    for (_, f) in module.functions.iter_mut() {
        if let Some(op) = f
            .name
            .clone()
            .as_deref()
            .and_then(|n| n.strip_prefix("cpp3sg_"))
        {
            operation(f, op)?;
            used = true;
        }
    }
    for (id, global) in module.global_variables.iter() {
        let builtin = match global.name.as_deref() {
            Some("cpp3SubgroupSize") => BuiltIn::SubgroupSize,
            Some("cpp3SubgroupLane") => BuiltIn::SubgroupInvocationId,
            Some("cpp3SubgroupId") => BuiltIn::SubgroupId,
            _ => continue,
        };
        for ep in &mut module.entry_points {
            let f = &mut ep.function;
            let index = f.arguments.len() as u32;
            f.arguments.push(FunctionArgument {
                name: None,
                ty: global.ty,
                binding: Some(Binding::BuiltIn(builtin)),
            });
            let span = Span::default();
            let value = f.expressions.append(Expr::FunctionArgument(index), span);
            let pointer = f.expressions.append(Expr::GlobalVariable(id), span);
            let mut prefix = Block::new();
            prefix.push(Stmt::Store { pointer, value }, span);
            f.body.splice(0..0, prefix);
        }
        used = true;
    }
    Ok(used)
}
