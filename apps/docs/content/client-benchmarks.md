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
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.531%"></span><span class="bench-range" style="left:10.422%;width:1.367%"></span></span><span class="bench-value"><b>66.51 ms</b><small>60.12–68.00</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:18.389%"></span><span class="bench-range" style="left:16.103%;width:5.143%"></span></span><span class="bench-value"><b>106.08 ms</b><small>92.89–122.55</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.515%"></span><span class="bench-range" style="left:22.276%;width:7.345%"></span></span><span class="bench-value"><b>135.64 ms</b><small>128.49–170.86</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:27.795%"></span><span class="bench-range" style="left:27.141%;width:2.252%"></span></span><span class="bench-value"><b>160.33 ms</b><small>156.56–169.55</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.311%"></span><span class="bench-range" style="left:32.911%;width:8.298%"></span></span><span class="bench-value"><b>209.45 ms</b><small>189.84–237.71</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:93.496%"></span><span class="bench-range" style="left:89.051%;width:10.949%"></span></span><span class="bench-value"><b>539.31 ms</b><small>513.67–576.83</small></span></div>
</div>
<label><input type="radio" name="workload">Two cards</label>
<div class="bench-plot" role="group" aria-label="Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.405%"></span><span class="bench-range" style="left:11.048%;width:1.730%"></span></span><span class="bench-value"><b>1.30 ms</b><small>1.26–1.45</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.066%"></span><span class="bench-range" style="left:12.525%;width:4.106%"></span></span><span class="bench-value"><b>1.49 ms</b><small>1.43–1.89</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.847%"></span><span class="bench-range" style="left:13.431%;width:1.492%"></span></span><span class="bench-value"><b>1.58 ms</b><small>1.53–1.70</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.550%"></span><span class="bench-range" style="left:15.272%;width:1.153%"></span></span><span class="bench-value"><b>1.77 ms</b><small>1.74–1.87</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.937%"></span><span class="bench-range" style="left:15.112%;width:3.743%"></span></span><span class="bench-value"><b>1.81 ms</b><small>1.72–2.15</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:38.026%"></span><span class="bench-range" style="left:25.204%;width:74.796%"></span></span><span class="bench-value"><b>4.33 ms</b><small>2.87–11.38</small></span></div>
</div>
<label><input type="radio" name="workload">Repeated edits</label>
<div class="bench-plot" role="group" aria-label="Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.279%"></span><span class="bench-range" style="left:12.778%;width:3.528%"></span></span><span class="bench-value"><b>14.03 ms</b><small>13.50–17.22</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.874%"></span><span class="bench-range" style="left:15.216%;width:4.522%"></span></span><span class="bench-value"><b>16.77 ms</b><small>16.07–20.85</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.856%"></span><span class="bench-range" style="left:15.952%;width:1.877%"></span></span><span class="bench-value"><b>17.80 ms</b><small>16.85–18.83</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:18.662%"></span><span class="bench-range" style="left:17.849%;width:2.460%"></span></span><span class="bench-value"><b>19.71 ms</b><small>18.85–21.45</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:18.856%"></span><span class="bench-range" style="left:18.338%;width:2.283%"></span></span><span class="bench-value"><b>19.92 ms</b><small>19.37–21.78</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.656%"></span><span class="bench-range" style="left:27.515%;width:72.485%"></span></span><span class="bench-value"><b>35.55 ms</b><small>29.06–105.62</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:30.050%"></span><span class="bench-range" style="left:27.791%;width:3.767%"></span></span><span class="bench-value"><b>10.0 µs</b><small>9.3–10.5</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.906%"></span><span class="bench-range" style="left:33.102%;width:40.414%"></span></span><span class="bench-value"><b>12.0 µs</b><small>11.0–24.5</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.729%"></span><span class="bench-range" style="left:36.662%;width:23.528%"></span></span><span class="bench-value"><b>13.6 µs</b><small>12.2–20.0</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.644%"></span><span class="bench-range" style="left:40.283%;width:28.681%"></span></span><span class="bench-value"><b>14.9 µs</b><small>13.4–23.0</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:50.742%"></span><span class="bench-range" style="left:47.056%;width:8.338%"></span></span><span class="bench-value"><b>16.9 µs</b><small>15.7–18.4</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:81.980%"></span><span class="bench-range" style="left:77.575%;width:22.425%"></span></span><span class="bench-value"><b>27.3 µs</b><small>25.8–33.3</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:2.097%"></span><span class="bench-range" style="left:2.024%;width:1.911%"></span></span><span class="bench-value"><b>20 ms</b><small>19–38</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:4.312%"></span><span class="bench-range" style="left:4.202%;width:0.421%"></span></span><span class="bench-value"><b>41 ms</b><small>40–44</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:24.528%"></span><span class="bench-range" style="left:22.509%;width:31.390%"></span></span><span class="bench-value"><b>234 ms</b><small>215–514</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.170%"></span><span class="bench-range" style="left:35.311%;width:2.249%"></span></span><span class="bench-value"><b>345 ms</b><small>337–358</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:45.044%"></span><span class="bench-range" style="left:41.598%;width:7.302%"></span></span><span class="bench-value"><b>430 ms</b><small>397–466</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.017%"></span><span class="bench-range" style="left:48.585%;width:51.415%"></span></span><span class="bench-value"><b>506 ms</b><small>463–954</small></span></div>
</div>
<label><input type="radio" name="workload">Typecheck</label>
<div class="bench-plot" role="group" aria-label="Typecheck">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:38.409%"></span><span class="bench-range" style="left:36.865%;width:16.370%"></span></span><span class="bench-value"><b>612 ms</b><small>587–848</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.506%"></span><span class="bench-range" style="left:36.292%;width:6.378%"></span></span><span class="bench-value"><b>630 ms</b><small>578–680</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.159%"></span><span class="bench-range" style="left:43.216%;width:7.682%"></span></span><span class="bench-value"><b>704 ms</b><small>689–811</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.675%"></span><span class="bench-range" style="left:40.714%;width:59.286%"></span></span><span class="bench-value"><b>712 ms</b><small>649–1593</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.238%"></span><span class="bench-range" style="left:46.639%;width:11.572%"></span></span><span class="bench-value"><b>848 ms</b><small>743–928</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.450%"></span><span class="bench-range" style="left:44.939%;width:38.875%"></span></span><span class="bench-value"><b>852 ms</b><small>716–1336</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

