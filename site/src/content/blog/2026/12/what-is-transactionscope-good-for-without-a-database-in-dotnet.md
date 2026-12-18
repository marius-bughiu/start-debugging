---
title: "What is TransactionScope good for without a database in .NET?"
description: "TransactionScope only coordinates resources that enlist in it, so x++ or File.WriteAllText never roll back on their own. Write a small IEnlistmentNotification resource manager and you get two-phase commit over in-memory state, with verified behaviour for votes, timeouts, async flow and distributed escalation on .NET 11 and .NET 10."
pubDate: 2026-12-18
tags:
  - "dotnet-11"
  - "dotnet-10"
  - "csharp"
  - "transactions"
---

On its own, `TransactionScope` does nothing to your C# state. It is a coordinator: it decides "commit" or "roll back" and tells every **resource manager** enlisted in the ambient transaction. A database driver like SqlClient is one such resource manager. A local `int`, a `List<T>`, or `File.WriteAllText` is not, so `x++` inside an uncompleted scope stays incremented. Without a database, the scope is still useful when you write your own resource manager by implementing `IEnlistmentNotification` (about 40 lines): your in-memory state then takes part in the same all-or-nothing, two-phase commit as any other participant, and it lines up with a database when one is present. Everything below runs as written on .NET 11.0.0 and .NET 10.0.10 (macOS arm64, SDK 11.0.100). Both runtimes produced identical output.

## Why x++ does not roll back

