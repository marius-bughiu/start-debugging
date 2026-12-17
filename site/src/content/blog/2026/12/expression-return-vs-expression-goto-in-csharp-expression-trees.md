---
title: "Expression.Return vs Expression.Goto in C# expression trees: what actually differs"
description: "Expression.Return, Goto, Break and Continue all build the same GotoExpression and compile to the same jump. Only the Kind property differs, and only ToString, DebugView and your own visitors read it. Verified on .NET 11."
pubDate: 2026-12-17
template: vs
tags:
  - "csharp"
  - "expression-trees"
  - "linq"
  - "dotnet-11"
---

**Short answer:** there is no runtime difference. `Expression.Return`, `Expression.Goto`, `Expression.Break` and `Expression.Continue` all call `Expression.MakeGoto` and return the same `GotoExpression` class with `NodeType == ExpressionType.Goto`. The only thing that changes is the `Kind` property (`GotoExpressionKind.Return`, `Goto`, `Break`, `Continue`), and in the .NET 11 source of `System.Linq.Expressions` nothing that compiles or interprets a tree reads it: only `ToString()`, the `DebugView` and the debugger proxy do. `Return` does not "exit the lambda". It jumps to whatever `LabelExpression` you placed for its target, and if that label is not the last expression of the body, execution continues after it. Use `Return` for the jump that targets the lambda's end label and `Goto` for everything else, so the tree documents its intent, but expect identical delegates. Every result below was checked with SDK 11.0.100 on the 11.0.0 runtime (C# 15), macOS arm64, with both `Compile()` and `Compile(preferInterpretation: true)`.

## The question this answers

