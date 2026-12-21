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
- **Bundle size trade-off:** Client bundle size is measured directly on the same adapter below ([Client bundle size](#client-bundle-size)). Built-in features (normalized cache, runtime masking, incremental delivery, compact hydration) make Flamme larger than minimal document-cache clients (`urql + Graphcache`, `Houdini`) and smaller than `Relay`, `Apollo Client`, and `Fate`.
:::

<div class="bench-chart" role="group" aria-label="Compare timings by workload">
<label><input type="radio" name="workload" checked>Client load</label>
<div class="bench-plot" role="group" aria-label="Client load">
<div class="bench-description">Mean time to load one card from a recorded GraphQL response into the client cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.932%"></span><span class="bench-range" style="left:9.408%;width:1.610%"></span></span><span class="bench-value"><b>46.33 µs</b><small>43.88–51.39</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.791%"></span><span class="bench-range" style="left:12.433%;width:5.881%"></span></span><span class="bench-value"><b>68.99 µs</b><small>58.00–85.43</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.999%"></span><span class="bench-range" style="left:16.818%;width:3.775%"></span></span><span class="bench-value"><b>83.96 µs</b><small>78.45–96.06</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:31.507%"></span><span class="bench-range" style="left:29.303%;width:3.450%"></span></span><span class="bench-value"><b>146.97 µs</b><small>136.69–152.78</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.119%"></span><span class="bench-range" style="left:39.577%;width:32.803%"></span></span><span class="bench-value"><b>196.47 µs</b><small>184.61–337.62</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:80.519%"></span><span class="bench-range" style="left:79.126%;width:20.874%"></span></span><span class="bench-value"><b>375.59 µs</b><small>369.09–466.46</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.308%"></span><span class="bench-range" style="left:7.460%;width:3.683%"></span></span><span class="bench-value"><b>47.73 µs</b><small>42.86–64.03</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.999%"></span><span class="bench-range" style="left:7.173%;width:3.964%"></span></span><span class="bench-value"><b>51.71 µs</b><small>41.21–63.99</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.736%"></span><span class="bench-range" style="left:12.451%;width:3.204%"></span></span><span class="bench-value"><b>78.93 µs</b><small>71.54–89.94</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.286%"></span><span class="bench-range" style="left:28.943%;width:7.803%"></span></span><span class="bench-value"><b>191.25 µs</b><small>166.30–211.13</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.280%"></span><span class="bench-range" style="left:36.092%;width:25.453%"></span></span><span class="bench-value"><b>231.44 µs</b><small>207.37–353.61</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:78.099%"></span><span class="bench-range" style="left:71.813%;width:28.187%"></span></span><span class="bench-value"><b>448.73 µs</b><small>412.61–574.57</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.119%"></span><span class="bench-range" style="left:4.886%;width:0.696%"></span></span><span class="bench-value"><b>2.02 µs</b><small>1.93–2.20</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.332%"></span><span class="bench-range" style="left:9.158%;width:1.178%"></span></span><span class="bench-value"><b>3.68 µs</b><small>3.61–4.08</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.495%"></span><span class="bench-range" style="left:7.830%;width:12.601%"></span></span><span class="bench-value"><b>3.74 µs</b><small>3.09–8.06</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.841%"></span><span class="bench-range" style="left:10.579%;width:3.073%"></span></span><span class="bench-value"><b>4.28 µs</b><small>4.17–5.38</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.024%"></span><span class="bench-range" style="left:12.401%;width:20.099%"></span></span><span class="bench-value"><b>5.53 µs</b><small>4.89–12.82</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:76.395%"></span><span class="bench-range" style="left:66.266%;width:33.734%"></span></span><span class="bench-value"><b>30.13 µs</b><small>26.13–39.44</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.405%"></span><span class="bench-range" style="left:9.995%;width:2.850%"></span></span><span class="bench-value"><b>62.94 ms</b><small>55.16–70.89</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:19.145%"></span><span class="bench-range" style="left:17.047%;width:3.782%"></span></span><span class="bench-value"><b>105.65 ms</b><small>94.07–114.94</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:24.541%"></span><span class="bench-range" style="left:23.433%;width:10.498%"></span></span><span class="bench-value"><b>135.43 ms</b><small>129.31–187.25</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:29.361%"></span><span class="bench-range" style="left:27.741%;width:5.942%"></span></span><span class="bench-value"><b>162.03 ms</b><small>153.09–185.88</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.592%"></span><span class="bench-range" style="left:33.555%;width:4.331%"></span></span><span class="bench-value"><b>196.41 ms</b><small>185.17–209.07</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.131%"></span><span class="bench-range" style="left:88.706%;width:11.294%"></span></span><span class="bench-value"><b>530.50 ms</b><small>489.52–551.85</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:41.933%"></span><span class="bench-range" style="left:37.300%;width:9.975%"></span></span><span class="bench-value"><b>1.31 ms</b><small>1.16–1.48</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.335%"></span><span class="bench-range" style="left:45.617%;width:5.261%"></span></span><span class="bench-value"><b>1.48 ms</b><small>1.42–1.59</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:52.457%"></span><span class="bench-range" style="left:48.702%;width:16.428%"></span></span><span class="bench-value"><b>1.64 ms</b><small>1.52–2.03</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.541%"></span><span class="bench-range" style="left:53.562%;width:7.049%"></span></span><span class="bench-value"><b>1.76 ms</b><small>1.67–1.89</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.572%"></span><span class="bench-range" style="left:55.172%;width:8.459%"></span></span><span class="bench-value"><b>1.83 ms</b><small>1.72–1.99</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:92.431%"></span><span class="bench-range" style="left:92.193%;width:7.807%"></span></span><span class="bench-value"><b>2.88 ms</b><small>2.88–3.12</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.982%"></span><span class="bench-range" style="left:34.912%;width:8.008%"></span></span><span class="bench-value"><b>13.11 ms</b><small>12.38–15.22</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:45.917%"></span><span class="bench-range" style="left:44.415%;width:2.827%"></span></span><span class="bench-value"><b>16.28 ms</b><small>15.75–16.75</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.530%"></span><span class="bench-range" style="left:47.087%;width:36.232%"></span></span><span class="bench-value"><b>18.27 ms</b><small>16.69–29.54</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.239%"></span><span class="bench-range" style="left:53.602%;width:7.426%"></span></span><span class="bench-value"><b>19.58 ms</b><small>19.00–21.64</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.382%"></span><span class="bench-range" style="left:52.693%;width:12.313%"></span></span><span class="bench-value"><b>19.64 ms</b><small>18.68–23.05</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:87.503%"></span><span class="bench-range" style="left:83.863%;width:16.137%"></span></span><span class="bench-value"><b>31.02 ms</b><small>29.73–35.45</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:27.863%"></span><span class="bench-range" style="left:25.865%;width:5.437%"></span></span><span class="bench-value"><b>9.5 µs</b><small>8.9–10.7</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.402%"></span><span class="bench-range" style="left:32.431%;width:7.649%"></span></span><span class="bench-value"><b>11.4 µs</b><small>11.1–13.7</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.347%"></span><span class="bench-range" style="left:35.103%;width:4.181%"></span></span><span class="bench-value"><b>12.5 µs</b><small>12.0–13.5</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.405%"></span><span class="bench-range" style="left:38.475%;width:4.480%"></span></span><span class="bench-value"><b>13.8 µs</b><small>13.2–14.7</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.606%"></span><span class="bench-range" style="left:46.322%;width:6.577%"></span></span><span class="bench-value"><b>16.7 µs</b><small>15.9–18.1</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:79.004%"></span><span class="bench-range" style="left:74.238%;width:25.762%"></span></span><span class="bench-value"><b>27.1 µs</b><small>25.4–34.3</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.490%"></span><span class="bench-range" style="left:7.511%;width:7.047%"></span></span><span class="bench-value"><b>55 ms</b><small>43–84</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.759%"></span><span class="bench-range" style="left:9.148%;width:1.636%"></span></span><span class="bench-value"><b>56 ms</b><small>53–62</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:20.886%"></span><span class="bench-range" style="left:20.236%;width:3.125%"></span></span><span class="bench-value"><b>120 ms</b><small>116–134</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.578%"></span><span class="bench-range" style="left:41.596%;width:3.006%"></span></span><span class="bench-value"><b>251 ms</b><small>239–256</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:83.210%"></span><span class="bench-range" style="left:77.424%;width:8.698%"></span></span><span class="bench-value"><b>478 ms</b><small>445–495</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.615%"></span><span class="bench-range" style="left:81.555%;width:18.445%"></span></span><span class="bench-value"><b>509 ms</b><small>469–575</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:61.123%"></span><span class="bench-range" style="left:54.536%;width:14.908%"></span></span><span class="bench-value"><b>94 ms</b><small>84–106</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:62.268%"></span><span class="bench-range" style="left:58.179%;width:12.561%"></span></span><span class="bench-value"><b>95 ms</b><small>89–108</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:70.672%"></span><span class="bench-range" style="left:65.770%;width:30.566%"></span></span><span class="bench-value"><b>108 ms</b><small>101–148</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:71.473%"></span><span class="bench-range" style="left:63.301%;width:23.020%"></span></span><span class="bench-value"><b>110 ms</b><small>97–132</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:72.899%"></span><span class="bench-range" style="left:68.088%;width:15.544%"></span></span><span class="bench-value"><b>112 ms</b><small>104–128</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.328%"></span><span class="bench-range" style="left:66.789%;width:33.211%"></span></span><span class="bench-value"><b>112 ms</b><small>102–153</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:66.026%"></span><span class="bench-range" style="left:62.867%;width:10.373%"></span></span><span class="bench-value"><b>98 ms</b><small>93–108</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:68.415%"></span><span class="bench-range" style="left:65.249%;width:21.479%"></span></span><span class="bench-value"><b>101 ms</b><small>97–128</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.506%"></span><span class="bench-range" style="left:71.290%;width:14.233%"></span></span><span class="bench-value"><b>109 ms</b><small>106–127</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:75.968%"></span><span class="bench-range" style="left:72.589%;width:12.546%"></span></span><span class="bench-value"><b>112 ms</b><small>107–126</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.295%"></span><span class="bench-range" style="left:69.495%;width:30.505%"></span></span><span class="bench-value"><b>114 ms</b><small>103–148</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.625%"></span><span class="bench-range" style="left:73.063%;width:9.324%"></span></span><span class="bench-value"><b>115 ms</b><small>108–122</small></span></div>
</div>
<label><input type="radio" name="workload">Bundle (gz)</label>
<div class="bench-plot" role="group" aria-label="Client bundle size (gzip)">
<div class="bench-description">Tree-shaken, minified browser ESM bundle of each client adapter (level-9 gzip).</div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:29.290%"></span></span><span class="bench-value"><b>21.9 kB</b><small>78.6 kB min</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:31.643%"></span></span><span class="bench-value"><b>23.6 kB</b><small>89.5 kB min</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.549%"></span></span><span class="bench-value"><b>43.7 kB</b><small>175.6 kB min</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:74.599%"></span></span><span class="bench-value"><b>55.7 kB</b><small>243.1 kB min</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:80.587%"></span></span><span class="bench-value"><b>60.2 kB</b><small>250.0 kB min</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:100.000%"></span></span><span class="bench-value"><b>74.7 kB</b><small>284.6 kB min</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/d1728b2f/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/d1728b2f/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches at Flamme commit `d1728b2f` (matching the SSR and reactive lifecycle measurements below). Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">46.33<span role="tooltip" id="range-1">43.88–51.39</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">51.71<span role="tooltip" id="range-2">41.21–63.99</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">2.02<span role="tooltip" id="range-3">1.93–2.20</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">68.99<span role="tooltip" id="range-4">58.00–85.43</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">47.73<span role="tooltip" id="range-5">42.86–64.03</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">5.53<span role="tooltip" id="range-6">4.89–12.82</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">146.97<span role="tooltip" id="range-7">136.69–152.78</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">191.25<span role="tooltip" id="range-8">166.30–211.13</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.68<span role="tooltip" id="range-9">3.61–4.08</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">196.47<span role="tooltip" id="range-10">184.61–337.62</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">231.44<span role="tooltip" id="range-11">207.37–353.61</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.74<span role="tooltip" id="range-12">3.09–8.06</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">375.59<span role="tooltip" id="range-13">369.09–466.46</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">448.73<span role="tooltip" id="range-14">412.61–574.57</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">4.28<span role="tooltip" id="range-15">4.17–5.38</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">83.96<span role="tooltip" id="range-16">78.45–96.06</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">78.93<span role="tooltip" id="range-17">71.54–89.94</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">30.13<span role="tooltip" id="range-18">26.13–39.44</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.31<span role="tooltip" id="range-19">1.16–1.48</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">13.11<span role="tooltip" id="range-20">12.38–15.22</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.48<span role="tooltip" id="range-21">1.42–1.59</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">16.28<span role="tooltip" id="range-22">15.75–16.75</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.76<span role="tooltip" id="range-23">1.67–1.89</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">19.58<span role="tooltip" id="range-24">19.00–21.64</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.83<span role="tooltip" id="range-25">1.72–1.99</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">19.64<span role="tooltip" id="range-26">18.68–23.05</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.88<span role="tooltip" id="range-27">2.88–3.12</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">31.02<span role="tooltip" id="range-28">29.73–35.45</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.64<span role="tooltip" id="range-29">1.52–2.03</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">18.27<span role="tooltip" id="range-30">16.69–29.54</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">279<span role="tooltip" id="range-31">264–319</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">265<span role="tooltip" id="range-32">248–316</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">43<span role="tooltip" id="range-33">40–51</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">357<span role="tooltip" id="range-34">347–366</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">322<span role="tooltip" id="range-35">309–327</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">47<span role="tooltip" id="range-36">46–53</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">431<span role="tooltip" id="range-37">417–473</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">422<span role="tooltip" id="range-38">409–486</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">49<span role="tooltip" id="range-39">46–58</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">439<span role="tooltip" id="range-40">418–516</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">424<span role="tooltip" id="range-41">392–516</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">46<span role="tooltip" id="range-42">43–61</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">671<span role="tooltip" id="range-43">652–788</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">708<span role="tooltip" id="range-44">657–798</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">83<span role="tooltip" id="range-45">79–109</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">365<span role="tooltip" id="range-46">329–580</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">372<span role="tooltip" id="range-47">336–596</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">80<span role="tooltip" id="range-48">78–140</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">5.05<span role="tooltip" id="range-49">4.74–5.62</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">62.94<span role="tooltip" id="range-50">55.16–70.89</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">11.5<span role="tooltip" id="range-51">10.3–16.6</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">9.5<span role="tooltip" id="range-52">8.9–10.7</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.85<span role="tooltip" id="range-53">6.50–8.67</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">196.41<span role="tooltip" id="range-54">185.17–209.07</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">14.4<span role="tooltip" id="range-55">13.3–16.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">12.5<span role="tooltip" id="range-56">12.0–13.5</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">10.14<span role="tooltip" id="range-57">9.50–11.75</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">162.03<span role="tooltip" id="range-58">153.09–185.88</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">17.4<span role="tooltip" id="range-59">16.9–19.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">13.8<span role="tooltip" id="range-60">13.2–14.7</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">9.17<span role="tooltip" id="range-61">8.39–11.42</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">135.43<span role="tooltip" id="range-62">129.31–187.25</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">13.2<span role="tooltip" id="range-63">12.4–23.1</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">11.4<span role="tooltip" id="range-64">11.1–13.7</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">16.16<span role="tooltip" id="range-65">15.36–19.64</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">530.50<span role="tooltip" id="range-66">489.52–551.85</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">37.7<span role="tooltip" id="range-67">36.0–47.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">16.7<span role="tooltip" id="range-68">15.9–18.1</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">7.49<span role="tooltip" id="range-69">7.30–10.09</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">105.65<span role="tooltip" id="range-70">94.07–114.94</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">33.1<span role="tooltip" id="range-71">28.0–39.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">27.1<span role="tooltip" id="range-72">25.4–34.3</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.24<span role="tooltip" id="range-73">0.20–0.37</span></span> | 8,321 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.65<span role="tooltip" id="range-74">0.55–1.65</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.35<span role="tooltip" id="range-75">0.32–1.43</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.91<span role="tooltip" id="range-76">0.79–2.35</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.39<span role="tooltip" id="range-77">0.33–1.54</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">7.97<span role="tooltip" id="range-78">6.48–9.71</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.73<span role="tooltip" id="range-79">0.62–2.39</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.34<span role="tooltip" id="range-80">1.72–5.41</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.86<span role="tooltip" id="range-81">1.68–3.18</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.74<span role="tooltip" id="range-82">3.84–8.00</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.49<span role="tooltip" id="range-83">1.31–2.68</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.36<span role="tooltip" id="range-84">2.95–5.36</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,629 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.30<span role="tooltip" id="range-85">0.27–1.89</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.55<span role="tooltip" id="range-86">0.50–1.83</span></span> ms to restore. Compact JSON used 8,321 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.21<span role="tooltip" id="range-87">0.19–0.30</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.58<span role="tooltip" id="range-88">0.53–2.09</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">271<span role="tooltip" id="range-89">213–634</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">75<span role="tooltip" id="range-90">57–250</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">294<span role="tooltip" id="range-91">234–677</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">404<span role="tooltip" id="range-92">340–1450</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">332<span role="tooltip" id="range-93">272–761</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">95<span role="tooltip" id="range-94">81–369</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">372<span role="tooltip" id="range-95">324–882</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">458<span role="tooltip" id="range-96">400–2070</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">587<span role="tooltip" id="range-97">456–2242</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">144<span role="tooltip" id="range-98">114–249</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">576<span role="tooltip" id="range-99">474–915</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">613<span role="tooltip" id="range-100">532–3448</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">543<span role="tooltip" id="range-101">374–1550</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">173<span role="tooltip" id="range-102">132–1014</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">481<span role="tooltip" id="range-103">364–1594</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">556<span role="tooltip" id="range-104">462–1174</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1787<span role="tooltip" id="range-105">1519–4324</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">783<span role="tooltip" id="range-106">608–2300</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1930<span role="tooltip" id="range-107">1520–3914</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1910<span role="tooltip" id="range-108">1453–3437</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">509<span role="tooltip" id="range-109">392–1724</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">127<span role="tooltip" id="range-110">103–227</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">501<span role="tooltip" id="range-111">379–1703</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">606<span role="tooltip" id="range-112">467–837</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at d1728b2f.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 7.1.2 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">55<span role="tooltip" id="range-113">43–84</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">95<span role="tooltip" id="range-114">89–108</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">98<span role="tooltip" id="range-115">93–108</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">56<span role="tooltip" id="range-116">53–62</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">94<span role="tooltip" id="range-117">84–106</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">101<span role="tooltip" id="range-118">97–128</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">478<span role="tooltip" id="range-119">445–495</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">112<span role="tooltip" id="range-120">104–128</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">115<span role="tooltip" id="range-121">108–122</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">251<span role="tooltip" id="range-122">239–256</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">110<span role="tooltip" id="range-123">97–132</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">109<span role="tooltip" id="range-124">106–127</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">509<span role="tooltip" id="range-125">469–575</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">108<span role="tooltip" id="range-126">101–148</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">114<span role="tooltip" id="range-127">103–148</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">120<span role="tooltip" id="range-128">116–134</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">112<span role="tooltip" id="range-129">102–153</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">112<span role="tooltip" id="range-130">107–126</span></span> |

</div>

### Client bundle size

Each stack’s `adapter.ts` (including its generated documents, normalized cache, subscriptions, optimistic rollback, and SSR snapshot helpers, with Hono and the GraphQL server excluded) is bundled for the browser (`es2022`, `NODE_ENV=production`, tree-shaken and minified via Vite/Rolldown) and compressed with level-9 gzip.

<div class="benchmark-table" role="region" aria-label="Client bundle size" tabindex="0">

| Stack | Minified (kB) | Gzip (kB) | Minified (bytes) | Gzip (bytes) |
| --- | --- | --- | --- | --- |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | 78.6 | 21.9 | 80,493 | 22,406 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | 89.5 | 23.6 | 91,643 | 24,206 |
| <span data-stack="flamme">Flamme<small>d1728b2f</small></span> | 175.6 | 43.7 | 179,831 | 44,788 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | 243.1 | 55.7 | 248,886 | 57,066 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | 250.0 | 60.2 | 255,984 | 61,647 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | 284.6 | 74.7 | 291,456 | 76,497 |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 4.84 to 5.08. In separate CPU profiles of the first two workloads, graphql-js accounted for 19–43% of samples across the shared server and clients.

The timing run used Flamme at d1728b2f, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| **Flamme**<small data-version="flamme">d1728b2f</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

GraphQL Code Generator and gql.tada generate document types only; [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply the transport and normalized cache in those rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) compiles views into GraphQL operations from a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">d1728b2f</small> |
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