At **1,000 cards**, Flamme completed the warm-server journey in **66.51 ms** at the median. That took 37% less time than gql.tada + urql + Graphcache (106.08 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Each HTTP and build timing shows the **median** and range of 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **1.30** (1.26–1.45) | **14.03** (13.50–17.22) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **1.49** (1.43–1.89) | **16.77** (16.07–20.85) |
| <span data-stack="houdini">Houdini</span> | **1.77** (1.74–1.87) | **19.92** (19.37–21.78) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **1.81** (1.72–2.15) | **19.71** (18.85–21.45) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **4.33** (2.87–11.38) | **35.55** (29.06–105.62) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **1.58** (1.53–1.70) | **17.80** (16.85–18.83) |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **298** (287–381) | **320** (302–365) | **40** (39–46) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **369** (350–465) | **333** (316–383) | **50** (45–62) |
| <span data-stack="houdini">Houdini</span> | **445** (427–487) | **432** (416–461) | **50** (47–54) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **441** (419–477) | **422** (405–486) | **47** (44–48) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **801** (630–2149) | **728** (645–2185) | **94** (78–438) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **354** (331–376) | **368** (367–375) | **79** (75–85) |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme</span> | **5.49** (5.33–6.22) | **66.51** (60.12–68.00) | **10.9** (10.1–13.0) | **10.0** (9.3–10.5) | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **7.64** (6.78–12.89) | **209.45** (189.84–237.71) | **14.5** (12.9–16.6) | **13.6** (12.2–20.0) | 2 |
| <span data-stack="houdini">Houdini</span> | **9.95** (9.72–12.50) | **160.33** (156.56–169.55) | **17.2** (16.6–19.2) | **14.9** (13.4–23.0) | 2 |
| <span data-stack="fate">Fate + GraphQL transport</span> | **9.11** (8.85–9.99) | **135.64** (128.49–170.86) | **13.5** (12.1–16.7) | **12.0** (11.0–24.5) | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **18.38** (15.57–24.70) | **539.31** (513.67–576.83) | **39.3** (38.7–44.9) | **16.9** (15.7–18.4) | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **7.38** (7.29–7.98) | **106.08** (92.89–122.55) | **31.3** (28.0–43.4) | **27.3** (25.8–33.3) | 2 |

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
| <span data-stack="flamme">Flamme</span> | **20** (19–38) | **630** (578–680) |
| <span data-stack="relay">Relay Compiler + Relay Runtime</span> | **41** (40–44) | **612** (587–848) |
| <span data-stack="houdini">Houdini</span> | **430** (397–466) | **848** (743–928) |
| <span data-stack="fate">Fate + GraphQL transport</span> | **234** (215–514) | **712** (649–1593) |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client</span> | **506** (463–954) | **852** (716–1336) |
| <span data-stack="tada">gql.tada + urql + Graphcache</span> | **345** (337–358) | **704** (689–811) |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 5.08 to 6.9. In separate CPU profiles of the first two workloads, graphql-js accounted for 29–45% of samples across the shared server and clients.

The timing run used Flamme at 4b56874, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
