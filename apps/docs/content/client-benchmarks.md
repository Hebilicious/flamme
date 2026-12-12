---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

<nav class="bench-links" aria-label="Benchmark sections">
<a href="#measurements">Timings</a> <a href="#server-rendering-and-hydration">SSR</a> <a href="#reactive-updates-and-optimistic-edits">Updates</a> <a href="#coding-agent-results">Agents</a> <a href="#feature-comparison">Features</a> <a href="#reproduce-the-comparison">Reproduce</a>
</nav>

## Measurements

<div class="bench-chart" role="group" aria-label="Compare timings by workload">
<label><input type="radio" name="workload" checked>1,000 cards</label>
<div class="bench-plot" role="group" aria-label="1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.921%"></span><span class="bench-range" style="left:9.454%;width:5.003%"></span></span><span class="bench-value"><b>69.76 ms</b><small>55.32–84.60</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.744%"></span><span class="bench-range" style="left:15.229%;width:22.093%"></span></span><span class="bench-value"><b>92.13 ms</b><small>89.12–218.40</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:22.298%"></span><span class="bench-range" style="left:21.026%;width:4.660%"></span></span><span class="bench-value"><b>130.48 ms</b><small>123.04–150.31</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:27.166%"></span><span class="bench-range" style="left:25.368%;width:4.868%"></span></span><span class="bench-value"><b>158.97 ms</b><small>148.45–176.94</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:31.709%"></span><span class="bench-range" style="left:30.814%;width:5.873%"></span></span><span class="bench-value"><b>185.56 ms</b><small>180.32–214.69</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.617%"></span><span class="bench-range" style="left:81.829%;width:18.171%"></span></span><span class="bench-value"><b>518.58 ms</b><small>478.85–585.19</small></span></div>
</div>
<label><input type="radio" name="workload">Two cards</label>
<div class="bench-plot" role="group" aria-label="Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.959%"></span><span class="bench-range" style="left:39.324%;width:9.829%"></span></span><span class="bench-value"><b>1.30 ms</b><small>1.19–1.49</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.994%"></span><span class="bench-range" style="left:46.554%;width:17.250%"></span></span><span class="bench-value"><b>1.46 ms</b><small>1.41–1.94</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.516%"></span><span class="bench-range" style="left:49.158%;width:11.086%"></span></span><span class="bench-value"><b>1.56 ms</b><small>1.49–1.83</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.782%"></span><span class="bench-range" style="left:53.889%;width:16.540%"></span></span><span class="bench-value"><b>1.69 ms</b><small>1.64–2.14</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:61.243%"></span><span class="bench-range" style="left:54.559%;width:13.086%"></span></span><span class="bench-value"><b>1.86 ms</b><small>1.66–2.05</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:97.091%"></span><span class="bench-range" style="left:88.523%;width:11.477%"></span></span><span class="bench-value"><b>2.95 ms</b><small>2.69–3.04</small></span></div>
</div>
<label><input type="radio" name="workload">Repeated edits</label>
<div class="bench-plot" role="group" aria-label="Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.040%"></span><span class="bench-range" style="left:39.306%;width:10.627%"></span></span><span class="bench-value"><b>14.68 ms</b><small>12.53–15.92</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.894%"></span><span class="bench-range" style="left:50.054%;width:26.711%"></span></span><span class="bench-value"><b>17.18 ms</b><small>15.96–24.48</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.431%"></span><span class="bench-range" style="left:52.652%;width:15.599%"></span></span><span class="bench-value"><b>17.35 ms</b><small>16.79–21.76</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:57.457%"></span><span class="bench-range" style="left:55.495%;width:26.513%"></span></span><span class="bench-value"><b>18.32 ms</b><small>17.69–26.15</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:61.930%"></span><span class="bench-range" style="left:60.798%;width:16.411%"></span></span><span class="bench-value"><b>19.75 ms</b><small>19.38–24.62</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.742%"></span><span class="bench-range" style="left:86.458%;width:13.542%"></span></span><span class="bench-value"><b>28.61 ms</b><small>27.57–31.88</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.122%"></span><span class="bench-range" style="left:13.924%;width:4.291%"></span></span><span class="bench-value"><b>9.8 µs</b><small>8.5–11.1</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.871%"></span><span class="bench-range" style="left:16.601%;width:6.432%"></span></span><span class="bench-value"><b>10.3 µs</b><small>10.1–14.1</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:20.665%"></span><span class="bench-range" style="left:19.503%;width:7.629%"></span></span><span class="bench-value"><b>12.6 µs</b><small>11.9–16.6</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:22.563%"></span><span class="bench-range" style="left:21.087%;width:5.040%"></span></span><span class="bench-value"><b>13.8 µs</b><small>12.9–16.0</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:26.653%"></span><span class="bench-range" style="left:23.862%;width:6.499%"></span></span><span class="bench-value"><b>16.3 µs</b><small>14.6–18.5</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.562%"></span><span class="bench-range" style="left:40.451%;width:59.549%"></span></span><span class="bench-value"><b>26.0 µs</b><small>24.7–61.1</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.774%"></span><span class="bench-range" style="left:3.408%;width:5.354%"></span></span><span class="bench-value"><b>20 ms</b><small>18–47</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:7.422%"></span><span class="bench-range" style="left:7.140%;width:6.053%"></span></span><span class="bench-value"><b>39 ms</b><small>38–70</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.429%"></span><span class="bench-range" style="left:41.852%;width:26.904%"></span></span><span class="bench-value"><b>236 ms</b><small>223–366</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:63.311%"></span><span class="bench-range" style="left:61.303%;width:13.291%"></span></span><span class="bench-value"><b>337 ms</b><small>326–397</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:76.177%"></span><span class="bench-range" style="left:73.616%;width:11.615%"></span></span><span class="bench-value"><b>405 ms</b><small>392–453</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.030%"></span><span class="bench-range" style="left:83.486%;width:16.514%"></span></span><span class="bench-value"><b>468 ms</b><small>444–532</small></span></div>
</div>
<label><input type="radio" name="workload">Typecheck</label>
<div class="bench-plot" role="group" aria-label="Typecheck">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.876%"></span><span class="bench-range" style="left:52.250%;width:40.625%"></span></span><span class="bench-value"><b>570 ms</b><small>543–965</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.265%"></span><span class="bench-range" style="left:54.488%;width:21.234%"></span></span><span class="bench-value"><b>585 ms</b><small>566–787</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:64.906%"></span><span class="bench-range" style="left:60.038%;width:38.477%"></span></span><span class="bench-value"><b>675 ms</b><small>624–1024</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:66.405%"></span><span class="bench-range" style="left:64.720%;width:10.962%"></span></span><span class="bench-value"><b>690 ms</b><small>673–787</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:70.087%"></span><span class="bench-range" style="left:63.989%;width:18.238%"></span></span><span class="bench-value"><b>728 ms</b><small>665–855</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:79.486%"></span><span class="bench-range" style="left:69.380%;width:30.620%"></span></span><span class="bench-value"><b>826 ms</b><small>721–1039</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

