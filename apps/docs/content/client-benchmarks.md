---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

<nav class="bench-links" aria-label="Benchmark sections">
<a href="#measurements">Timings</a> <a href="#direct-client-operations">Client</a> <a href="#http-applications">HTTP</a> <a href="#clean-builds">Builds</a> <a href="#server-rendering-and-hydration">SSR</a> <a href="#reactive-updates-and-optimistic-edits">Updates</a> <a href="#coding-agent-results">Agents</a> <a href="#feature-comparison">Features</a> <a href="#reproduce-the-comparison">Reproduce</a>
</nav>

## Measurements

<div class="bench-chart" role="group" aria-label="Compare timings by workload">
<label><input type="radio" name="workload" checked>Client load</label>
<div class="bench-plot" role="group" aria-label="Client load">
<div class="bench-description">Mean time to load one card from a recorded GraphQL response into the client cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:6.117%"></span><span class="bench-range" style="left:5.993%;width:0.216%"></span></span><span class="bench-value"><b>47.96 µs</b><small>46.98–48.68</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:7.237%"></span><span class="bench-range" style="left:7.022%;width:8.236%"></span></span><span class="bench-value"><b>56.74 µs</b><small>55.05–119.61</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.240%"></span><span class="bench-range" style="left:9.465%;width:4.115%"></span></span><span class="bench-value"><b>80.28 µs</b><small>74.20–106.47</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:19.836%"></span><span class="bench-range" style="left:17.467%;width:6.660%"></span></span><span class="bench-value"><b>155.51 µs</b><small>136.94–189.15</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.949%"></span><span class="bench-range" style="left:22.436%;width:5.076%"></span></span><span class="bench-value"><b>187.75 µs</b><small>175.89–215.69</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.277%"></span><span class="bench-range" style="left:43.670%;width:56.330%"></span></span><span class="bench-value"><b>362.80 µs</b><small>342.36–783.98</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.266%"></span><span class="bench-range" style="left:3.044%;width:2.671%"></span></span><span class="bench-value"><b>42.95 µs</b><small>40.03–75.16</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.733%"></span><span class="bench-range" style="left:5.436%;width:1.244%"></span></span><span class="bench-value"><b>75.38 µs</b><small>71.48–87.84</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.803%"></span><span class="bench-range" style="left:5.220%;width:1.137%"></span></span><span class="bench-value"><b>76.31 µs</b><small>68.64–83.59</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.375%"></span><span class="bench-range" style="left:12.447%;width:3.411%"></span></span><span class="bench-value"><b>189.02 µs</b><small>163.68–208.53</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.687%"></span><span class="bench-range" style="left:14.452%;width:4.490%"></span></span><span class="bench-value"><b>206.27 µs</b><small>190.03–249.06</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.741%"></span><span class="bench-range" style="left:26.906%;width:73.094%"></span></span><span class="bench-value"><b>456.82 µs</b><small>353.80–1314.92</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.400%"></span><span class="bench-range" style="left:3.134%;width:0.952%"></span></span><span class="bench-value"><b>1.74 µs</b><small>1.60–2.09</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:6.378%"></span><span class="bench-range" style="left:5.734%;width:1.917%"></span></span><span class="bench-value"><b>3.26 µs</b><small>2.93–3.91</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.665%"></span><span class="bench-range" style="left:7.458%;width:21.891%"></span></span><span class="bench-value"><b>4.43 µs</b><small>3.81–15.01</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.594%"></span><span class="bench-range" style="left:9.154%;width:6.369%"></span></span><span class="bench-value"><b>4.91 µs</b><small>4.68–7.94</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.409%"></span><span class="bench-range" style="left:6.970%;width:21.234%"></span></span><span class="bench-value"><b>5.32 µs</b><small>3.56–14.42</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:57.493%"></span><span class="bench-range" style="left:47.606%;width:52.394%"></span></span><span class="bench-value"><b>29.40 µs</b><small>24.34–51.13</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.317%"></span><span class="bench-range" style="left:9.063%;width:0.464%"></span></span><span class="bench-value"><b>58.61 ms</b><small>57.01–59.93</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.254%"></span><span class="bench-range" style="left:13.533%;width:3.268%"></span></span><span class="bench-value"><b>89.67 ms</b><small>85.13–105.69</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:18.655%"></span><span class="bench-range" style="left:17.712%;width:5.712%"></span></span><span class="bench-value"><b>117.35 ms</b><small>111.42–147.35</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.128%"></span><span class="bench-range" style="left:22.310%;width:1.933%"></span></span><span class="bench-value"><b>145.49 ms</b><small>140.34–152.50</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:28.838%"></span><span class="bench-range" style="left:28.294%;width:3.254%"></span></span><span class="bench-value"><b>181.40 ms</b><small>177.98–198.45</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.956%"></span><span class="bench-range" style="left:71.776%;width:28.224%"></span></span><span class="bench-value"><b>490.38 ms</b><small>451.50–629.05</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.779%"></span><span class="bench-range" style="left:42.215%;width:3.838%"></span></span><span class="bench-value"><b>1.21 ms</b><small>1.20–1.30</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.827%"></span><span class="bench-range" style="left:48.251%;width:3.535%"></span></span><span class="bench-value"><b>1.41 ms</b><small>1.37–1.47</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.103%"></span><span class="bench-range" style="left:50.801%;width:10.249%"></span></span><span class="bench-value"><b>1.50 ms</b><small>1.44–1.73</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:60.982%"></span><span class="bench-range" style="left:59.872%;width:5.060%"></span></span><span class="bench-value"><b>1.73 ms</b><small>1.70–1.84</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:61.324%"></span><span class="bench-range" style="left:58.639%;width:8.270%"></span></span><span class="bench-value"><b>1.74 ms</b><small>1.66–1.90</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:97.780%"></span><span class="bench-range" style="left:96.322%;width:3.678%"></span></span><span class="bench-value"><b>2.77 ms</b><small>2.73–2.83</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.870%"></span><span class="bench-range" style="left:43.745%;width:8.057%"></span></span><span class="bench-value"><b>13.21 ms</b><small>12.88–15.26</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.252%"></span><span class="bench-range" style="left:53.813%;width:4.548%"></span></span><span class="bench-value"><b>15.98 ms</b><small>15.85–17.19</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.976%"></span><span class="bench-range" style="left:54.694%;width:5.900%"></span></span><span class="bench-value"><b>16.48 ms</b><small>16.11–17.84</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:64.179%"></span><span class="bench-range" style="left:59.664%;width:12.142%"></span></span><span class="bench-value"><b>18.90 ms</b><small>17.57–21.15</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:64.772%"></span><span class="bench-range" style="left:63.332%;width:9.738%"></span></span><span class="bench-value"><b>19.08 ms</b><small>18.65–21.52</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.194%"></span><span class="bench-range" style="left:90.932%;width:9.068%"></span></span><span class="bench-value"><b>28.33 ms</b><small>26.78–29.45</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.360%"></span><span class="bench-range" style="left:33.629%;width:2.987%"></span></span><span class="bench-value"><b>9.4 µs</b><small>8.9–9.7</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:41.999%"></span><span class="bench-range" style="left:37.499%;width:6.946%"></span></span><span class="bench-value"><b>11.1 µs</b><small>9.9–11.8</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.762%"></span><span class="bench-range" style="left:43.111%;width:9.497%"></span></span><span class="bench-value"><b>11.9 µs</b><small>11.4–14.0</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.001%"></span><span class="bench-range" style="left:47.226%;width:8.789%"></span></span><span class="bench-value"><b>13.0 µs</b><small>12.5–14.9</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:59.873%"></span><span class="bench-range" style="left:54.401%;width:12.131%"></span></span><span class="bench-value"><b>15.9 µs</b><small>14.4–17.6</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:93.236%"></span><span class="bench-range" style="left:87.769%;width:12.231%"></span></span><span class="bench-value"><b>24.7 µs</b><small>23.3–26.5</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.097%"></span><span class="bench-range" style="left:2.924%;width:0.437%"></span></span><span class="bench-value"><b>19 ms</b><small>18–21</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:6.315%"></span><span class="bench-range" style="left:5.876%;width:0.839%"></span></span><span class="bench-value"><b>39 ms</b><small>36–41</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.642%"></span><span class="bench-range" style="left:38.538%;width:6.557%"></span></span><span class="bench-value"><b>249 ms</b><small>236–276</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:57.177%"></span><span class="bench-range" style="left:53.583%;width:46.417%"></span></span><span class="bench-value"><b>350 ms</b><small>328–612</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:64.907%"></span><span class="bench-range" style="left:62.668%;width:6.273%"></span></span><span class="bench-value"><b>397 ms</b><small>383–422</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:75.462%"></span><span class="bench-range" style="left:70.601%;width:18.192%"></span></span><span class="bench-value"><b>462 ms</b><small>432–543</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.322%"></span><span class="bench-range" style="left:53.145%;width:5.182%"></span></span><span class="bench-value"><b>510 ms</b><small>481–528</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.720%"></span><span class="bench-range" style="left:56.186%;width:0.821%"></span></span><span class="bench-value"><b>514 ms</b><small>509–516</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:67.869%"></span><span class="bench-range" style="left:66.715%;width:6.546%"></span></span><span class="bench-value"><b>614 ms</b><small>604–663</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:68.500%"></span><span class="bench-range" style="left:66.388%;width:7.017%"></span></span><span class="bench-value"><b>620 ms</b><small>601–665</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:70.006%"></span><span class="bench-range" style="left:66.947%;width:12.706%"></span></span><span class="bench-value"><b>634 ms</b><small>606–721</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:86.094%"></span><span class="bench-range" style="left:72.808%;width:27.192%"></span></span><span class="bench-value"><b>779 ms</b><small>659–905</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.259%"></span><span class="bench-range" style="left:32.078%;width:4.417%"></span></span><span class="bench-value"><b>567 ms</b><small>547–623</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.934%"></span><span class="bench-range" style="left:33.172%;width:6.084%"></span></span><span class="bench-value"><b>596 ms</b><small>566–670</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:38.826%"></span><span class="bench-range" style="left:36.982%;width:63.018%"></span></span><span class="bench-value"><b>662 ms</b><small>631–1706</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.015%"></span><span class="bench-range" style="left:37.289%;width:6.437%"></span></span><span class="bench-value"><b>666 ms</b><small>636–746</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.024%"></span><span class="bench-range" style="left:38.493%;width:14.642%"></span></span><span class="bench-value"><b>683 ms</b><small>657–907</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.235%"></span><span class="bench-range" style="left:40.594%;width:9.116%"></span></span><span class="bench-value"><b>721 ms</b><small>693–848</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/3679e45/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/3679e45/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches. Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">47.96<span role="tooltip" id="range-1">46.98–48.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">76.31<span role="tooltip" id="range-2">68.64–83.59</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.74<span role="tooltip" id="range-3">1.60–2.09</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">56.74<span role="tooltip" id="range-4">55.05–119.61</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">42.95<span role="tooltip" id="range-5">40.03–75.16</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">4.91<span role="tooltip" id="range-6">4.68–7.94</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">155.51<span role="tooltip" id="range-7">136.94–189.15</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">189.02<span role="tooltip" id="range-8">163.68–208.53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">4.43<span role="tooltip" id="range-9">3.81–15.01</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">187.75<span role="tooltip" id="range-10">175.89–215.69</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">206.27<span role="tooltip" id="range-11">190.03–249.06</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.26<span role="tooltip" id="range-12">2.93–3.91</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">362.80<span role="tooltip" id="range-13">342.36–783.98</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">456.82<span role="tooltip" id="range-14">353.80–1314.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">5.32<span role="tooltip" id="range-15">3.56–14.42</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">80.28<span role="tooltip" id="range-16">74.20–106.47</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">75.38<span role="tooltip" id="range-17">71.48–87.84</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">29.40<span role="tooltip" id="range-18">24.34–51.13</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.21<span role="tooltip" id="range-19">1.20–1.30</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">13.21<span role="tooltip" id="range-20">12.88–15.26</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.41<span role="tooltip" id="range-21">1.37–1.47</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">15.98<span role="tooltip" id="range-22">15.85–17.19</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.73<span role="tooltip" id="range-23">1.70–1.84</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">19.08<span role="tooltip" id="range-24">18.65–21.52</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.74<span role="tooltip" id="range-25">1.66–1.90</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">18.90<span role="tooltip" id="range-26">17.57–21.15</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.77<span role="tooltip" id="range-27">2.73–2.83</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">28.33<span role="tooltip" id="range-28">26.78–29.45</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.50<span role="tooltip" id="range-29">1.44–1.73</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">16.48<span role="tooltip" id="range-30">16.11–17.84</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">281<span role="tooltip" id="range-31">273–327</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">301<span role="tooltip" id="range-32">296–340</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">39<span role="tooltip" id="range-33">37–43</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">350<span role="tooltip" id="range-34">348–372</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">313<span role="tooltip" id="range-35">311–352</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">48<span role="tooltip" id="range-36">46–53</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">424<span role="tooltip" id="range-37">403–480</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">434<span role="tooltip" id="range-38">405–455</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">47<span role="tooltip" id="range-39">45–54</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">421<span role="tooltip" id="range-40">395–475</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">407<span role="tooltip" id="range-41">373–470</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">45<span role="tooltip" id="range-42">40–50</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">611<span role="tooltip" id="range-43">597–630</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">654<span role="tooltip" id="range-44">579–667</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">73<span role="tooltip" id="range-45">66–88</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">329<span role="tooltip" id="range-46">321–357</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">338<span role="tooltip" id="range-47">330–365</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">73<span role="tooltip" id="range-48">72–80</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">5.01<span role="tooltip" id="range-49">4.94–5.61</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">58.61<span role="tooltip" id="range-50">57.01–59.93</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">11.1<span role="tooltip" id="range-51">10.5–11.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">9.4<span role="tooltip" id="range-52">8.9–9.7</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.76<span role="tooltip" id="range-53">6.36–6.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">181.40<span role="tooltip" id="range-54">177.98–198.45</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">13.3<span role="tooltip" id="range-55">12.8–16.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">11.9<span role="tooltip" id="range-56">11.4–14.0</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.58<span role="tooltip" id="range-57">9.07–10.14</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">145.49<span role="tooltip" id="range-58">140.34–152.50</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">15.6<span role="tooltip" id="range-59">14.9–15.9</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">13.0<span role="tooltip" id="range-60">12.5–14.9</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.68<span role="tooltip" id="range-61">8.15–10.50</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">117.35<span role="tooltip" id="range-62">111.42–147.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">11.7<span role="tooltip" id="range-63">10.7–15.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">11.1<span role="tooltip" id="range-64">9.9–11.8</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">15.35<span role="tooltip" id="range-65">14.60–15.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">490.38<span role="tooltip" id="range-66">451.50–629.05</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">34.9<span role="tooltip" id="range-67">32.6–47.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">15.9<span role="tooltip" id="range-68">14.4–17.6</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">7.12<span role="tooltip" id="range-69">6.64–7.32</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">89.67<span role="tooltip" id="range-70">85.13–105.69</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">27.4<span role="tooltip" id="range-71">25.4–31.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">24.7<span role="tooltip" id="range-72">23.3–26.5</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.24<span role="tooltip" id="range-73">0.17–3.08</span></span> | 8,291 | <span class="bench-median" tabindex="0" aria-describedby="range-74">2.95<span role="tooltip" id="range-74">1.91–5.78</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.35<span role="tooltip" id="range-75">0.29–1.59</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.93<span role="tooltip" id="range-76">0.75–2.63</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.40<span role="tooltip" id="range-77">0.31–0.70</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">8.13<span role="tooltip" id="range-78">6.24–16.74</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.86<span role="tooltip" id="range-79">0.60–3.77</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.19<span role="tooltip" id="range-80">1.66–8.48</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">2.02<span role="tooltip" id="range-81">1.55–6.10</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">5.38<span role="tooltip" id="range-82">3.69–15.02</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.84<span role="tooltip" id="range-83">1.30–3.35</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.80<span role="tooltip" id="range-84">2.92–12.83</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.26<span role="tooltip" id="range-85">0.24–0.35</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">1.92<span role="tooltip" id="range-86">1.85–3.64</span></span> ms to restore. Compact JSON used 8,291 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.19<span role="tooltip" id="range-87">0.16–1.05</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">2.01<span role="tooltip" id="range-88">1.83–4.80</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">347<span role="tooltip" id="range-89">250–1011</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">68<span role="tooltip" id="range-90">46–240</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">295<span role="tooltip" id="range-91">213–1100</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">420<span role="tooltip" id="range-92">309–1075</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">352<span role="tooltip" id="range-93">266–1736</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">102<span role="tooltip" id="range-94">76–349</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">389<span role="tooltip" id="range-95">288–1103</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">480<span role="tooltip" id="range-96">371–2284</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">647<span role="tooltip" id="range-97">383–1392</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">152<span role="tooltip" id="range-98">110–352</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">616<span role="tooltip" id="range-99">412–1361</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">661<span role="tooltip" id="range-100">488–5024</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">597<span role="tooltip" id="range-101">364–3665</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">172<span role="tooltip" id="range-102">118–1441</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">496<span role="tooltip" id="range-103">354–2462</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">603<span role="tooltip" id="range-104">432–6270</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1778<span role="tooltip" id="range-105">1324–6944</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">878<span role="tooltip" id="range-106">551–4366</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">2284<span role="tooltip" id="range-107">1370–10563</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">2290<span role="tooltip" id="range-108">1433–4622</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">578<span role="tooltip" id="range-109">345–3367</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">151<span role="tooltip" id="range-110">92–4925</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">563<span role="tooltip" id="range-111">325–6015</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">680<span role="tooltip" id="range-112">433–1811</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at 3679e45.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 5.9.3 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>3679e45</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">19<span role="tooltip" id="range-113">18–21</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">510<span role="tooltip" id="range-114">481–528</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">567<span role="tooltip" id="range-115">547–623</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">39<span role="tooltip" id="range-116">36–41</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">514<span role="tooltip" id="range-117">509–516</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">596<span role="tooltip" id="range-118">566–670</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">397<span role="tooltip" id="range-119">383–422</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">779<span role="tooltip" id="range-120">659–905</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">721<span role="tooltip" id="range-121">693–848</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">249<span role="tooltip" id="range-122">236–276</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">620<span role="tooltip" id="range-123">601–665</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">666<span role="tooltip" id="range-124">636–746</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">462<span role="tooltip" id="range-125">432–543</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">634<span role="tooltip" id="range-126">606–721</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">683<span role="tooltip" id="range-127">657–907</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">350<span role="tooltip" id="range-128">328–612</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">614<span role="tooltip" id="range-129">604–663</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">662<span role="tooltip" id="range-130">631–1706</span></span> |

</div>

### Coding-agent results

These archived runs gave each agent one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 2.19 to 4.5. In separate CPU profiles of the first two workloads, graphql-js accounted for 28–45% of samples across the shared server and clients.

The timing run used Flamme at 3679e45, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| **Flamme**<small data-version="flamme">3679e45</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">3679e45</small> |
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

The submissions task replays saved edits offline. The measure and lifecycle tasks each print the path to a fresh timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek or append `-- --muse` for Muse Code. The source links under [Measurements](#measurements) open the harnesses at the measured revision. To regenerate the page with both files, run `pnpm exec moon run client-benchmark:report -- --performance "$TIMING_FILE" --lifecycle "$LIFECYCLE_FILE"` with their absolute paths, then `pnpm exec moon run client-benchmark:check-report`.