The [Stack Overflow question](https://stackoverflow.com/questions/79824330) behind this post builds this tree and expects `Return` to leave the block with `1`:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
var label1 = Expression.Label(typeof(int));
var label2 = Expression.Label(typeof(int));
var body = Expression.Block(
    Expression.Return(label1, Expression.Constant(1)),
    Expression.Label(label1, Expression.Constant(2)),
    Expression.Label(label2, Expression.Constant(3)));

var func = Expression.Lambda<Func<int>>(body).Compile();
Console.WriteLine(func()); // 3
```

It prints `3`, and swapping `Return` for `Goto` still prints `3`. The asker's conclusion, that the two behave the same, is correct. The more useful part is *why* the result is `3` and not `1`, because that explains how to build a real early return.

## Feature matrix

| | `Expression.Goto` | `Expression.Return` | `Expression.Break` | `Expression.Continue` |
| --- | --- | --- | --- | --- |
| Runtime class | `GotoExpression` | `GotoExpression` | `GotoExpression` | `GotoExpression` |
| `NodeType` | `Goto` | `Goto` | `Goto` | `Goto` |
| `Kind` | `Goto` | `Return` | `Break` | `Continue` |
| Overload with a value | yes | yes | yes | no (use `MakeGoto`) |
| Overload with a `Type` | yes | yes | yes | yes |
| Value validated against `LabelTarget.Type` | yes | yes | yes | yes |
| Compiled IL / interpreter instruction | same jump | same jump | same jump | same jump |
| `ToString()` | `goto t (1)` | `return t (1)` | `break t (1)` | `continue t (1)` |
| `DebugView` | `.Goto t { 1 }` | `.Return t { 1 }` | `.Break t { 1 }` | `.Continue t { 1 }` |
| Leaves the lambda by itself | no | no | no | no |

Here is the output that table is built from:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
using System.Linq.Expressions;
using System.Reflection;
using static System.Linq.Expressions.Expression;

static string DebugView(Expression e) =>
    (string)typeof(Expression)
        .GetProperty("DebugView", BindingFlags.Instance | BindingFlags.NonPublic)!
        .GetValue(e)!;

var t = Label(typeof(int), "t");
var one = Constant(1);
foreach (var g in new[] {
    Goto(t, one), Return(t, one), Break(t, one),
    MakeGoto(GotoExpressionKind.Continue, t, one, typeof(void)) })
{
    Console.WriteLine($"{g.GetType().Name} NodeType={g.NodeType} Kind={g.Kind} " +
                      $"Type={g.Type} ToString='{g}' DebugView='{DebugView(g)}'");
}
```

```text
GotoExpression NodeType=Goto Kind=Goto Type=System.Void ToString='goto t (1)' DebugView='.Goto t { 1 }'
GotoExpression NodeType=Goto Kind=Return Type=System.Void ToString='return t (1)' DebugView='.Return t { 1 }'
GotoExpression NodeType=Goto Kind=Break Type=System.Void ToString='break t (1)' DebugView='.Break t { 1 }'
GotoExpression NodeType=Goto Kind=Continue Type=System.Void ToString='continue t (1)' DebugView='.Continue t { 1 }'
```

`DebugView` is internal, which is why the snippet reads it through reflection. In the Visual Studio debugger the same text appears as the `DebugView` entry when you inspect an expression.

## Why Kind does not change execution

Every factory overload in [`GotoExpression.cs`](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Linq.Expressions/src/System/Linq/Expressions/GotoExpression.cs) are one-liners that forward to `MakeGoto(kind, target, value, type)`, which validates the arguments and calls the same internal constructor. `Kind` is stored and exposed, nothing more.

A search of the `dotnet/runtime` repository for `GotoExpressionKind` finds it in exactly these places outside tests and reference assemblies: `GotoExpression.cs` (the enum and the factories), `ExpressionStringBuilder.cs` (the `ToString()` keyword), `Expression.DebuggerProxy.cs` (the debugger view) and, through `node.Kind.ToString()`, `DebugViewWriter.cs`. The two execution engines ignore it. The interpreter's `LightCompiler.CompileGotoExpression` in .NET 11 looks like this:

```csharp
// dotnet/runtime v11.0.0, LightCompiler.cs
private void CompileGotoExpression(Expression expr)
{
    var node = (GotoExpression)expr;
    LabelInfo labelInfo = ReferenceLabel(node.Target);

    if (node.Value != null)
    {
        Compile(node.Value);
    }

    _instructions.EmitGoto(labelInfo.GetLabel(this),
        node.Type != typeof(void),
        node.Value != null && node.Value.Type != typeof(void),
        node.Target.Type != typeof(void));
}
```

It uses `Target`, `Value` and `Type`. `LambdaCompiler` (the IL path behind `Compile()`) does the same: its `Kind` checks in `LambdaCompiler.ControlFlow.cs` are about `LabelScopeKind` (block, switch, try, finally, lambda), not about the jump's kind.

The quickest proof is to rewrite every `Return` into a `Goto` and run the result:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
class KindRewriter(GotoExpressionKind kind) : ExpressionVisitor
{
    protected override Expression VisitGoto(GotoExpression node) =>
        MakeGoto(kind, node.Target, Visit(node.Value), node.Type);
}

var rewritten = (Expression<Func<int, int>>)
    new KindRewriter(GotoExpressionKind.Goto).Visit(Clamp(useReturn: true));
var f = rewritten.Compile();
Console.WriteLine($"[{f(-5)},{f(50)},{f(500)}]"); // [0,50,100], same as before the rewrite
```

`Clamp` is the early-return example in the next section. Note that the default `ExpressionVisitor.VisitGoto` calls `GotoExpression.Update`, which passes the existing `Kind` back into `MakeGoto`, so a visitor that does not override `VisitGoto` keeps your `Return` nodes as `Return`.

## Why the Stack Overflow example returns 3

A `LabelTarget` is just an identity. The place you can jump to is a `LabelExpression`, created by `Expression.Label(target, defaultValue)`, and a `LabelExpression` is itself an expression with a value:

- If execution falls through into it, its value is `defaultValue`.
- If execution arrives by a jump, its value is the jump's `Value`.

In the question's block, `Return(label1, 1)` jumps to the `LabelExpression` for `label1`, which therefore evaluates to `1`. But that `LabelExpression` is the second expression of the block, not the last. A block's value is the value of its *last* expression, so execution simply continues to `Label(label2, 3)`, which nobody jumped to, so it takes its default value `3`. The `1` is computed and thrown away. Nothing in the tree says "leave the lambda", and `Return` does not add that meaning.

This is the key misconception: `Return` is not C#'s `return` statement. C#'s `return` leaves the method because the compiler knows where the method ends. In an expression tree, *you* define where the lambda ends, by putting a label there.

## How to build a real early return

Put the return label as the **last expression of the lambda body**, give it the fall-through value as its default, and jump to it from anywhere:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
static Expression<Func<int, int>> Clamp(bool useReturn)
{
    var x = Parameter(typeof(int), "x");
    var ret = Label(typeof(int), "ret");
    Expression Jump(Expression v) => useReturn ? Return(ret, v) : Goto(ret, v);

    var body = Block(
        IfThen(LessThan(x, Constant(0)), Jump(Constant(0))),
        IfThen(GreaterThan(x, Constant(100)), Jump(Constant(100))),
        Label(ret, x)); // last expression: the lambda's exit, x when nothing jumped

    return Lambda<Func<int, int>>(body, x);
}
```

The equivalent C# method would be `if (x < 0) return 0; if (x > 100) return 100; return x;`. Results for the inputs -5, 50 and 500:

```text
useReturn=True  compiled=[0,50,100] interpreted=[0,50,100]
useReturn=False compiled=[0,50,100] interpreted=[0,50,100]
```

The `DebugView` of the `Return` version shows the label at the end, which is the shape to look for when a tree "does not return":

```text
.Lambda #Lambda1<System.Func`2[System.Int32,System.Int32]>(System.Int32 $x) {
    .Block() {
        .If ($x < 0) {
            .Return ret { 0 }
        } .Else {
            .Default(System.Void)
        };
        .If ($x > 100) {
            .Return ret { 100 }
        } .Else {
            .Default(System.Void)
        };
        .Label
            $x
        .LabelTarget ret:
    }
}
```

If you put anything after `Label(ret, x)`, the early return stops working the same way the question's example did. With `Block(Return(ret, 1), Label(ret, 0), Constant(42))` the compiled delegate returns `42`.

`Expression.Lambda` also has overloads that take no explicit return label; there is no implicit one you can target. If you write `Return(ret, ...)` and never place `Label(ret, ...)` anywhere, both engines refuse the tree at compile time:

```text
InvalidOperationException: Cannot jump to undefined label 'ret'.
```

## Break and Continue are the same story with Loop

`Expression.Loop(body, breakLabel, continueLabel)` places the two labels for you: the break label after the loop (so the loop expression's value is whatever was jumped there) and the continue label at the top of the body. `Break` and `Continue` are just jumps with those `Kind` values, and a plain `Goto` to the same label behaves the same:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
var i = Variable(typeof(int), "i");
var brk = Label(typeof(int), "brk");
var loop = Block(new[] { i },
    Assign(i, Constant(0)),
    Loop(
        IfThenElse(GreaterThanOrEqual(i, Constant(10)),
            useBreak ? Break(brk, i) : Goto(brk, i),
            PostIncrementAssign(i)),
        brk));
// useBreak=True  compiled=10 interpreted=10
// useBreak=False compiled=10 interpreted=10
```

One API quirk: `Expression.Continue` has only two overloads, `(LabelTarget)` and `(LabelTarget, Type)`. There is no overload that passes a value, because a continue label normally has type `void`. If you need a typed continue, `MakeGoto(GotoExpressionKind.Continue, target, value, type)` builds it.

## Restrictions apply equally to both

Because the engines see the same node, every rule about where a jump may go applies to `Return` exactly as it does to `Goto`. Checked with both `Compile()` and `Compile(preferInterpretation: true)`:

| Tree | `Return` | `Goto` |
| --- | --- | --- |
| Jump out of a `finally` block | `InvalidOperationException: Control cannot leave a finally block.` | same |
| Jump from a nested lambda to a label in the outer lambda | `InvalidOperationException: Cannot jump to undefined label 'outer'.` | same |
| Jump to a label that is never placed | `InvalidOperationException: Cannot jump to undefined label 'ret'.` | same |
| `string` value to an `int` label | `ArgumentException: Expression of type 'System.String' cannot be used for label of type 'System.Int32'` | same |
| No value to an `int` label | `ArgumentException: Label type must be System.Void if an expression is not supplied (Parameter 'target')` | same |

The nested-lambda case is the one that surprises people who expect `Return` to be special: a `Return` inside an inner lambda cannot return from the outer one. Each lambda is its own label scope, and the outer label is invisible from inside the inner one. Jumping *out of* a `try` body or a `catch` handler to a label outside is allowed for both: a `Return(ret, 7)` inside the `try` and a typed `Return(ret, 8, typeof(int))` inside the `catch` produced `7` and `8` in both engines, which is how you return early from inside a `TryCatch`.

## The Type argument: a jump used where a value is expected

Both `Return` and `Goto` have overloads that take a `Type`, and this is a frequent source of "Argument types do not match". By default a jump expression has `Type == typeof(void)`, even when it carries an `int` value, because the value goes to the label, not to the jump's parent. That matters when the jump sits in a position that must produce a value, such as one branch of a `Condition`:

```csharp
// .NET 11, C# 15 (SDK 11.0.100)
var x = Parameter(typeof(int), "x");
var ret = Label(typeof(int), "ret");

// ArgumentException: Argument types do not match
Condition(LessThan(x, Constant(0)), Return(ret, Constant(0)), Multiply(x, Constant(2)));

// Works: the jump is typed as int, so both branches are int
var cond = Condition(
    LessThan(x, Constant(0)),
    Return(ret, Constant(0), typeof(int)),
    Multiply(x, Constant(2)));
var f = Lambda<Func<int, int>>(Block(Label(ret, cond)), x).Compile();
Console.WriteLine($"{f(-3)} {f(4)}"); // 0 8
```

The `Type` argument does not change what the jump does. It only tells the tree what type to pretend the expression has, since control never reaches its parent anyway. The same overload exists on `Goto`, `Break` and `Continue`.

## When to pick Return

- The jump targets the label that ends the lambda body. `Return` makes `DebugView` and `ToString()` read like the C# you are modelling, which helps whoever debugs the tree next.
- You write an `ExpressionVisitor` or tree analyzer that needs to tell "exit the function" apart from other jumps, for example to count exit points, to inline a lambda by retargeting its return jumps, or to translate the tree to another language. `Kind` is the only signal the tree carries for that, and only if the builder set it.
- You produce trees for another library that inspects `Kind`. Nothing in the BCL does, so check the consuming library's source rather than assuming.

## When to pick Goto

- The jump targets anything other than the end of the lambda: a label in the middle of a block, a shared cleanup section, a state-machine dispatch.
- You generate trees mechanically (a parser, a rules engine) and do not track which label is the exit. Mislabelling a mid-body jump as `Return` makes the `DebugView` actively misleading.
- For loops, prefer `Break` and `Continue` together with `Expression.Loop`'s labels, for the same readability reason.

## The gotcha that decides it for you

The C# compiler never produces any of these nodes from a lambda. `Expression<Func<int, int>> e = x => { if (x < 0) return 0; return x; };` fails with `error CS0834: A lambda expression with a statement body cannot be converted to an expression tree` on SDK 11.0.100. So `GotoExpression` only ever exists in trees you build by hand, and the `Kind` you see is whatever the builder chose. Code that consumes trees must not rely on `Kind` to find the exit of a lambda: the robust check is "a jump whose `Target` is the target of the `LabelExpression` that is the last expression of the lambda body", which works whether the builder used `Return` or `Goto`.

## Recommendation

Treat `Return`, `Goto`, `Break` and `Continue` as four spellings of one unconditional jump. Choose the spelling that matches what the jump means, because that is the only place the choice shows up, and spend your attention on label placement instead: the return label has to be the last expression in the lambda body, with the fall-through value as its default, and every jump that carries a value needs a label of a compatible type. If a jump has to stand where a value is expected, pass the `Type` overload.

## Related

- [The fastest way to create an instance from a `Type` in C#](/2026/12/fastest-way-to-create-an-instance-from-a-type-in-csharp/) builds and caches compiled expression trees as factories.
- [How to write reusable LINQ predicates EF Core can translate](/2026/08/how-to-write-reusable-linq-predicates-ef-core-can-translate/) combines expression trees with an `ExpressionVisitor`.
- [Fix "Common Language Runtime detected an invalid program" from `ILGenerator.Emit`](/2026/12/fix-common-language-runtime-detected-an-invalid-program-from-ilgenerator-emit/) covers the hand-written IL alternative to `Expression.Compile`.
- [`EF.Parameter` vs `EF.Constant` in EF Core 11 queries](/2026/10/ef-parameter-vs-ef-constant-in-ef-core-11-queries/) shows how a query provider reads the nodes in a tree.
- [How to use compiled queries with EF Core for hot paths](/2026/05/how-to-use-compiled-queries-with-ef-core-for-hot-paths/) is the other common place compiled expressions pay off.

## Sources

- [Stack Overflow: Difference between Expression.Return and Expression.Goto in C# Expression Trees](https://stackoverflow.com/questions/79824330)
- [Expression.Return method (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.linq.expressions.expression.return)
- [GotoExpressionKind enum (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.linq.expressions.gotoexpressionkind)
- [Expression.Label method (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.linq.expressions.expression.label)
- [`GotoExpression.cs` in dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Linq.Expressions/src/System/Linq/Expressions/GotoExpression.cs)
- [`LightCompiler.cs` in dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Linq.Expressions/src/System/Linq/Expressions/Interpreter/LightCompiler.cs)
- [`ExpressionStringBuilder.cs` in dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Linq.Expressions/src/System/Linq/Expressions/ExpressionStringBuilder.cs)
- [Compiler error CS0834 and other expression tree restrictions](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/expression-tree-restrictions)
