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

[Benchmark source and reproduction steps ↗](https://github.com/Hebilicious/flamme/tree/5db82b8/benchmarks/clients)

At **1,000 cards**, Flamme completed the warm-server journey in **69.76 ms** at the median. That took 24% less time than gql.tada + urql + Graphcache (92.13 ms), the next fastest stack.

All **6 stacks** passed all five workloads. Removing the title selection caused a type error in every app. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request.

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. HTTP and build timings use 6 rotated batches. The route and journey tables use the mean time per operation in each batch. Overlapping ranges make close rankings unreliable.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>5db82b8</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">1.30<span role="tooltip" id="range-1">1.19–1.49</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">14.68<span role="tooltip" id="range-2">12.53–15.92</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.46<span role="tooltip" id="range-3">1.41–1.94</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">17.18<span role="tooltip" id="range-4">15.96–24.48</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">1.86<span role="tooltip" id="range-5">1.66–2.05</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">19.75<span role="tooltip" id="range-6">19.38–24.62</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">1.69<span role="tooltip" id="range-7">1.64–2.14</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">18.32<span role="tooltip" id="range-8">17.69–26.15</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">2.95<span role="tooltip" id="range-9">2.69–3.04</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">28.61<span role="tooltip" id="range-10">27.57–31.88</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">1.56<span role="tooltip" id="range-11">1.49–1.83</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">17.35<span role="tooltip" id="range-12">16.79–21.76</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>5db82b8</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">310<span role="tooltip" id="range-13">266–342</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">327<span role="tooltip" id="range-14">284–356</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">41<span role="tooltip" id="range-15">37–46</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">377<span role="tooltip" id="range-16">356–539</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">332<span role="tooltip" id="range-17">308–452</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">53<span role="tooltip" id="range-18">45–79</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">434<span role="tooltip" id="range-19">419–547</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">444<span role="tooltip" id="range-20">406–523</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">50<span role="tooltip" id="range-21">47–62</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">410<span role="tooltip" id="range-22">397–570</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">392<span role="tooltip" id="range-23">369–588</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">43<span role="tooltip" id="range-24">42–64</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">631<span role="tooltip" id="range-25">591–728</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">643<span role="tooltip" id="range-26">596–659</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">72<span role="tooltip" id="range-27">68–82</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">347<span role="tooltip" id="range-28">334–409</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">347<span role="tooltip" id="range-29">334–506</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">80<span role="tooltip" id="range-30">76–105</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>5db82b8</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">5.89<span role="tooltip" id="range-31">5.09–7.20</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">69.76<span role="tooltip" id="range-32">55.32–84.60</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">12.5<span role="tooltip" id="range-33">9.7–15.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">9.8<span role="tooltip" id="range-34">8.5–11.1</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">6.71<span role="tooltip" id="range-35">6.60–8.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">185.56<span role="tooltip" id="range-36">180.32–214.69</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">13.7<span role="tooltip" id="range-37">12.8–14.1</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">12.6<span role="tooltip" id="range-38">11.9–16.6</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">9.55<span role="tooltip" id="range-39">9.44–12.09</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">158.97<span role="tooltip" id="range-40">148.45–176.94</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">17.1<span role="tooltip" id="range-41">15.1–19.9</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">13.8<span role="tooltip" id="range-42">12.9–16.0</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">8.43<span role="tooltip" id="range-43">8.08–10.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">130.48<span role="tooltip" id="range-44">123.04–150.31</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">12.3<span role="tooltip" id="range-45">11.6–13.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">10.3<span role="tooltip" id="range-46">10.1–14.1</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">15.42<span role="tooltip" id="range-47">14.71–19.53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">518.58<span role="tooltip" id="range-48">478.85–585.19</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">37.9<span role="tooltip" id="range-49">34.2–54.1</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">16.3<span role="tooltip" id="range-50">14.6–18.5</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">7.05<span role="tooltip" id="range-51">6.94–8.90</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">92.13<span role="tooltip" id="range-52">89.12–218.40</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">27.9<span role="tooltip" id="range-53">26.6–71.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">26.0<span role="tooltip" id="range-54">24.7–61.1</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. It uses `readDocument` for complete, fresh cache hits and falls back to `client.query` otherwise. This skips request plugins on hits. The other five adapters use their usual query paths. Restore times reflect these API choices as well as runtime performance.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>f1481fc</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">0.24<span role="tooltip" id="range-55">0.18–1.02</span></span> | 8,291 | <span class="bench-median" tabindex="0" aria-describedby="range-56">0.48<span role="tooltip" id="range-56">0.41–1.41</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">0.34<span role="tooltip" id="range-57">0.31–1.70</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-58">0.89<span role="tooltip" id="range-58">0.77–2.12</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">0.39<span role="tooltip" id="range-59">0.33–0.71</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-60">8.08<span role="tooltip" id="range-60">6.33–11.48</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">0.80<span role="tooltip" id="range-61">0.62–1.97</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-62">2.05<span role="tooltip" id="range-62">1.73–4.99</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">1.85<span role="tooltip" id="range-63">1.60–3.02</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-64">5.17<span role="tooltip" id="range-64">3.83–8.47</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">1.49<span role="tooltip" id="range-65">1.35–2.79</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-66">3.47<span role="tooltip" id="range-66">2.96–4.90</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-67">0.27<span role="tooltip" id="range-67">0.25–0.41</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-68">0.39<span role="tooltip" id="range-68">0.36–0.64</span></span> ms to restore. Compact JSON used 8,291 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-69">0.19<span role="tooltip" id="range-69">0.17–0.33</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-70">0.42<span role="tooltip" id="range-70">0.37–0.63</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>f1481fc</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">290<span role="tooltip" id="range-71">254–1473</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-72">65<span role="tooltip" id="range-72">48–183</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">283<span role="tooltip" id="range-73">224–494</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-74">407<span role="tooltip" id="range-74">344–595</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">327<span role="tooltip" id="range-75">280–1010</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-76">100<span role="tooltip" id="range-76">83–318</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">401<span role="tooltip" id="range-77">327–1155</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-78">486<span role="tooltip" id="range-78">413–2153</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">580<span role="tooltip" id="range-79">409–1056</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-80">138<span role="tooltip" id="range-80">110–254</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">566<span role="tooltip" id="range-81">445–1989</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-82">633<span role="tooltip" id="range-82">531–1089</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">465<span role="tooltip" id="range-83">367–1505</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-84">159<span role="tooltip" id="range-84">118–380</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-85">426<span role="tooltip" id="range-85">338–1716</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-86">532<span role="tooltip" id="range-86">467–1731</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-87">1799<span role="tooltip" id="range-87">1474–4401</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-88">790<span role="tooltip" id="range-88">591–2445</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">1895<span role="tooltip" id="range-89">1534–3786</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-90">1859<span role="tooltip" id="range-90">1534–4389</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">525<span role="tooltip" id="range-91">390–831</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-92">132<span role="tooltip" id="range-92">91–471</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">493<span role="tooltip" id="range-93">351–923</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-94">609<span role="tooltip" id="range-94">482–1148</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at f1481fc.

### Clean builds

Each batch generates a new app copy and runs strict TypeScript 5.9.3. These wall times include pnpm and process startup. They measure the whole command on a small project.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Typecheck (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>5db82b8</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">20<span role="tooltip" id="range-95">18–47</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">570<span role="tooltip" id="range-96">543–965</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">39<span role="tooltip" id="range-97">38–70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-98">585<span role="tooltip" id="range-98">566–787</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">405<span role="tooltip" id="range-99">392–453</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">826<span role="tooltip" id="range-100">721–1039</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">236<span role="tooltip" id="range-101">223–366</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-102">675<span role="tooltip" id="range-102">624–1024</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">468<span role="tooltip" id="range-103">444–532</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">728<span role="tooltip" id="range-104">665–855</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">337<span role="tooltip" id="range-105">326–397</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-106">690<span role="tooltip" id="range-106">673–787</span></span> |

</div>

### Coding-agent results

Each agent had one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

#### DeepSeek Harness

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. 0.3.0-rc.1 ran opencode-go/deepseek-v4.1-flash at max effort.

<div class="benchmark-table" role="region" aria-label="DeepSeek Harness outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>107a7d1</small></span> | Passed | completed | 14 | 90.5 | 34,940 | 332,416 | 5,076 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | Passed | completed | 17 | 96.9 | 30,075 | 374,656 | 5,506 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | Passed | completed | 19 | 149.6 | 43,263 | 515,712 | 10,940 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | Passed | completed | 24 | 210.1 | 70,428 | 1,056,000 | 12,823 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | Passed | completed | 10 | 90.9 | 25,902 | 187,904 | 5,095 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | Passed | completed | 9 | 75.1 | 25,363 | 164,864 | 4,722 |

</div>

#### Muse Code

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. Muse Code 1.4.28 (1.4.28-R10562.1) ran muse-spark-1.3 at high effort.

<div class="benchmark-table" role="region" aria-label="Muse Code outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>107a7d1</small></span> | Passed | completed | 20 | 100.3 | 991,149 | 934,484 | 6,191 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | Passed | completed | 11 | 53.4 | 414,882 | 340,729 | 2,799 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | Passed | completed | 16 | 81.7 | 645,193 | 542,766 | 5,090 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | Passed | completed | 25 | 124.3 | 1,281,374 | 1,184,167 | 6,067 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | Passed | completed | 16 | 65.4 | 655,525 | 569,119 | 4,675 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | Passed | completed | 11 | 54.1 | 416,385 | 343,161 | 3,155 |

</div>

#### Flamme runtime guide

In a separate attempt each agent received a link to the installed runtime README. The six-stack tables above keep the original attempts. These follow-ups used the same starter and a revised README. They ran later and could benefit from provider caches. They cannot isolate the effect of the guide.

<div class="benchmark-table" role="region" aria-label="Flamme with runtime guide" tabindex="0">

| Model | Replay | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- |
| opencode-go/deepseek-v4.1-flash<small>0.3.0-rc.1 · Flamme 107a7d1</small> | Passed | 14 | 102.9 | 34,490 | 320,256 | 5,768 |
| muse-spark-1.3<small>Muse Code 1.4.28 (1.4.28-R10562.1) · Flamme 107a7d1</small> | Passed | 11 | 48.8 | 428,450 | 354,297 | 2,941 |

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
| **Flamme**<small data-version="flamme">5db82b8</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">5db82b8</small> |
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

The submissions task replays saved edits offline. The measure and lifecycle tasks each print the path to a fresh timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek or append `-- --muse` for Muse Code. The source link under [Measurements](#measurements) opens the benchmark README at the measured revision.