The question comes from [a Stack Overflow post](https://stackoverflow.com/questions/79672161) asking for "pure, transactional C# code" without databases: increment a variable, skip `scope.Complete()`, and have the increment undone. That cannot work, and the reason explains the whole API.

`System.Transactions` has no idea what your code writes. It does not snapshot memory, intercept field writes, or journal file I/O. What it owns is a `Transaction` object stored in `Transaction.Current` (the **ambient transaction**) and a list of **enlistments**. Code that wants to be transactional looks at `Transaction.Current`, enlists itself, and from then on receives callbacks:

- `Prepare`: phase 1. "Can you commit?" Vote yes with `Prepared()` or no with `ForceRollback()`.
- `Commit`: phase 2, everyone voted yes. Make the change permanent.
- `Rollback`: something voted no, threw, timed out, or nobody called `Complete()`. Discard the change.
- `InDoubt`: the outcome is unknown (only meaningful for durable, cross-process work).

SqlClient, Npgsql, MSMQ, and the old Transactional NTFS bridge all do the enlisting for you, which is why the API feels database-shaped. Your own class can do the same thing. Microsoft's [Implementing a Resource Manager](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/implementing-a-resource-manager) page describes the contract. It sits under the ".NET Framework" docs tree, but the API it documents is the one in `System.Transactions.Local` on .NET 10 and 11.

## A transactional value in 60 lines

Here is a minimal volatile resource manager: a value whose writes inside a scope are kept per transaction and only become visible to everyone after commit.

```csharp
// .NET 11 / .NET 10, C# 14
using System.Transactions;

// A value whose writes inside a TransactionScope are only visible
// after the transaction commits. Writes outside a transaction apply immediately.
public sealed class TxValue<T>(T initial, string name)
{
    private readonly Lock _gate = new();
    private readonly Dictionary<Transaction, T> _pending = new();

    public string Name { get; } = name;
    public T Committed { get; private set; } = initial;

    // Test hook: make this resource vote "no" in phase 1.
    public bool VetoPrepare { get; init; }

    public T Value
    {
        get
        {
            var tx = Transaction.Current;
            lock (_gate)
                return tx is not null && _pending.TryGetValue(tx, out var v) ? v : Committed;
        }
        set
        {
            var tx = Transaction.Current;
            if (tx is null) { lock (_gate) Committed = value; return; }

            lock (_gate)
            {
                if (!_pending.ContainsKey(tx))
                    tx.EnlistVolatile(new Enlistee(this, tx), EnlistmentOptions.None);
                _pending[tx] = value;
            }
        }
    }

    private sealed class Enlistee(TxValue<T> owner, Transaction tx) : IEnlistmentNotification
    {
        public void Prepare(PreparingEnlistment e)
        {
            Log("Prepare");
            if (owner.VetoPrepare) { e.ForceRollback(); return; }
            e.Prepared();
        }

        public void Commit(Enlistment e)
        {
            lock (owner._gate)
            {
                owner.Committed = owner._pending[tx];
                owner._pending.Remove(tx);
            }
            Log("Commit");
            e.Done();
        }

        public void Rollback(Enlistment e)
        {
            lock (owner._gate) owner._pending.Remove(tx);
            Log("Rollback");
            e.Done();
        }

        public void InDoubt(Enlistment e)
        {
            lock (owner._gate) owner._pending.Remove(tx);
            Log("InDoubt");
            e.Done();
        }

        private void Log(string phase) =>
            Console.WriteLine($"  [t{Environment.CurrentManagedThreadId}] {owner.Name}: {phase}");
    }
}
```

Three design choices matter more than the line count suggests:

1. **Pending state is keyed by `Transaction`.** Two threads can run two scopes against the same `TxValue` at once. Each sees its own uncommitted write, and code outside any scope sees only `Committed`. That is read-committed isolation, built by hand.
2. **Enlist once per transaction.** Every `EnlistVolatile` call adds another participant that gets its own `Prepare`/`Commit` callbacks. The `ContainsKey` check keeps it to one.
3. **Every callback ends with `Done()`, `Prepared()`, `Committed()`, or `ForceRollback()`.** Skip one and the transaction manager waits for your answer until the transaction times out.

The `Lock` type is the .NET 9+ `System.Threading.Lock`. It is not decoration: the next sections show that callbacks do not always arrive on the thread that owns the scope. If you need to pick between lock primitives for this, see the [comparison of lock, Monitor, SemaphoreSlim and System.Threading.Lock](/2026/05/lock-vs-monitor-vs-semaphoreslim-vs-system-threading-lock-in-csharp/).

## Commit, rollback, and a "no" vote, as they actually run

The driver program:

```csharp
// .NET 11 / .NET 10, C# 14
using System.Transactions;

static void Log(string m) => Console.WriteLine($"  [t{Environment.CurrentManagedThreadId}] {m}");

Console.WriteLine(System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription);

Console.WriteLine("== commit");
var counter = new TxValue<int>(0, "counter");
using (var scope = new TransactionScope())
{
    counter.Value = 1;
    Log($"inside scope: Value={counter.Value}, Committed={counter.Committed}");
    scope.Complete();
    Log($"after Complete(): Committed={counter.Committed}");
}
Log($"after Dispose: Committed={counter.Committed}");

Console.WriteLine("== rollback (no Complete)");
using (var scope = new TransactionScope())
{
    counter.Value = 42;
    Log($"inside scope: Value={counter.Value}");
}
Log($"after Dispose: Value={counter.Value}");

Console.WriteLine("== exception inside the scope");
try
{
    using var scope = new TransactionScope();
    counter.Value = 7;
    throw new InvalidOperationException("boom");
}
catch (InvalidOperationException) { }
Log($"after catch: Value={counter.Value}");

Console.WriteLine("== one resource votes no");
var a = new TxValue<string>("a0", "A");
var b = new TxValue<string>("b0", "B") { VetoPrepare = true };
try
{
    using var scope = new TransactionScope();
    a.Value = "a1";
    b.Value = "b1";
    scope.Complete();
}
catch (TransactionAbortedException ex) { Log($"{ex.GetType().Name}: {ex.Message}"); }
Log($"A={a.Committed}, B={b.Committed}");
```

Output of `dotnet run -f net11.0` (the `net10.0` build printed the same lines apart from the version header):

```text
.NET 11.0.0
== commit
  [t1] inside scope: Value=1, Committed=0
  [t1] after Complete(): Committed=0
  [t1] counter: Prepare
  [t1] counter: Commit
  [t1] after Dispose: Committed=1
== rollback (no Complete)
  [t1] inside scope: Value=42
  [t1] counter: Rollback
  [t1] after Dispose: Value=1
== exception inside the scope
  [t1] counter: Rollback
  [t1] after catch: Value=1
== one resource votes no
  [t1] A: Prepare
  [t1] B: Prepare
  [t1] A: Rollback
  [t1] TransactionAbortedException: The transaction has aborted.
  [t1] A=a0, B=b0
```

Things worth reading off that trace:

- **`Complete()` commits nothing.** It only records that the scope may commit. `Prepare` and `Commit` both run inside `Dispose()`, so `Committed` is still `0` on the line after `Complete()`. This is the part of the API that people find indirect, and it is also why a `using` block is mandatory.
- **No `Complete()` and an exception look the same.** Both reach `Dispose()` without the completed flag and produce `Rollback`. You never write a catch block that "undoes" anything.
- **One "no" aborts everyone.** `B` voted `ForceRollback()` in `Prepare`, so `A` (which had already voted yes) got `Rollback`. `B` itself received no `Rollback` callback: voting no ends its enlistment. `Dispose()` then threw `TransactionAbortedException`, which is the signal callers must handle.
- **Prepare order follows enlistment order** for volatile enlistments in this run, but nothing documents that as a guarantee, so do not build on it.

That is the real answer to "what is it good for": you get all-or-nothing semantics across several independent pieces of state (a cache, an in-memory index, a counter, a pending-notifications list) without hand-writing the compensating `catch` logic for each, and the same resources join a database transaction for free if SqlClient enlists in the same scope.

## One participant skips phase 1

If a resource implements `ISinglePhaseNotification` and is the only participant that needs a vote, the lightweight transaction manager skips `Prepare` and calls `SinglePhaseCommit` once. In the repro, a lone enlistment of this kind printed only:

```text
  SinglePhaseCommit
```

With one durable `ISinglePhaseNotification` enlistment plus one ordinary volatile enlistment, the volatile one is prepared first and the durable one is asked to commit in a single step, so it acts as the last decider:

```text
  V1: Prepare
  D1: SinglePhaseCommit
  V1: Commit
```

This is the [single-phase commit optimization](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/optimization-spc-and-promotable-spn). It is how a lone SQL connection inside a `TransactionScope` turns into a plain local transaction with no two-phase overhead.

## Async code needs TransactionScopeAsyncFlowOption.Enabled

The ambient transaction lives in thread-local storage unless you ask otherwise. With the default constructor and an `await` in the middle:

```csharp
// .NET 11 / .NET 10
static async Task NoFlow()
{
    using var scope = new TransactionScope();
    Log($"before await: current={(Transaction.Current is null ? "null" : "set")}");
    await Task.Delay(10);
    Log($"after await: current={(Transaction.Current is null ? "null" : "set")}");
    scope.Complete();
}
```

```text
  [t1] before await: current=set
  [t5] after await: current=null
  [t5] InvalidOperationException: A TransactionScope must be disposed on the same thread that it was created.
```

After the continuation lands on a thread-pool thread, `Transaction.Current` is `null`, so any `TxValue` write in that region silently goes straight to `Committed` with no transaction at all. Then `Dispose()` throws. Passing [`TransactionScopeAsyncFlowOption.Enabled`](https://learn.microsoft.com/en-us/dotnet/api/system.transactions.transactionscopeasyncflowoption) makes the transaction flow with the `ExecutionContext`:

```text
  [t5] before await: current=set
  [t5] after await: current=set
  [t5] async: Prepare
  [t5] async: Commit
```

Use the flag on every scope that contains an `await`. The same rule applies to EF Core, as covered in the post on [the "execution strategy does not support user-initiated transactions" error](/2026/06/fix-execution-strategy-does-not-support-user-initiated-transactions/). `ConfigureAwait(false)` does not change this either way, because the ambient transaction rides the execution context, not the synchronization context; the [ConfigureAwait guide](/2026/05/configureawait-false-vs-default-in-dotnet-11/) covers that distinction.

For handing work to a separate thread that you start yourself, take a `DependentClone(DependentCloneOption.BlockCommitUntilComplete)` and open a `new TransactionScope(dependentClone)` on the worker. In the repro, the outer `Dispose()` waited until the worker called `dep.Complete()` before `Prepare` ran.

## Timeouts abort on another thread, about half a second late

Every scope has a timeout: `TransactionManager.DefaultTimeout` is one minute and `MaximumTimeout` caps it at ten, per [`TransactionManager.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Transactions.Local/src/System/Transactions/TransactionManager.cs). When it expires, the transaction aborts in the background, and your `Rollback` callback runs on a timer thread while your code inside the scope is still executing. The repro used a 200 ms timeout and slept inside the scope:

```text
sleep 500: status after sleep = Active
  V: Prepare
  V: Commit
   completed=Committed at 505 ms (thread of rollback: 0)
  V: Rollback (t5)
sleep 1500: status after sleep = Aborted
sleep 1500: TransactionAbortedException: The transaction has aborted.
   completed=Aborted at 525 ms (thread of rollback: 5)
```

Two lessons. First, a 200 ms timeout did not abort a scope that lived 500 ms: timeouts are checked on a timer whose interval is `1 << 9` ms (512 ms), per [`TransactionTable.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Transactions.Local/src/System/Transactions/TransactionTable.cs), so treat short timeouts as approximate. Second, `Rollback` arrived on thread 5 while the main thread was asleep in the scope. That is why `TxValue` locks around `_pending`, and why a resource manager must tolerate a callback racing with a write from the scope's own thread.

## Where it stops: durable resources and distributed escalation

`EnlistVolatile` is the right call for in-memory state: if the process dies, the state is gone anyway, and so is the need to recover it. `EnlistDurable` is for resources that must survive a crash and be recovered by a transaction coordinator. On .NET 10 and 11 that has a sharp edge.

The lightweight transaction manager handles any number of volatile enlistments and at most one durable enlistment, and only when that durable enlistment implements `ISinglePhaseNotification`. Anything more requires **promotion** to a distributed (MSDTC) transaction. You can see it in [`TransactionState.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Transactions.Local/src/System/Transactions/TransactionState.cs): the `EnlistDurable` overload that takes a plain `IEnlistmentNotification` carries the comment "Can't support an enlistment that dosn't support SPC" and promotes immediately, and the `ISinglePhaseNotification` overload promotes when a durable enlistment already exists.

On macOS (and Linux) promotion fails. A single durable enlistment that only implements `IEnlistmentNotification`:

```text
Unhandled exception. System.PlatformNotSupportedException: This platform does not support distributed transactions.
   at System.Transactions.Oletx.OletxTransactionManager.CreateTransaction(TransactionOptions options)
   at System.Transactions.TransactionStatePromoted.EnterState(InternalTransaction tx)
   at System.Transactions.EnlistableStates.EnlistDurable(...)
```

A second durable enlistment fails the same way, and the transaction aborts on the spot: the volatile participant and the first durable participant both got `Rollback` before the exception surfaced:

```text
  D1 enlisted
  V1: Rollback (t1)
  D1: Rollback
  completed: Aborted
  PlatformNotSupportedException: This platform does not support distributed transactions.
```

On Windows, distributed transactions came back in .NET 7 ([dotnet/runtime#715](https://github.com/dotnet/runtime/issues/715)), but they are opt-in: set [`TransactionManager.ImplicitDistributedTransactions = true`](https://learn.microsoft.com/en-us/dotnet/api/system.transactions.transactionmanager.implicitdistributedtransactions) once at startup, otherwise escalation throws `NotSupportedException`. The setter can only be set once per process, and on non-Windows builds setting it to `true` throws `PlatformNotSupportedException`. The Windows path was not exercised for this post; the behaviour above is read from the runtime source and docs.

The practical rule: keep in-memory resource managers volatile, and keep any scope that also talks to a database to a single connection, so nothing escalates. The [transaction escalation docs](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/transaction-management-escalation) list what triggers promotion.

## Things it cannot do for you

- **Files are not transactional.** Transactional NTFS (TxF) is deprecated by Microsoft, and `System.IO` never exposed it in any .NET version. To make a file write participate, write to a temp file in the scope and `File.Move(temp, target, overwrite: true)` in `Commit`, deleting the temp file in `Rollback`. That gives you atomic replace, not durability across a crash between the two phases.
- **HTTP calls and message brokers do not enlist.** An outbound `HttpClient` request or a blob upload happens immediately and stays happened. The post on [keeping a database write and an Azure Blob upload consistent](/2026/09/how-to-keep-a-database-write-and-an-azure-blob-upload-consistent-in-one-request/) shows the patterns that replace a transaction there, and the [inbox table pattern](/2026/09/how-to-guarantee-idempotent-message-processing-in-ef-core-11-with-an-inbox-table/) covers the consuming side.
- **`Commit` must not fail.** Once every participant voted yes, the outcome is decided. An exception thrown from `Commit` cannot undo the other participants' commits. Do every check that can fail in `Prepare`, and keep `Commit` to a cheap pointer swap like `TxValue` does.
- **`TransactionScopeOption.Suppress` really suppresses.** Code inside a suppressing scope sees `Transaction.Current == null`, so a `TxValue` write there applies immediately and is not undone if the outer scope rolls back. That is useful for audit logs that must survive a rollback, and surprising everywhere else.
- **You still own isolation.** `System.Transactions` defaults to `IsolationLevel.Serializable` in its options, but that is a request passed to resource managers. `TxValue` implements read-committed for the writer and nothing for concurrent readers; if you need more, you build it, typically with a per-key lock held from first write until `Commit` or `Rollback`.

## So, is it worth using without a database?

Use it when several in-process pieces of state must change together and you want one decision point instead of hand-written compensation in every `catch`, or when in-memory state has to follow the fate of a database transaction that SqlClient already enlists in the same scope. Skip it when there is only one piece of state (a local variable and a `try`/`finally` is simpler), when the work is mostly HTTP or messaging (use outbox and idempotency patterns), or when you would need durable enlistments on Linux or macOS.

The API is old, but it is not .NET Framework-only. `System.Transactions.Local` ships in every .NET 10 and .NET 11 runtime, and everything shown here runs unchanged on both.

## Sources

- [Implementing a Resource Manager](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/implementing-a-resource-manager) and the [`IEnlistmentNotification` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.transactions.ienlistmentnotification)
- [Implementing an Implicit Transaction using Transaction Scope](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/implementing-an-implicit-transaction-using-transaction-scope)
- [Optimization using Single Phase Commit and Promotable Single Phase Notification](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/optimization-spc-and-promotable-spn)
- [Transaction Management Escalation](https://learn.microsoft.com/en-us/dotnet/framework/data/transactions/transaction-management-escalation)
- [`TransactionManager.ImplicitDistributedTransactions`](https://learn.microsoft.com/en-us/dotnet/api/system.transactions.transactionmanager.implicitdistributedtransactions) and [dotnet/runtime#715](https://github.com/dotnet/runtime/issues/715)
- `System.Transactions.Local` source: [`TransactionState.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Transactions.Local/src/System/Transactions/TransactionState.cs), [`TransactionTable.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Transactions.Local/src/System/Transactions/TransactionTable.cs), [`TransactionManager.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Transactions.Local/src/System/Transactions/TransactionManager.cs)
- The original question: [Stack Overflow 79672161](https://stackoverflow.com/questions/79672161)
