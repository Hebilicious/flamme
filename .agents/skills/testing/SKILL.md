---
name: testing
description: Choose and run acceptance checks for Flamme compiler, runtime, framework and application changes.
---

Choose the smallest public entry point that exercises the behavior. For compiler output, compile the input and compare the generated result. For runtime behavior, exercise the client and observe its data or requests. For framework behavior, run the affected app or fixture through the integration.

For a regression, show the same check failing on the base and passing on the head. Control the event or data that causes the failure. Record command, revision and observed outcome. Measure a performance claim with the benchmark checklist.

Check repository visibility before full verification. Use local focused tests for development. Run the full gate in Actions for a public repository with working CI, and locally with the repository's pnpm check script for a private one.
