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
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.982%"></span><span class="bench-range" style="left:11.465%;width:0.931%"></span></span><span class="bench-value"><b>43.36 µs</b><small>41.49–44.86</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.577%"></span><span class="bench-range" style="left:15.808%;width:2.220%"></span></span><span class="bench-value"><b>63.60 µs</b><small>57.20–65.24</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:21.667%"></span><span class="bench-range" style="left:20.726%;width:1.360%"></span></span><span class="bench-value"><b>78.41 µs</b><small>75.00–79.92</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:37.356%"></span><span class="bench-range" style="left:36.906%;width:2.360%"></span></span><span class="bench-value"><b>135.18 µs</b><small>133.55–142.09</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.607%"></span><span class="bench-range" style="left:47.926%;width:7.107%"></span></span><span class="bench-value"><b>175.89 µs</b><small>173.43–199.14</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:95.833%"></span><span class="bench-range" style="left:93.506%;width:6.494%"></span></span><span class="bench-value"><b>346.78 µs</b><small>338.36–361.86</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:7.871%"></span><span class="bench-range" style="left:7.317%;width:2.429%"></span></span><span class="bench-value"><b>34.29 µs</b><small>31.87–42.45</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.754%"></span><span class="bench-range" style="left:9.364%;width:0.504%"></span></span><span class="bench-value"><b>42.49 µs</b><small>40.79–42.98</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.477%"></span><span class="bench-range" style="left:15.380%;width:3.655%"></span></span><span class="bench-value"><b>71.77 µs</b><small>67.00–82.92</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:38.117%"></span><span class="bench-range" style="left:36.169%;width:4.647%"></span></span><span class="bench-value"><b>166.03 µs</b><small>157.55–177.79</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.549%"></span><span class="bench-range" style="left:42.942%;width:7.770%"></span></span><span class="bench-value"><b>194.05 µs</b><small>187.05–220.90</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.648%"></span><span class="bench-range" style="left:94.298%;width:5.702%"></span></span><span class="bench-value"><b>420.99 µs</b><small>410.75–435.59</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.633%"></span><span class="bench-range" style="left:5.253%;width:2.012%"></span></span><span class="bench-value"><b>1.70 µs</b><small>1.59–2.20</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.236%"></span><span class="bench-range" style="left:10.939%;width:1.961%"></span></span><span class="bench-value"><b>3.40 µs</b><small>3.31–3.90</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.423%"></span><span class="bench-range" style="left:9.142%;width:3.937%"></span></span><span class="bench-value"><b>3.46 µs</b><small>2.77–3.96</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.013%"></span><span class="bench-range" style="left:15.332%;width:1.216%"></span></span><span class="bench-value"><b>4.84 µs</b><small>4.64–5.01</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:22.976%"></span><span class="bench-range" style="left:12.380%;width:22.265%"></span></span><span class="bench-value"><b>6.95 µs</b><small>3.74–10.48</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:95.447%"></span><span class="bench-range" style="left:79.357%;width:20.643%"></span></span><span class="bench-value"><b>28.87 µs</b><small>24.00–30.25</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.210%"></span><span class="bench-range" style="left:10.517%;width:0.869%"></span></span><span class="bench-value"><b>55.98 ms</b><small>52.52–56.86</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.799%"></span><span class="bench-range" style="left:16.782%;width:1.324%"></span></span><span class="bench-value"><b>88.88 ms</b><small>83.80–90.42</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.035%"></span><span class="bench-range" style="left:22.487%;width:1.801%"></span></span><span class="bench-value"><b>115.03 ms</b><small>112.29–121.28</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:28.318%"></span><span class="bench-range" style="left:27.764%;width:0.763%"></span></span><span class="bench-value"><b>141.41 ms</b><small>138.64–142.45</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.020%"></span><span class="bench-range" style="left:34.602%;width:4.755%"></span></span><span class="bench-value"><b>179.87 ms</b><small>172.79–196.53</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:95.020%"></span><span class="bench-range" style="left:91.256%;width:8.744%"></span></span><span class="bench-value"><b>474.49 ms</b><small>455.70–499.36</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.528%"></span><span class="bench-range" style="left:38.547%;width:12.814%"></span></span><span class="bench-value"><b>1.14 ms</b><small>1.09–1.45</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.902%"></span><span class="bench-range" style="left:47.941%;width:3.664%"></span></span><span class="bench-value"><b>1.41 ms</b><small>1.35–1.46</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.535%"></span><span class="bench-range" style="left:52.262%;width:2.829%"></span></span><span class="bench-value"><b>1.51 ms</b><small>1.47–1.55</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.550%"></span><span class="bench-range" style="left:56.543%;width:3.314%"></span></span><span class="bench-value"><b>1.65 ms</b><small>1.60–1.69</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.840%"></span><span class="bench-range" style="left:55.859%;width:4.319%"></span></span><span class="bench-value"><b>1.66 ms</b><small>1.58–1.70</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.729%"></span><span class="bench-range" style="left:92.831%;width:7.169%"></span></span><span class="bench-value"><b>2.73 ms</b><small>2.62–2.82</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.594%"></span><span class="bench-range" style="left:40.052%;width:1.669%"></span></span><span class="bench-value"><b>12.57 ms</b><small>12.40–12.92</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:50.767%"></span><span class="bench-range" style="left:48.975%;width:3.853%"></span></span><span class="bench-value"><b>15.72 ms</b><small>15.17–16.36</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.813%"></span><span class="bench-range" style="left:51.873%;width:4.282%"></span></span><span class="bench-value"><b>16.67 ms</b><small>16.07–17.39</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.274%"></span><span class="bench-range" style="left:56.195%;width:4.137%"></span></span><span class="bench-value"><b>18.05 ms</b><small>17.40–18.68</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:60.130%"></span><span class="bench-range" style="left:58.494%;width:2.867%"></span></span><span class="bench-value"><b>18.62 ms</b><small>18.12–19.00</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.376%"></span><span class="bench-range" style="left:87.175%;width:12.825%"></span></span><span class="bench-value"><b>27.37 ms</b><small>27.00–30.97</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.734%"></span><span class="bench-range" style="left:31.240%;width:3.666%"></span></span><span class="bench-value"><b>8.8 µs</b><small>8.4–9.4</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.730%"></span><span class="bench-range" style="left:35.134%;width:3.191%"></span></span><span class="bench-value"><b>9.6 µs</b><small>9.4–10.3</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.984%"></span><span class="bench-range" style="left:39.771%;width:8.584%"></span></span><span class="bench-value"><b>11.0 µs</b><small>10.7–13.0</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.095%"></span><span class="bench-range" style="left:44.547%;width:5.234%"></span></span><span class="bench-value"><b>12.9 µs</b><small>12.0–13.4</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.502%"></span><span class="bench-range" style="left:51.560%;width:11.492%"></span></span><span class="bench-value"><b>14.9 µs</b><small>13.9–17.0</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:94.180%"></span><span class="bench-range" style="left:85.305%;width:14.695%"></span></span><span class="bench-value"><b>25.3 µs</b><small>22.9–26.9</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:4.057%"></span><span class="bench-range" style="left:3.937%;width:0.372%"></span></span><span class="bench-value"><b>19 ms</b><small>18–20</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.734%"></span><span class="bench-range" style="left:7.866%;width:1.168%"></span></span><span class="bench-value"><b>41 ms</b><small>37–42</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.531%"></span><span class="bench-range" style="left:46.058%;width:5.199%"></span></span><span class="bench-value"><b>217 ms</b><small>215–239</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:69.387%"></span><span class="bench-range" style="left:67.889%;width:5.238%"></span></span><span class="bench-value"><b>324 ms</b><small>317–341</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:80.369%"></span><span class="bench-range" style="left:79.237%;width:6.338%"></span></span><span class="bench-value"><b>375 ms</b><small>369–399</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:95.942%"></span><span class="bench-range" style="left:93.578%;width:6.422%"></span></span><span class="bench-value"><b>447 ms</b><small>436–466</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:72.403%"></span><span class="bench-range" style="left:70.899%;width:6.459%"></span></span><span class="bench-value"><b>491 ms</b><small>481–525</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.284%"></span><span class="bench-range" style="left:71.781%;width:7.532%"></span></span><span class="bench-value"><b>497 ms</b><small>487–538</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:87.210%"></span><span class="bench-range" style="left:86.862%;width:3.323%"></span></span><span class="bench-value"><b>591 ms</b><small>589–612</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:92.169%"></span><span class="bench-range" style="left:87.571%;width:8.561%"></span></span><span class="bench-value"><b>625 ms</b><small>594–652</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:92.294%"></span><span class="bench-range" style="left:87.843%;width:8.143%"></span></span><span class="bench-value"><b>626 ms</b><small>596–651</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.986%"></span><span class="bench-range" style="left:96.853%;width:3.147%"></span></span><span class="bench-value"><b>658 ms</b><small>657–678</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:78.740%"></span><span class="bench-range" style="left:76.260%;width:3.603%"></span></span><span class="bench-value"><b>559 ms</b><small>541–567</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:80.848%"></span><span class="bench-range" style="left:78.237%;width:4.491%"></span></span><span class="bench-value"><b>574 ms</b><small>555–587</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:87.594%"></span><span class="bench-range" style="left:85.470%;width:5.044%"></span></span><span class="bench-value"><b>621 ms</b><small>606–642</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:93.495%"></span><span class="bench-range" style="left:89.712%;width:6.916%"></span></span><span class="bench-value"><b>663 ms</b><small>636–685</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.602%"></span><span class="bench-range" style="left:90.159%;width:9.841%"></span></span><span class="bench-value"><b>685 ms</b><small>640–709</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:98.598%"></span><span class="bench-range" style="left:96.475%;width:2.969%"></span></span><span class="bench-value"><b>699 ms</b><small>684–705</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/a7fa12a/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/a7fa12a/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches. Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">43.36<span role="tooltip" id="range-1">41.49–44.86</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">34.29<span role="tooltip" id="range-2">31.87–42.45</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.70<span role="tooltip" id="range-3">1.59–2.20</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">63.60<span role="tooltip" id="range-4">57.20–65.24</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">42.49<span role="tooltip" id="range-5">40.79–42.98</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">4.84<span role="tooltip" id="range-6">4.64–5.01</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">135.18<span role="tooltip" id="range-7">133.55–142.09</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">166.03<span role="tooltip" id="range-8">157.55–177.79</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.40<span role="tooltip" id="range-9">3.31–3.90</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">175.89<span role="tooltip" id="range-10">173.43–199.14</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">194.05<span role="tooltip" id="range-11">187.05–220.90</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.46<span role="tooltip" id="range-12">2.77–3.96</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">346.78<span role="tooltip" id="range-13">338.36–361.86</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">420.99<span role="tooltip" id="range-14">410.75–435.59</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">6.95<span role="tooltip" id="range-15">3.74–10.48</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">78.41<span role="tooltip" id="range-16">75.00–79.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">71.77<span role="tooltip" id="range-17">67.00–82.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">28.87<span role="tooltip" id="range-18">24.00–30.25</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.14<span role="tooltip" id="range-19">1.09–1.45</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">12.57<span role="tooltip" id="range-20">12.40–12.92</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.41<span role="tooltip" id="range-21">1.35–1.46</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">15.72<span role="tooltip" id="range-22">15.17–16.36</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.65<span role="tooltip" id="range-23">1.60–1.69</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">18.62<span role="tooltip" id="range-24">18.12–19.00</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.66<span role="tooltip" id="range-25">1.58–1.70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">18.05<span role="tooltip" id="range-26">17.40–18.68</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.73<span role="tooltip" id="range-27">2.62–2.82</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">27.37<span role="tooltip" id="range-28">27.00–30.97</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.51<span role="tooltip" id="range-29">1.47–1.55</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">16.67<span role="tooltip" id="range-30">16.07–17.39</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">271<span role="tooltip" id="range-31">266–278</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">251<span role="tooltip" id="range-32">244–272</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">40<span role="tooltip" id="range-33">37–42</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">346<span role="tooltip" id="range-34">334–359</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">313<span role="tooltip" id="range-35">294–329</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">47<span role="tooltip" id="range-36">43–50</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">416<span role="tooltip" id="range-37">404–424</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">395<span role="tooltip" id="range-38">385–407</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">45<span role="tooltip" id="range-39">44–46</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">404<span role="tooltip" id="range-40">392–416</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">386<span role="tooltip" id="range-41">369–400</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">42<span role="tooltip" id="range-42">38–45</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">598<span role="tooltip" id="range-43">590–685</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">617<span role="tooltip" id="range-44">604–688</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">71<span role="tooltip" id="range-45">68–78</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">331<span role="tooltip" id="range-46">319–345</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">342<span role="tooltip" id="range-47">333–364</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">74<span role="tooltip" id="range-48">72–77</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">4.53<span role="tooltip" id="range-49">4.38–4.85</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">55.98<span role="tooltip" id="range-50">52.52–56.86</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.6<span role="tooltip" id="range-51">10.1–10.7</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">8.8<span role="tooltip" id="range-52">8.4–9.4</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.61<span role="tooltip" id="range-53">6.39–7.19</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">179.87<span role="tooltip" id="range-54">172.79–196.53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">13.4<span role="tooltip" id="range-55">12.0–15.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">11.0<span role="tooltip" id="range-56">10.7–13.0</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.09<span role="tooltip" id="range-57">8.90–9.43</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">141.41<span role="tooltip" id="range-58">138.64–142.45</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">15.0<span role="tooltip" id="range-59">14.1–15.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">12.9<span role="tooltip" id="range-60">12.0–13.4</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.01<span role="tooltip" id="range-61">7.93–8.70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">115.03<span role="tooltip" id="range-62">112.29–121.28</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">11.0<span role="tooltip" id="range-63">10.7–11.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">9.6<span role="tooltip" id="range-64">9.4–10.3</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">14.59<span role="tooltip" id="range-65">14.44–15.39</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">474.49<span role="tooltip" id="range-66">455.70–499.36</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">34.7<span role="tooltip" id="range-67">32.2–36.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">14.9<span role="tooltip" id="range-68">13.9–17.0</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">7.05<span role="tooltip" id="range-69">6.79–7.54</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">88.88<span role="tooltip" id="range-70">83.80–90.42</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">26.5<span role="tooltip" id="range-71">24.9–26.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">25.3<span role="tooltip" id="range-72">22.9–26.9</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.24<span role="tooltip" id="range-73">0.19–0.50</span></span> | 8,291 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.55<span role="tooltip" id="range-74">0.44–3.82</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.37<span role="tooltip" id="range-75">0.31–1.48</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.93<span role="tooltip" id="range-76">0.76–4.04</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.40<span role="tooltip" id="range-77">0.33–2.59</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">8.33<span role="tooltip" id="range-78">6.27–15.85</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.79<span role="tooltip" id="range-79">0.60–2.04</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.08<span role="tooltip" id="range-80">1.71–7.10</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.98<span role="tooltip" id="range-81">1.63–4.50</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">5.51<span role="tooltip" id="range-82">3.94–11.07</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.56<span role="tooltip" id="range-83">1.34–4.69</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.51<span role="tooltip" id="range-84">2.97–6.88</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.30<span role="tooltip" id="range-85">0.26–0.51</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.44<span role="tooltip" id="range-86">0.40–1.97</span></span> ms to restore. Compact JSON used 8,291 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.20<span role="tooltip" id="range-87">0.18–1.26</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.47<span role="tooltip" id="range-88">0.42–1.72</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">297<span role="tooltip" id="range-89">220–2426</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">82<span role="tooltip" id="range-90">58–385</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">303<span role="tooltip" id="range-91">242–1097</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">418<span role="tooltip" id="range-92">350–1570</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">351<span role="tooltip" id="range-93">274–1020</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">101<span role="tooltip" id="range-94">78–426</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">383<span role="tooltip" id="range-95">322–1852</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">484<span role="tooltip" id="range-96">394–1732</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">653<span role="tooltip" id="range-97">432–1985</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">150<span role="tooltip" id="range-98">116–1846</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">615<span role="tooltip" id="range-99">452–2360</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">653<span role="tooltip" id="range-100">510–1386</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">563<span role="tooltip" id="range-101">386–1931</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">176<span role="tooltip" id="range-102">117–1312</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">517<span role="tooltip" id="range-103">333–1769</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">576<span role="tooltip" id="range-104">457–1385</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1866<span role="tooltip" id="range-105">1471–4221</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">857<span role="tooltip" id="range-106">639–3017</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">2062<span role="tooltip" id="range-107">1611–5004</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">2118<span role="tooltip" id="range-108">1624–5873</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">596<span role="tooltip" id="range-109">411–1658</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">144<span role="tooltip" id="range-110">103–312</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">554<span role="tooltip" id="range-111">391–1015</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">707<span role="tooltip" id="range-112">499–1971</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at a7fa12a.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 5.9.3 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>a7fa12a</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">19<span role="tooltip" id="range-113">18–20</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">491<span role="tooltip" id="range-114">481–525</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">574<span role="tooltip" id="range-115">555–587</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">41<span role="tooltip" id="range-116">37–42</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">497<span role="tooltip" id="range-117">487–538</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">559<span role="tooltip" id="range-118">541–567</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">375<span role="tooltip" id="range-119">369–399</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">658<span role="tooltip" id="range-120">657–678</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">699<span role="tooltip" id="range-121">684–705</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">217<span role="tooltip" id="range-122">215–239</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">591<span role="tooltip" id="range-123">589–612</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">621<span role="tooltip" id="range-124">606–642</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">447<span role="tooltip" id="range-125">436–466</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">625<span role="tooltip" id="range-126">594–652</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">685<span role="tooltip" id="range-127">640–709</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">324<span role="tooltip" id="range-128">317–341</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">626<span role="tooltip" id="range-129">596–651</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">663<span role="tooltip" id="range-130">636–685</span></span> |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 1.97 to 2.75. In separate CPU profiles of the first two workloads, graphql-js accounted for 29–43% of samples across the shared server and clients.

The timing run used Flamme at a7fa12a, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| **Flamme**<small data-version="flamme">a7fa12a</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">a7fa12a</small> |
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
