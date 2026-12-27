# Article examples

These projects replace unavailable external examples linked from the blog. Each folder contains its own run instructions. The site builds downloadable archives from the explicit file list in `manifest.json`; build outputs, local caches, and credentials are excluded.

| Example | Purpose |
| --- | --- |
| `unsafe-accessor` | Check constructors, member access, and the limited readonly-field demonstration |
| `unsafe-accessor-benchmarks` | Compare five observable call paths with BenchmarkDotNet |
| `generic-type-definition-benchmarks` | Reproduce generic-type lookup measurements on selected runtimes |
| `windows-screenshot` | Capture a Windows virtual desktop or run a synthetic-image self-test |
| `system-text-json-options` | Check generated metadata, reflection defaults and read-only options |
| `process-wait` | Check synchronous and asynchronous waits, cancellation and child exit codes |
| `react-native-two-columns` | Run the restored layout in Expo or export it for the web |

For the .NET examples, extract the ZIP and run the first command in its README with the .NET 10 or 11 SDK. The screenshot project requires Windows and the Windows Desktop Runtime. Each project keeps its original target frameworks. [Major roll-forward](https://learn.microsoft.com/en-us/dotnet/core/versions/selection#control-roll-forward-behavior) lets the host choose the next higher installed major runtime when the target runtime is missing. To reproduce version-specific results, install the actual runtime and check which version ran.

Code is covered by the repository's MIT license. Article text keeps its existing content license. Verification results and platform limits are recorded separately; compiling a project is not evidence that every platform or performance claim was tested.