At **1,000 cards**, Flamme completed the warm-server journey in **69.76 ms** at the median. That took 24% less time than gql.tada + urql + Graphcache (92.13 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each HTTP and build timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **1.30** (1.19–1.49) | **14.68** (12.53–15.92) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **1.46** (1.41–1.94) | **17.18** (15.96–24.48) |
| <span data-stack="houdini">Houdini</span> | **1.86** (1.66–2.05) | **19.75** (19.38–24.62) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **1.69** (1.64–2.14) | **18.32** (17.69–26.15) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **2.95** (2.69–3.04) | **28.61** (27.57–31.88) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **1.56** (1.49–1.83) | **17.35** (16.79–21.76) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **310** (266–342) | **327** (284–356) | **41** (37–46) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **377** (356–539) | **332** (308–452) | **53** (45–79) |
| <span data-stack="houdini">Houdini</span> | **434** (419–547) | **444** (406–523) | **50** (47–62) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **410** (397–570) | **392** (369–588) | **43** (42–64) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **631** (591–728) | **643** (596–659) | **72** (68–82) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **347** (334–409) | **347** (334–506) | **80** (76–105) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **5.89** (5.09–7.20) | **69.76** (55.32–84.60) | **12.5** (9.7–15.5) | **9.8** (8.5–11.1) | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **6.71** (6.60–8.92) | **185.56** (180.32–214.69) | **13.7** (12.8–14.1) | **12.6** (11.9–16.6) | 2 |
| <span data-stack="houdini">Houdini</span> | **9.55** (9.44–12.09) | **158.97** (148.45–176.94) | **17.1** (15.1–19.9) | **13.8** (12.9–16.0) | 2 |
| <span data-stack="fate">Fate + GraphQL transport</span> | **8.43** (8.08–10.68) | **130.48** (123.04–150.31) | **12.3** (11.6–13.5) | **10.3** (10.1–14.1) | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **15.42** (14.71–19.53) | **518.58** (478.85–585.19) | **37.9** (34.2–54.1) | **16.3** (14.6–18.5) | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **7.05** (6.94–8.90) | **92.13** (89.12–218.40) | **27.9** (26.6–71.8) | **26.0** (24.7–61.1) | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. It uses `readDocument` for complete, fresh cache hits and falls back to `client.query` otherwise. This skips request plugins on hits. The other five adapters use their usual query paths. Restore times reflect these API choices as well as runtime performance.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **0.24** (0.18–1.02) | 8,291 | **0.48** (0.41–1.41) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **0.34** (0.31–1.70) | 12,980 | **0.89** (0.77–2.12) |
| <span data-stack="houdini">Houdini</span> | **0.39** (0.33–0.71) | 11,534 | **8.08** (6.33–11.48) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **0.80** (0.62–1.97) | 43,892 | **2.05** (1.73–4.99) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **1.85** (1.60–3.02) | 13,449 | **5.17** (3.83–8.47) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **1.49** (1.35–2.79) | 14,633 | **3.47** (2.96–4.90) |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, **0.27** (0.25–0.41) ms to render, **0.39** (0.36–0.64) ms to restore. Compact JSON used 8,291 bytes, **0.19** (0.17–0.33) ms to render, **0.42** (0.37–0.63) ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **290** (254–1473) | 32 | **65** (48–183) | **283** (224–494) | **407** (344–595) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **327** (280–1010) | 32 | **100** (83–318) | **401** (327–1155) | **486** (413–2153) |
| <span data-stack="houdini">Houdini</span> | **580** (409–1056) | 32 | **138** (110–254) | **566** (445–1989) | **633** (531–1089) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **465** (367–1505) | 32 | **159** (118–380) | **426** (338–1716) | **532** (467–1731) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **1799** (1474–4401) | 32 | **790** (591–2445) | **1895** (1534–3786) | **1859** (1534–4389) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **525** (390–831) | 64 | **132** (91–471) | **493** (351–923) | **609** (482–1148) |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at f1481fc.

### Clean builds

Each batch generates a new app copy and runs strict TypeScript. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **20** (18–47) | **570** (543–965) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **39** (38–70) | **585** (566–787) |
| <span data-stack="houdini">Houdini</span> | **405** (392–453) | **826** (721–1039) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **236** (223–366) | **675** (624–1024) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **468** (444–532) | **728** (665–855) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **337** (326–397) | **690** (673–787) |

</div>

### Coding-agent results

Each agent had one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

#### DeepSeek Harness

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. 0.3.0-rc.1 ran opencode-go/deepseek-v4.1-flash at max effort.

<div class="benchmark-table" role="region" aria-label="DeepSeek Harness outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | Passed | completed | 14 | 90.5 | 34,940 | 332,416 | 5,076 |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | Passed | completed | 17 | 96.9 | 30,075 | 374,656 | 5,506 |
| <span data-stack="houdini">Houdini</span> | Passed | completed | 19 | 149.6 | 43,263 | 515,712 | 10,940 |
| <span data-stack="fate">Fate + GraphQL transport</span> | Passed | completed | 24 | 210.1 | 70,428 | 1,056,000 | 12,823 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | Passed | completed | 10 | 90.9 | 25,902 | 187,904 | 5,095 |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | Passed | completed | 9 | 75.1 | 25,363 | 164,864 | 4,722 |

</div>

#### Muse Code

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. Muse Code 1.4.28 (1.4.28-R10562.1) ran muse-spark-1.3 at high effort.

<div class="benchmark-table" role="region" aria-label="Muse Code outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | Passed | completed | 20 | 100.3 | 991,149 | 934,484 | 6,191 |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | Passed | completed | 11 | 53.4 | 414,882 | 340,729 | 2,799 |
| <span data-stack="houdini">Houdini</span> | Passed | completed | 16 | 81.7 | 645,193 | 542,766 | 5,090 |
| <span data-stack="fate">Fate + GraphQL transport</span> | Passed | completed | 25 | 124.3 | 1,281,374 | 1,184,167 | 6,067 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | Passed | completed | 16 | 65.4 | 655,525 | 569,119 | 4,675 |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | Passed | completed | 11 | 54.1 | 416,385 | 343,161 | 3,155 |

</div>

#### Flamme runtime guide

In a separate attempt each agent received a link to the installed runtime README. The six-stack tables above keep the original attempts. These follow-ups used the same starter and a revised README. They ran later and could benefit from provider caches. They cannot isolate the effect of the guide.

<div class="benchmark-table" role="region" aria-label="Flamme with runtime guide" tabindex="0">

| Model | Replay | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- |
| opencode-go/deepseek-v4.1-flash | Passed | 14 | 102.9 | 34,490 | 320,256 | 5,768 |
| muse-spark-1.3 | Passed | 11 | 48.8 | 428,450 | 354,297 | 2,941 |

</div>

### Run details

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 2.72 to 8.45. In separate CPU profiles of the first two workloads, graphql-js accounted for 27–41% of samples across the shared server and clients.

The timing run used Flamme at 5db82b8, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

## How the comparison works

- **Two cards** measures opening two records, renaming one and rereading both from cache.
- **Repeated edits** loads 32 records into one client. It renames four of them twice, checks each write immediately, then rereads all 32. A stale title, a changed neighbour or a request on a cache hit fails the run.
- **Warm server** repeats the edits with 32 and 1,000 cards. The server reuses validated documents while each client builds its own cache from scratch.
- **Sustained reads** repeats the full 1,000-card sweep twelve times. Flamme reads its generated fragment directly by card ID. Fate reads the card view by reference.

Flamme uses `flamme-static` with a JSON configuration for clean generation. The compiler inlines eligible leaf fragments on the wire. This reduces GraphQL parsing and validation work while the client still reads masked fragments.

Flamme compiles a list of fixed cache keys for selections made entirely of unconditional scalar fields keyed by their own names. The runtime uses that list for reads and writes. Selections with nested fields, aliases that change a key or field arguments use the general traversal.

Each app uses Hono and an in-process GraphQL service. Each journey creates a client and awaits every request. The full time includes client creation, routing, GraphQL execution, serialization and correctness checks. Apollo and Fate use Fetch adapters. The other clients call the same GraphQL service directly. These measurements cover one user at a time and exclude browser rendering and network latency.

The coding agent starts with a configured client. It must add the title to the fragment or view, bind the URL parameter to the query and request the updated fields in the mutation. Each attempt has five minutes. The replay checks submitted code in a clean copy. The timing runs use the reference apps, so a failed edit cannot shorten a measured workflow.

## Feature comparison

The HTTP routes exercise a small part of each stack. This table describes the APIs that would matter when extending the card screen. The [capability guide](/parity) documents the individual tools, limits and versions behind the comparison. Its survey uses earlier releases of some packages. The run details above identify the exact versions executed here.

<div class="benchmark-table" role="region" aria-label="Application features by stack" tabindex="0">

| Stack | Declaring and reading card data | Paging through cards | Updating before the server replies |
| --- | --- | --- | --- |
| **Flamme** | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides |
| --- | --- |
| Load a card and its surrounding layout | The [route compiler](/routing#what-a-navigation-issues) binds URL parameters and combines compatible page and layout documents into one request. Conflicts fall back to separate loaders. |
| Show a thumbnail and a large image on the same card | Bind the [same fragment twice](/fragments#fragment-arguments) with different arguments. Each alias keeps its own typed reference and cache subscription. |
| Insert a card while its server ID is pending | [Optimistic keys](/directives#optimistickey) let the cache replace the temporary ID in records, links and lists when the response arrives. |
| Render the title before a slow activity feed | [Incremental delivery](/directives#defer) merges deferred fields and streamed items into the cache. [Server rendering](/ssr) waits for the final patch. |
| Receive edits from another tab or user | The [subscription transports](/parity#runtime-and-data) support WebSocket and GraphQL over SSE, including reconnect and resubscription. |
| Work through a lost connection | [Local-first mode](/local-first) restores confirmed data and reapplies queued writes after a reload. A rejected write stays parked for retry or discard. |
| Review a fragment change before shipping | [CLI diagnostics](/agents-and-ci) find affected operations with `flamme refs`, explain the compiled document and check persisted queries in CI. |
| Render a Nuxt page on the server | The [Nuxt module](/nuxt) carries the request's serialized cache in the page payload for hydration. |

</div>

## Reproduce the comparison

```sh
pnpm install --frozen-lockfile
pnpm exec moon run client-benchmark:test client-benchmark:submissions
pnpm exec moon run client-benchmark:measure
pnpm exec moon run client-benchmark:lifecycle
```

The submissions task replays saved edits offline. The measure and lifecycle tasks each print the path to a fresh timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek or append `-- --muse` for Muse Code. The [benchmark README](https://github.com/Hebilicious/flamme/tree/main/benchmarks/clients) explains how to regenerate the measurements section from fresh timing and agent files.
