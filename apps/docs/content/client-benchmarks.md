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
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.124%"></span><span class="bench-range" style="left:10.156%;width:8.695%"></span></span><span class="bench-value"><b>43.12 µs</b><small>39.37–73.08</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.881%"></span><span class="bench-range" style="left:14.883%;width:4.086%"></span></span><span class="bench-value"><b>65.44 µs</b><small>57.70–73.54</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:20.258%"></span><span class="bench-range" style="left:19.821%;width:0.797%"></span></span><span class="bench-value"><b>78.53 µs</b><small>76.84–79.93</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.007%"></span><span class="bench-range" style="left:32.623%;width:4.814%"></span></span><span class="bench-value"><b>135.71 µs</b><small>126.47–145.13</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.140%"></span><span class="bench-range" style="left:44.950%;width:36.430%"></span></span><span class="bench-value"><b>186.62 µs</b><small>174.25–315.48</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:91.544%"></span><span class="bench-range" style="left:86.450%;width:13.550%"></span></span><span class="bench-value"><b>354.88 µs</b><small>335.13–387.66</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.145%"></span><span class="bench-range" style="left:6.362%;width:12.948%"></span></span><span class="bench-value"><b>42.00 µs</b><small>32.80–99.56</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.041%"></span><span class="bench-range" style="left:9.115%;width:3.842%"></span></span><span class="bench-value"><b>51.77 µs</b><small>47.00–66.81</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.851%"></span><span class="bench-range" style="left:13.039%;width:2.274%"></span></span><span class="bench-value"><b>71.41 µs</b><small>67.23–78.95</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:30.151%"></span><span class="bench-range" style="left:27.167%;width:7.791%"></span></span><span class="bench-value"><b>155.46 µs</b><small>140.07–180.24</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.142%"></span><span class="bench-range" style="left:36.332%;width:29.944%"></span></span><span class="bench-value"><b>201.81 µs</b><small>187.32–341.71</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:82.149%"></span><span class="bench-range" style="left:70.315%;width:29.685%"></span></span><span class="bench-value"><b>423.55 µs</b><small>362.54–515.59</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:6.745%"></span><span class="bench-range" style="left:5.327%;width:21.126%"></span></span><span class="bench-value"><b>2.05 µs</b><small>1.62–8.03</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.549%"></span><span class="bench-range" style="left:9.615%;width:11.704%"></span></span><span class="bench-value"><b>3.20 µs</b><small>2.92–6.47</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.860%"></span><span class="bench-range" style="left:10.547%;width:2.477%"></span></span><span class="bench-value"><b>3.60 µs</b><small>3.20–3.95</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.090%"></span><span class="bench-range" style="left:12.036%;width:26.727%"></span></span><span class="bench-value"><b>4.28 µs</b><small>3.65–11.77</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.526%"></span><span class="bench-range" style="left:15.795%;width:2.890%"></span></span><span class="bench-value"><b>5.32 µs</b><small>4.79–5.67</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:94.668%"></span><span class="bench-range" style="left:90.134%;width:9.866%"></span></span><span class="bench-value"><b>28.73 µs</b><small>27.36–30.35</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.163%"></span><span class="bench-range" style="left:9.874%;width:1.592%"></span></span><span class="bench-value"><b>53.74 ms</b><small>52.21–60.63</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.799%"></span><span class="bench-range" style="left:15.895%;width:2.596%"></span></span><span class="bench-value"><b>88.84 ms</b><small>84.06–97.78</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.543%"></span><span class="bench-range" style="left:22.240%;width:5.690%"></span></span><span class="bench-value"><b>124.50 ms</b><small>117.61–147.70</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:28.776%"></span><span class="bench-range" style="left:26.760%;width:5.403%"></span></span><span class="bench-value"><b>152.17 ms</b><small>141.51–170.08</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.848%"></span><span class="bench-range" style="left:32.891%;width:9.864%"></span></span><span class="bench-value"><b>178.99 ms</b><small>173.93–226.09</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:90.823%"></span><span class="bench-range" style="left:87.121%;width:12.879%"></span></span><span class="bench-value"><b>480.28 ms</b><small>460.70–528.81</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:33.654%"></span><span class="bench-range" style="left:32.532%;width:2.173%"></span></span><span class="bench-value"><b>1.11 ms</b><small>1.07–1.15</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.044%"></span><span class="bench-range" style="left:40.756%;width:59.244%"></span></span><span class="bench-value"><b>1.45 ms</b><small>1.35–3.30</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:45.620%"></span><span class="bench-range" style="left:44.196%;width:16.520%"></span></span><span class="bench-value"><b>1.51 ms</b><small>1.46–2.00</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:50.340%"></span><span class="bench-range" style="left:48.540%;width:6.246%"></span></span><span class="bench-value"><b>1.66 ms</b><small>1.60–1.81</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.748%"></span><span class="bench-range" style="left:48.848%;width:14.846%"></span></span><span class="bench-value"><b>1.71 ms</b><small>1.61–2.10</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:82.873%"></span><span class="bench-range" style="left:79.806%;width:7.335%"></span></span><span class="bench-value"><b>2.74 ms</b><small>2.63–2.88</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.897%"></span><span class="bench-range" style="left:39.026%;width:2.119%"></span></span><span class="bench-value"><b>12.50 ms</b><small>12.23–12.89</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.607%"></span><span class="bench-range" style="left:48.196%;width:8.634%"></span></span><span class="bench-value"><b>16.17 ms</b><small>15.10–17.81</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.935%"></span><span class="bench-range" style="left:51.826%;width:5.124%"></span></span><span class="bench-value"><b>17.21 ms</b><small>16.24–17.85</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:58.092%"></span><span class="bench-range" style="left:54.917%;width:11.676%"></span></span><span class="bench-value"><b>18.20 ms</b><small>17.21–20.87</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:60.357%"></span><span class="bench-range" style="left:58.544%;width:4.453%"></span></span><span class="bench-value"><b>18.91 ms</b><small>18.35–19.74</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.365%"></span><span class="bench-range" style="left:86.360%;width:13.640%"></span></span><span class="bench-value"><b>27.69 ms</b><small>27.06–31.34</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.608%"></span><span class="bench-range" style="left:30.881%;width:8.981%"></span></span><span class="bench-value"><b>8.7 µs</b><small>8.2–10.6</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.434%"></span><span class="bench-range" style="left:34.837%;width:11.649%"></span></span><span class="bench-value"><b>10.5 µs</b><small>9.3–12.4</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.577%"></span><span class="bench-range" style="left:42.933%;width:3.110%"></span></span><span class="bench-value"><b>11.6 µs</b><small>11.5–12.3</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.301%"></span><span class="bench-range" style="left:46.577%;width:52.299%"></span></span><span class="bench-value"><b>14.2 µs</b><small>12.4–26.4</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.394%"></span><span class="bench-range" style="left:52.835%;width:14.342%"></span></span><span class="bench-value"><b>15.0 µs</b><small>14.1–17.9</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:90.537%"></span><span class="bench-range" style="left:86.381%;width:13.619%"></span></span><span class="bench-value"><b>24.2 µs</b><small>23.1–26.7</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.774%"></span><span class="bench-range" style="left:3.564%;width:6.823%"></span></span><span class="bench-value"><b>19 ms</b><small>18–52</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:7.740%"></span><span class="bench-range" style="left:7.344%;width:4.432%"></span></span><span class="bench-value"><b>39 ms</b><small>37–59</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.909%"></span><span class="bench-range" style="left:42.363%;width:6.894%"></span></span><span class="bench-value"><b>222 ms</b><small>214–249</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:66.654%"></span><span class="bench-range" style="left:62.833%;width:12.320%"></span></span><span class="bench-value"><b>337 ms</b><small>317–379</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:82.906%"></span><span class="bench-range" style="left:75.160%;width:14.977%"></span></span><span class="bench-value"><b>419 ms</b><small>379–455</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.251%"></span><span class="bench-range" style="left:85.625%;width:14.375%"></span></span><span class="bench-value"><b>451 ms</b><small>432–505</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.811%"></span><span class="bench-range" style="left:53.226%;width:17.246%"></span></span><span class="bench-value"><b>493 ms</b><small>470–622</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:60.087%"></span><span class="bench-range" style="left:55.503%;width:7.519%"></span></span><span class="bench-value"><b>530 ms</b><small>490–556</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:70.289%"></span><span class="bench-range" style="left:67.674%;width:3.762%"></span></span><span class="bench-value"><b>621 ms</b><small>597–631</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:70.333%"></span><span class="bench-range" style="left:66.966%;width:10.177%"></span></span><span class="bench-value"><b>621 ms</b><small>591–681</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:70.538%"></span><span class="bench-range" style="left:68.442%;width:23.451%"></span></span><span class="bench-value"><b>623 ms</b><small>604–811</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:75.255%"></span><span class="bench-range" style="left:73.424%;width:26.576%"></span></span><span class="bench-value"><b>664 ms</b><small>648–883</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:65.982%"></span><span class="bench-range" style="left:64.504%;width:8.755%"></span></span><span class="bench-value"><b>553 ms</b><small>541–615</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:68.289%"></span><span class="bench-range" style="left:64.896%;width:4.153%"></span></span><span class="bench-value"><b>573 ms</b><small>544–579</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:76.021%"></span><span class="bench-range" style="left:73.993%;width:6.329%"></span></span><span class="bench-value"><b>638 ms</b><small>621–674</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:79.766%"></span><span class="bench-range" style="left:77.462%;width:7.127%"></span></span><span class="bench-value"><b>669 ms</b><small>650–710</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:81.064%"></span><span class="bench-range" style="left:76.958%;width:12.090%"></span></span><span class="bench-value"><b>680 ms</b><small>646–747</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:85.838%"></span><span class="bench-range" style="left:83.577%;width:16.423%"></span></span><span class="bench-value"><b>720 ms</b><small>701–839</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/89435ce/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/89435ce/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches. Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">43.12<span role="tooltip" id="range-1">39.37–73.08</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">42.00<span role="tooltip" id="range-2">32.80–99.56</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">2.05<span role="tooltip" id="range-3">1.62–8.03</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">65.44<span role="tooltip" id="range-4">57.70–73.54</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">51.77<span role="tooltip" id="range-5">47.00–66.81</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">5.32<span role="tooltip" id="range-6">4.79–5.67</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">135.71<span role="tooltip" id="range-7">126.47–145.13</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">155.46<span role="tooltip" id="range-8">140.07–180.24</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.60<span role="tooltip" id="range-9">3.20–3.95</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">186.62<span role="tooltip" id="range-10">174.25–315.48</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">201.81<span role="tooltip" id="range-11">187.32–341.71</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.20<span role="tooltip" id="range-12">2.92–6.47</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">354.88<span role="tooltip" id="range-13">335.13–387.66</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">423.55<span role="tooltip" id="range-14">362.54–515.59</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">4.28<span role="tooltip" id="range-15">3.65–11.77</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">78.53<span role="tooltip" id="range-16">76.84–79.93</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">71.41<span role="tooltip" id="range-17">67.23–78.95</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">28.73<span role="tooltip" id="range-18">27.36–30.35</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.11<span role="tooltip" id="range-19">1.07–1.15</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">12.50<span role="tooltip" id="range-20">12.23–12.89</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.45<span role="tooltip" id="range-21">1.35–3.30</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">16.17<span role="tooltip" id="range-22">15.10–17.81</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.66<span role="tooltip" id="range-23">1.60–1.81</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">18.91<span role="tooltip" id="range-24">18.35–19.74</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.71<span role="tooltip" id="range-25">1.61–2.10</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">18.20<span role="tooltip" id="range-26">17.21–20.87</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.74<span role="tooltip" id="range-27">2.63–2.88</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">27.69<span role="tooltip" id="range-28">27.06–31.34</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.51<span role="tooltip" id="range-29">1.46–2.00</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">17.21<span role="tooltip" id="range-30">16.24–17.85</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">268<span role="tooltip" id="range-31">263–276</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">247<span role="tooltip" id="range-32">241–272</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">41<span role="tooltip" id="range-33">39–43</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">357<span role="tooltip" id="range-34">334–405</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">321<span role="tooltip" id="range-35">296–332</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">47<span role="tooltip" id="range-36">44–49</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">414<span role="tooltip" id="range-37">408–437</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">406<span role="tooltip" id="range-38">394–473</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">46<span role="tooltip" id="range-39">45–52</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">410<span role="tooltip" id="range-40">392–481</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">389<span role="tooltip" id="range-41">359–422</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">42<span role="tooltip" id="range-42">37–43</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">603<span role="tooltip" id="range-43">587–674</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">625<span role="tooltip" id="range-44">614–749</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">73<span role="tooltip" id="range-45">67–83</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">342<span role="tooltip" id="range-46">325–357</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">353<span role="tooltip" id="range-47">330–371</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">78<span role="tooltip" id="range-48">72–81</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">4.50<span role="tooltip" id="range-49">4.31–4.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">53.74<span role="tooltip" id="range-50">52.21–60.63</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.3<span role="tooltip" id="range-51">9.8–10.9</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">8.7<span role="tooltip" id="range-52">8.2–10.6</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.55<span role="tooltip" id="range-53">6.36–7.75</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">178.99<span role="tooltip" id="range-54">173.93–226.09</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">12.7<span role="tooltip" id="range-55">11.9–19.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">11.6<span role="tooltip" id="range-56">11.5–12.3</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.70<span role="tooltip" id="range-57">9.08–10.67</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">152.17<span role="tooltip" id="range-58">141.51–170.08</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">17.0<span role="tooltip" id="range-59">14.6–17.6</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">14.2<span role="tooltip" id="range-60">12.4–26.4</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.74<span role="tooltip" id="range-61">7.80–9.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">124.50<span role="tooltip" id="range-62">117.61–147.70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">11.6<span role="tooltip" id="range-63">10.9–15.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">10.5<span role="tooltip" id="range-64">9.3–12.4</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">15.44<span role="tooltip" id="range-65">14.34–15.93</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">480.28<span role="tooltip" id="range-66">460.70–528.81</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">35.8<span role="tooltip" id="range-67">33.7–39.1</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">15.0<span role="tooltip" id="range-68">14.1–17.9</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">6.94<span role="tooltip" id="range-69">6.64–7.79</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">88.84<span role="tooltip" id="range-70">84.06–97.78</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">26.4<span role="tooltip" id="range-71">25.3–29.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">24.2<span role="tooltip" id="range-72">23.1–26.7</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.22<span role="tooltip" id="range-73">0.19–1.08</span></span> | 8,291 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.54<span role="tooltip" id="range-74">0.44–1.47</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.34<span role="tooltip" id="range-75">0.29–1.03</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.86<span role="tooltip" id="range-76">0.74–2.80</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.38<span role="tooltip" id="range-77">0.31–1.77</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">7.59<span role="tooltip" id="range-78">6.36–31.10</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.73<span role="tooltip" id="range-79">0.56–2.68</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.26<span role="tooltip" id="range-80">1.61–5.63</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.76<span role="tooltip" id="range-81">1.56–10.58</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.79<span role="tooltip" id="range-82">3.72–20.32</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.46<span role="tooltip" id="range-83">1.29–3.13</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.51<span role="tooltip" id="range-84">2.89–7.19</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.45<span role="tooltip" id="range-85">0.29–2.34</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.70<span role="tooltip" id="range-86">0.44–2.90</span></span> ms to restore. Compact JSON used 8,291 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.31<span role="tooltip" id="range-87">0.19–5.23</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.71<span role="tooltip" id="range-88">0.47–4.84</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">277<span role="tooltip" id="range-89">210–521</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">79<span role="tooltip" id="range-90">62–216</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">294<span role="tooltip" id="range-91">246–1982</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">414<span role="tooltip" id="range-92">334–717</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">328<span role="tooltip" id="range-93">268–1104</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">99<span role="tooltip" id="range-94">73–369</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">383<span role="tooltip" id="range-95">305–1486</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">465<span role="tooltip" id="range-96">357–2956</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">526<span role="tooltip" id="range-97">383–1624</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">145<span role="tooltip" id="range-98">109–1206</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">565<span role="tooltip" id="range-99">431–2541</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">585<span role="tooltip" id="range-100">477–1394</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">471<span role="tooltip" id="range-101">345–1497</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">155<span role="tooltip" id="range-102">118–390</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">434<span role="tooltip" id="range-103">325–1205</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">533<span role="tooltip" id="range-104">433–1281</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1843<span role="tooltip" id="range-105">1241–4944</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">735<span role="tooltip" id="range-106">571–4975</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1751<span role="tooltip" id="range-107">1425–6872</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1840<span role="tooltip" id="range-108">1402–5111</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">490<span role="tooltip" id="range-109">331–1629</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">127<span role="tooltip" id="range-110">92–1188</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">467<span role="tooltip" id="range-111">340–2634</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">586<span role="tooltip" id="range-112">426–2884</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at 89435ce.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 5.9.3 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>89435ce</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">19<span role="tooltip" id="range-113">18–52</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">493<span role="tooltip" id="range-114">470–622</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">553<span role="tooltip" id="range-115">541–615</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">39<span role="tooltip" id="range-116">37–59</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">530<span role="tooltip" id="range-117">490–556</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">573<span role="tooltip" id="range-118">544–579</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">419<span role="tooltip" id="range-119">379–455</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">664<span role="tooltip" id="range-120">648–883</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">720<span role="tooltip" id="range-121">701–839</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">222<span role="tooltip" id="range-122">214–249</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">623<span role="tooltip" id="range-123">604–811</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">638<span role="tooltip" id="range-124">621–674</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">451<span role="tooltip" id="range-125">432–505</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">621<span role="tooltip" id="range-126">591–681</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">680<span role="tooltip" id="range-127">646–747</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">337<span role="tooltip" id="range-128">317–379</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">621<span role="tooltip" id="range-129">597–631</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">669<span role="tooltip" id="range-130">650–710</span></span> |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 2.78 to 3.63. In separate CPU profiles of the first two workloads, graphql-js accounted for 27–41% of samples across the shared server and clients.

The timing run used Flamme at 89435ce, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| **Flamme**<small data-version="flamme">89435ce</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">89435ce</small> |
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
