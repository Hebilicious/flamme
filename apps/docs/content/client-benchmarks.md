---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

Side-by-side runtime, SSR, cache, codegen, and TypeScript benchmarks comparing Flamme against Relay, Houdini, Fate, Apollo Client, and urql + Graphcache on the same GraphQL card workload.

<nav class="bench-links" aria-label="Benchmark sections">
<a href="#measurements">Timings</a> <a href="#direct-client-operations">Client</a> <a href="#http-applications">HTTP</a> <a href="#clean-builds">Builds</a> <a href="#server-rendering-and-hydration">SSR</a> <a href="#reactive-updates-and-optimistic-edits">Updates</a> <a href="#coding-agent-results">Agents</a> <a href="#feature-comparison">Features</a> <a href="#reproduce-the-comparison">Reproduce</a>
</nav>

## Measurements

::: note Methodology and scope caveats
- **Node-only execution:** Every timing below runs in Node with an in-process GraphQL server and Hono routes, excluding browser network latency and Vue, React, or Svelte DOM rendering.
- **Scalar-only fast path:** The card workload selects unconditional scalar fields (`id`, `title`), where Flamme uses its compiled `scalarKeys` fast path; nested selections, aliases, and field arguments fall back to general traversal.
- **Transport harness difference:** Apollo Client and Fate run through Fetch adapters, while Flamme, Relay, Houdini, and urql invoke the in-process GraphQL service directly.
- **Bundle size trade-off:** Runtime speed and built-in features (normalized cache, runtime masking, incremental delivery, transports) carry larger browser weight than minimal document-cache clients (`49.6 KB` gzip for Flamme `runtime`, `57.3 KB` with Vue, `66.0 KB` with router vs `19.3 KB` gzip for `urql + Graphcache` and `53.9 KB` for `Apollo Client`; see [Measured client bundle sizes](/parity#measured-client-bundle-sizes)).
:::

<div class="bench-chart" role="group" aria-label="Compare timings by workload">
<label><input type="radio" name="workload" checked>Client load</label>
<div class="bench-plot" role="group" aria-label="Client load">
<div class="bench-description">Mean time to load one card from a recorded GraphQL response into the client cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.845%"></span><span class="bench-range" style="left:9.354%;width:5.855%"></span></span><span class="bench-value"><b>45.62 µs</b><small>36.02–58.58</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.367%"></span><span class="bench-range" style="left:15.078%;width:6.255%"></span></span><span class="bench-value"><b>66.88 µs</b><small>58.07–82.16</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:19.622%"></span><span class="bench-range" style="left:19.220%;width:2.213%"></span></span><span class="bench-value"><b>75.57 µs</b><small>74.02–82.54</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.404%"></span><span class="bench-range" style="left:34.596%;width:5.239%"></span></span><span class="bench-value"><b>136.35 µs</b><small>133.24–153.42</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:50.778%"></span><span class="bench-range" style="left:45.519%;width:8.592%"></span></span><span class="bench-value"><b>195.56 µs</b><small>175.31–208.40</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:92.264%"></span><span class="bench-range" style="left:90.037%;width:9.963%"></span></span><span class="bench-value"><b>355.33 µs</b><small>346.76–385.13</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.029%"></span><span class="bench-range" style="left:7.219%;width:3.884%"></span></span><span class="bench-value"><b>34.57 µs</b><small>31.08–47.80</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.149%"></span><span class="bench-range" style="left:9.598%;width:7.414%"></span></span><span class="bench-value"><b>56.61 µs</b><small>41.32–73.24</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:19.184%"></span><span class="bench-range" style="left:16.081%;width:4.080%"></span></span><span class="bench-value"><b>82.59 µs</b><small>69.23–86.79</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.978%"></span><span class="bench-range" style="left:30.576%;width:4.360%"></span></span><span class="bench-value"><b>146.28 µs</b><small>131.63–150.40</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.273%"></span><span class="bench-range" style="left:44.930%;width:19.163%"></span></span><span class="bench-value"><b>220.74 µs</b><small>193.43–275.93</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.117%"></span><span class="bench-range" style="left:82.409%;width:17.591%"></span></span><span class="bench-value"><b>383.66 µs</b><small>354.78–430.51</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:6.041%"></span><span class="bench-range" style="left:5.372%;width:2.413%"></span></span><span class="bench-value"><b>1.74 µs</b><small>1.55–2.24</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:12.736%"></span><span class="bench-range" style="left:10.346%;width:7.383%"></span></span><span class="bench-value"><b>3.67 µs</b><small>2.98–5.11</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.366%"></span><span class="bench-range" style="left:12.804%;width:2.508%"></span></span><span class="bench-value"><b>3.85 µs</b><small>3.69–4.41</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.148%"></span><span class="bench-range" style="left:13.733%;width:0.784%"></span></span><span class="bench-value"><b>4.08 µs</b><small>3.96–4.18</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:18.911%"></span><span class="bench-range" style="left:17.148%;width:10.832%"></span></span><span class="bench-value"><b>5.45 µs</b><small>4.94–8.06</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.866%"></span><span class="bench-range" style="left:88.475%;width:11.525%"></span></span><span class="bench-value"><b>25.61 µs</b><small>25.50–28.82</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.613%"></span><span class="bench-range" style="left:10.677%;width:5.595%"></span></span><span class="bench-value"><b>59.01 ms</b><small>54.25–82.68</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.408%"></span><span class="bench-range" style="left:16.698%;width:2.942%"></span></span><span class="bench-value"><b>88.46 ms</b><small>84.85–99.80</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.994%"></span><span class="bench-range" style="left:22.155%;width:7.352%"></span></span><span class="bench-value"><b>121.93 ms</b><small>112.58–149.94</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:28.617%"></span><span class="bench-range" style="left:28.196%;width:0.666%"></span></span><span class="bench-value"><b>145.41 ms</b><small>143.28–146.66</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.574%"></span><span class="bench-range" style="left:33.827%;width:5.693%"></span></span><span class="bench-value"><b>185.85 ms</b><small>171.89–200.82</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:91.652%"></span><span class="bench-range" style="left:89.160%;width:10.840%"></span></span><span class="bench-value"><b>465.72 ms</b><small>453.06–508.14</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.977%"></span><span class="bench-range" style="left:30.888%;width:2.910%"></span></span><span class="bench-value"><b>1.22 ms</b><small>1.14–1.25</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.350%"></span><span class="bench-range" style="left:36.945%;width:5.452%"></span></span><span class="bench-value"><b>1.46 ms</b><small>1.37–1.57</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:41.097%"></span><span class="bench-range" style="left:39.475%;width:11.155%"></span></span><span class="bench-value"><b>1.52 ms</b><small>1.46–1.88</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.775%"></span><span class="bench-range" style="left:44.466%;width:3.520%"></span></span><span class="bench-value"><b>1.66 ms</b><small>1.65–1.78</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.946%"></span><span class="bench-range" style="left:43.400%;width:10.426%"></span></span><span class="bench-value"><b>1.74 ms</b><small>1.61–1.99</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.981%"></span><span class="bench-range" style="left:72.051%;width:27.949%"></span></span><span class="bench-value"><b>2.74 ms</b><small>2.67–3.70</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:29.958%"></span><span class="bench-range" style="left:29.397%;width:2.433%"></span></span><span class="bench-value"><b>12.48 ms</b><small>12.25–13.26</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.239%"></span><span class="bench-range" style="left:39.790%;width:1.922%"></span></span><span class="bench-value"><b>16.76 ms</b><small>16.58–17.38</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.929%"></span><span class="bench-range" style="left:37.863%;width:8.652%"></span></span><span class="bench-value"><b>17.05 ms</b><small>15.77–19.38</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.405%"></span><span class="bench-range" style="left:43.766%;width:4.042%"></span></span><span class="bench-value"><b>18.50 ms</b><small>18.23–19.92</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.520%"></span><span class="bench-range" style="left:43.209%;width:9.719%"></span></span><span class="bench-value"><b>19.38 ms</b><small>18.00–22.05</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:67.941%"></span><span class="bench-range" style="left:64.870%;width:35.130%"></span></span><span class="bench-value"><b>28.30 ms</b><small>27.02–41.66</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.085%"></span><span class="bench-range" style="left:31.540%;width:15.052%"></span></span><span class="bench-value"><b>9.0 µs</b><small>8.3–12.3</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:41.243%"></span><span class="bench-range" style="left:36.090%;width:8.970%"></span></span><span class="bench-value"><b>10.9 µs</b><small>9.5–11.9</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:45.410%"></span><span class="bench-range" style="left:41.671%;width:8.426%"></span></span><span class="bench-value"><b>12.0 µs</b><small>11.0–13.2</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.269%"></span><span class="bench-range" style="left:46.428%;width:5.566%"></span></span><span class="bench-value"><b>12.7 µs</b><small>12.2–13.7</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.465%"></span><span class="bench-range" style="left:55.023%;width:4.347%"></span></span><span class="bench-value"><b>14.9 µs</b><small>14.5–15.6</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:92.056%"></span><span class="bench-range" style="left:89.064%;width:10.936%"></span></span><span class="bench-value"><b>24.3 µs</b><small>23.5–26.4</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.282%"></span><span class="bench-range" style="left:8.911%;width:2.381%"></span></span><span class="bench-value"><b>47 ms</b><small>45–58</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.396%"></span><span class="bench-range" style="left:9.440%;width:2.476%"></span></span><span class="bench-value"><b>53 ms</b><small>48–61</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.763%"></span><span class="bench-range" style="left:43.761%;width:46.859%"></span></span><span class="bench-value"><b>264 ms</b><small>223–462</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:67.635%"></span><span class="bench-range" style="left:66.649%;width:1.999%"></span></span><span class="bench-value"><b>345 ms</b><small>340–350</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.197%"></span><span class="bench-range" style="left:87.752%;width:2.653%"></span></span><span class="bench-value"><b>455 ms</b><small>447–461</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:97.003%"></span><span class="bench-range" style="left:88.623%;width:11.377%"></span></span><span class="bench-value"><b>494 ms</b><small>452–510</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.781%"></span><span class="bench-range" style="left:52.569%;width:12.940%"></span></span><span class="bench-value"><b>517 ms</b><small>496–618</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.312%"></span><span class="bench-range" style="left:53.526%;width:24.076%"></span></span><span class="bench-value"><b>550 ms</b><small>505–732</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:66.608%"></span><span class="bench-range" style="left:65.293%;width:5.071%"></span></span><span class="bench-value"><b>628 ms</b><small>616–663</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:69.063%"></span><span class="bench-range" style="left:64.042%;width:8.449%"></span></span><span class="bench-value"><b>651 ms</b><small>604–683</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:69.633%"></span><span class="bench-range" style="left:67.416%;width:9.647%"></span></span><span class="bench-value"><b>657 ms</b><small>636–727</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.506%"></span><span class="bench-range" style="left:73.985%;width:26.015%"></span></span><span class="bench-value"><b>731 ms</b><small>698–943</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:72.182%"></span><span class="bench-range" style="left:65.864%;width:9.283%"></span></span><span class="bench-value"><b>609 ms</b><small>555–634</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.023%"></span><span class="bench-range" style="left:65.503%;width:10.498%"></span></span><span class="bench-value"><b>616 ms</b><small>552–641</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:74.577%"></span><span class="bench-range" style="left:74.026%;width:17.795%"></span></span><span class="bench-value"><b>629 ms</b><small>624–774</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:81.355%"></span><span class="bench-range" style="left:79.387%;width:16.527%"></span></span><span class="bench-value"><b>686 ms</b><small>669–809</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:84.945%"></span><span class="bench-range" style="left:79.164%;width:14.972%"></span></span><span class="bench-value"><b>716 ms</b><small>668–794</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.007%"></span><span class="bench-range" style="left:83.884%;width:16.116%"></span></span><span class="bench-value"><b>742 ms</b><small>707–843</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/c020e317/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/c020e317/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches at Flamme commit `c020e317` (matching the SSR and reactive lifecycle measurements below). Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">45.62<span role="tooltip" id="range-1">36.02–58.58</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">34.57<span role="tooltip" id="range-2">31.08–47.80</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.74<span role="tooltip" id="range-3">1.55–2.24</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">66.88<span role="tooltip" id="range-4">58.07–82.16</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">56.61<span role="tooltip" id="range-5">41.32–73.24</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">5.45<span role="tooltip" id="range-6">4.94–8.06</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">136.35<span role="tooltip" id="range-7">133.24–153.42</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">146.28<span role="tooltip" id="range-8">131.63–150.40</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.85<span role="tooltip" id="range-9">3.69–4.41</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">195.56<span role="tooltip" id="range-10">175.31–208.40</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">220.74<span role="tooltip" id="range-11">193.43–275.93</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.67<span role="tooltip" id="range-12">2.98–5.11</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">355.33<span role="tooltip" id="range-13">346.76–385.13</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">383.66<span role="tooltip" id="range-14">354.78–430.51</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">4.08<span role="tooltip" id="range-15">3.96–4.18</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">75.57<span role="tooltip" id="range-16">74.02–82.54</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">82.59<span role="tooltip" id="range-17">69.23–86.79</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">25.61<span role="tooltip" id="range-18">25.50–28.82</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.22<span role="tooltip" id="range-19">1.14–1.25</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">12.48<span role="tooltip" id="range-20">12.25–13.26</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.46<span role="tooltip" id="range-21">1.37–1.57</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">17.05<span role="tooltip" id="range-22">15.77–19.38</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.66<span role="tooltip" id="range-23">1.65–1.78</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">18.50<span role="tooltip" id="range-24">18.23–19.92</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.74<span role="tooltip" id="range-25">1.61–1.99</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">19.38<span role="tooltip" id="range-26">18.00–22.05</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.74<span role="tooltip" id="range-27">2.67–3.70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">28.30<span role="tooltip" id="range-28">27.02–41.66</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.52<span role="tooltip" id="range-29">1.46–1.88</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">16.76<span role="tooltip" id="range-30">16.58–17.38</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">267<span role="tooltip" id="range-31">262–274</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">260<span role="tooltip" id="range-32">244–283</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">40<span role="tooltip" id="range-33">38–47</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">376<span role="tooltip" id="range-34">347–420</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">335<span role="tooltip" id="range-35">307–381</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">48<span role="tooltip" id="range-36">48–63</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">397<span role="tooltip" id="range-37">388–451</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">432<span role="tooltip" id="range-38">409–476</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">50<span role="tooltip" id="range-39">47–56</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">433<span role="tooltip" id="range-40">406–481</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">416<span role="tooltip" id="range-41">375–480</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">45<span role="tooltip" id="range-42">41–59</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">607<span role="tooltip" id="range-43">581–816</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">653<span role="tooltip" id="range-44">582–1173</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">76<span role="tooltip" id="range-45">66–137</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">335<span role="tooltip" id="range-46">330–344</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">347<span role="tooltip" id="range-47">337–361</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">74<span role="tooltip" id="range-48">73–81</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">4.87<span role="tooltip" id="range-49">4.51–6.84</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">59.01<span role="tooltip" id="range-50">54.25–82.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.6<span role="tooltip" id="range-51">9.7–21.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">9.0<span role="tooltip" id="range-52">8.3–12.3</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.84<span role="tooltip" id="range-53">6.33–7.39</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">185.85<span role="tooltip" id="range-54">171.89–200.82</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">13.2<span role="tooltip" id="range-55">12.0–15.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">12.0<span role="tooltip" id="range-56">11.0–13.2</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.08<span role="tooltip" id="range-57">8.93–10.07</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">145.41<span role="tooltip" id="range-58">143.28–146.66</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">15.5<span role="tooltip" id="range-59">14.8–16.2</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">12.7<span role="tooltip" id="range-60">12.2–13.7</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.42<span role="tooltip" id="range-61">8.14–9.67</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">121.93<span role="tooltip" id="range-62">112.58–149.94</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">12.1<span role="tooltip" id="range-63">11.3–14.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">10.9<span role="tooltip" id="range-64">9.5–11.9</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">15.09<span role="tooltip" id="range-65">14.73–18.29</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">465.72<span role="tooltip" id="range-66">453.06–508.14</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">33.5<span role="tooltip" id="range-67">32.7–36.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">14.9<span role="tooltip" id="range-68">14.5–15.6</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">6.89<span role="tooltip" id="range-69">6.77–8.26</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">88.46<span role="tooltip" id="range-70">84.85–99.80</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">26.7<span role="tooltip" id="range-71">25.7–33.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">24.3<span role="tooltip" id="range-72">23.5–26.4</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.21<span role="tooltip" id="range-73">0.17–1.43</span></span> | 8,321 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.59<span role="tooltip" id="range-74">0.52–2.36</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.31<span role="tooltip" id="range-75">0.27–1.18</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.81<span role="tooltip" id="range-76">0.72–3.64</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.35<span role="tooltip" id="range-77">0.30–1.18</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">7.36<span role="tooltip" id="range-78">6.14–10.44</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.68<span role="tooltip" id="range-79">0.57–1.62</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">1.96<span role="tooltip" id="range-80">1.60–4.41</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.64<span role="tooltip" id="range-81">1.41–2.94</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.72<span role="tooltip" id="range-82">3.71–7.20</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.33<span role="tooltip" id="range-83">1.21–2.58</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.03<span role="tooltip" id="range-84">2.79–4.69</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,629 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.25<span role="tooltip" id="range-85">0.22–1.34</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.50<span role="tooltip" id="range-86">0.44–1.52</span></span> ms to restore. Compact JSON used 8,321 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.17<span role="tooltip" id="range-87">0.16–0.96</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.50<span role="tooltip" id="range-88">0.47–2.03</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">239<span role="tooltip" id="range-89">192–1156</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">71<span role="tooltip" id="range-90">57–184</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">264<span role="tooltip" id="range-91">230–1008</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">356<span role="tooltip" id="range-92">320–1958</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">316<span role="tooltip" id="range-93">257–1325</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">83<span role="tooltip" id="range-94">69–286</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">325<span role="tooltip" id="range-95">285–905</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">401<span role="tooltip" id="range-96">355–1789</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">470<span role="tooltip" id="range-97">375–802</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">129<span role="tooltip" id="range-98">105–1382</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">499<span role="tooltip" id="range-99">419–1850</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">535<span role="tooltip" id="range-100">461–1924</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">424<span role="tooltip" id="range-101">353–842</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">143<span role="tooltip" id="range-102">106–1596</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">379<span role="tooltip" id="range-103">313–1897</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">473<span role="tooltip" id="range-104">414–1647</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1411<span role="tooltip" id="range-105">1257–2843</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">648<span role="tooltip" id="range-106">529–3598</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1608<span role="tooltip" id="range-107">1345–4566</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1657<span role="tooltip" id="range-108">1377–4634</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">378<span role="tooltip" id="range-109">317–811</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">111<span role="tooltip" id="range-110">92–200</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">377<span role="tooltip" id="range-111">327–1666</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">494<span role="tooltip" id="range-112">429–1209</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at c020e317.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 5.9.3 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>c020e317</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">47<span role="tooltip" id="range-113">45–58</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">517<span role="tooltip" id="range-114">496–618</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">616<span role="tooltip" id="range-115">552–641</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">53<span role="tooltip" id="range-116">48–61</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">550<span role="tooltip" id="range-117">505–732</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">609<span role="tooltip" id="range-118">555–634</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">455<span role="tooltip" id="range-119">447–461</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">731<span role="tooltip" id="range-120">698–943</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">742<span role="tooltip" id="range-121">707–843</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">264<span role="tooltip" id="range-122">223–462</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">651<span role="tooltip" id="range-123">604–683</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">629<span role="tooltip" id="range-124">624–774</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">494<span role="tooltip" id="range-125">452–510</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">628<span role="tooltip" id="range-126">616–663</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">716<span role="tooltip" id="range-127">668–794</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">345<span role="tooltip" id="range-128">340–350</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">657<span role="tooltip" id="range-129">636–727</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">686<span role="tooltip" id="range-130">669–809</span></span> |

</div>

### Coding-agent results

These archived runs were captured in an earlier coding-agent cohort (Flamme `107a7d1`) against the same competitor package versions and gave each agent one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 2.52 to 4.14. In separate CPU profiles of the first two workloads, graphql-js accounted for 26–42% of samples across the shared server and clients.

The timing run used Flamme at c020e317, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

## How the comparison works

Each stack implements the same card-management workload against an identical in-process GraphQL schema and Hono server:

- **Two cards:** Load two records, rename one, and reread both from cache.
- **Repeated edits:** Load 32 records into one client, rename four of them twice each, verify every write immediately, and reread all 32. Any stale title, unintended neighbor change, or extra network request on a cache hit fails the run.
- **Warm server:** Run the edit workflow across 32 and 1,000 cards while the server reuses validated GraphQL documents and each client builds its cache from scratch.
- **Sustained reads:** Sweep all 1,000 cached cards twelve times in a row. Flamme reads its compiled fragment directly by card id; Fate reads the card view by reference.

During clean generation, Flamme runs `flamme generate --config flamme.config.json`. The compiler inlines eligible leaf fragments on the wire to reduce GraphQL parsing and validation cost while keeping masked fragment reads on the client. For selections made entirely of unconditional scalar fields keyed by their own names, Flamme emits fixed cache-key lists for fast reads and writes; nested selections, aliases, and field arguments fall back to general traversal.

Every HTTP benchmark creates a fresh client per journey and awaits each request, measuring client creation, routing, GraphQL execution, serialization, and correctness checks together. Apollo and Fate use Fetch adapters; the other clients invoke the GraphQL service directly. Numbers measure single-user server/client overhead and exclude browser rendering and network latency.

In the coding-agent evaluation, each model starts from a configured starter app and has five minutes to add `title` to the fragment/view, bind the URL parameter to the query, and select the updated fields in the mutation. Submitted patches are replayed in a clean copy. Runtime timings always use the reference apps so agent mistakes cannot skew performance numbers.

## Feature comparison

The benchmark routes exercise only a slice of each client's capabilities. The table below compares the APIs you rely on as an application grows. See [Comparison with other clients](/parity) for full details, Vue incumbents, and measured bundle sizes at the same benchmarked package versions.

<div class="benchmark-table" role="region" aria-label="Application features by stack" tabindex="0">

| Stack | Declaring and reading card data | Paging through cards | Updating before the server replies |
| --- | --- | --- | --- |
| **Flamme**<small data-version="flamme">c020e317</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

GraphQL Code Generator and gql.tada generate document types only; [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply the transport and normalized cache in those rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) compiles views into GraphQL operations from a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">c020e317</small> |
| --- | --- |
| Load a card and its surrounding layout | The [route compiler](/routing#what-a-navigation-issues) binds URL parameters and combines compatible page and layout documents into one request. Conflicts fall back to separate loaders. |
| Show a thumbnail and a large image on the same card | Bind the [same fragment twice](/fragments#fragment-arguments) with different arguments. Each alias keeps its own typed reference and cache subscription. |
| Insert a card while its server ID is pending | [Optimistic keys](/directives#optimistickey) let the cache replace the temporary ID in records, links and lists when the response arrives. |
| Render the title before a slow activity feed | [Incremental delivery](/directives#defer) merges deferred fields and streamed items into the cache. During [server rendering](/ssr#defer-during-ssr), route loaders settle on the first payload while `useAwaitedQuery` waits for all patches. |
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

The `submissions` task replays archived agent edits offline. Both `measure` and `lifecycle` print the path to a fresh JSON timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek (or append `-- --muse` for Muse Code). Use the source links under [Measurements](#measurements) to inspect the exact harness revision. To regenerate this page from new timing files, run `pnpm exec moon run client-benchmark:report -- --performance "$TIMING_FILE" --lifecycle "$LIFECYCLE_FILE"`, then verify with `pnpm exec moon run client-benchmark:check-report`.
