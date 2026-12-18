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
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.078%"></span><span class="bench-range" style="left:10.266%;width:1.626%"></span></span><span class="bench-value"><b>41.10 µs</b><small>38.09–44.13</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.095%"></span><span class="bench-range" style="left:14.461%;width:5.222%"></span></span><span class="bench-value"><b>59.72 µs</b><small>53.65–73.03</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:20.947%"></span><span class="bench-range" style="left:20.191%;width:1.417%"></span></span><span class="bench-value"><b>77.72 µs</b><small>74.92–80.17</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:37.405%"></span><span class="bench-range" style="left:35.361%;width:3.910%"></span></span><span class="bench-value"><b>138.79 µs</b><small>131.20–145.71</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.295%"></span><span class="bench-range" style="left:46.165%;width:12.484%"></span></span><span class="bench-value"><b>175.48 µs</b><small>171.29–217.61</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.985%"></span><span class="bench-range" style="left:90.637%;width:9.363%"></span></span><span class="bench-value"><b>359.85 µs</b><small>336.30–371.04</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:7.205%"></span><span class="bench-range" style="left:6.880%;width:0.844%"></span></span><span class="bench-value"><b>33.74 µs</b><small>32.22–36.17</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.217%"></span><span class="bench-range" style="left:8.795%;width:6.936%"></span></span><span class="bench-value"><b>52.53 µs</b><small>41.19–73.67</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.403%"></span><span class="bench-range" style="left:14.688%;width:1.512%"></span></span><span class="bench-value"><b>72.14 µs</b><small>68.78–75.86</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.627%"></span><span class="bench-range" style="left:28.692%;width:10.517%"></span></span><span class="bench-value"><b>166.85 µs</b><small>134.36–183.62</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.762%"></span><span class="bench-range" style="left:40.121%;width:6.116%"></span></span><span class="bench-value"><b>200.26 µs</b><small>187.89–216.53</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:93.508%"></span><span class="bench-range" style="left:86.504%;width:13.496%"></span></span><span class="bench-value"><b>437.90 µs</b><small>405.10–468.31</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.242%"></span><span class="bench-range" style="left:5.011%;width:0.493%"></span></span><span class="bench-value"><b>1.64 µs</b><small>1.57–1.72</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.330%"></span><span class="bench-range" style="left:8.862%;width:3.661%"></span></span><span class="bench-value"><b>3.24 µs</b><small>2.78–3.92</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.642%"></span><span class="bench-range" style="left:10.893%;width:14.667%"></span></span><span class="bench-value"><b>3.65 µs</b><small>3.41–8.01</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.607%"></span><span class="bench-range" style="left:12.734%;width:33.403%"></span></span><span class="bench-value"><b>4.26 µs</b><small>3.99–14.45</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:15.473%"></span><span class="bench-range" style="left:15.194%;width:2.507%"></span></span><span class="bench-value"><b>4.85 µs</b><small>4.76–5.55</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:93.388%"></span><span class="bench-range" style="left:78.159%;width:21.841%"></span></span><span class="bench-value"><b>29.26 µs</b><small>24.49–31.33</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.762%"></span><span class="bench-range" style="left:10.420%;width:0.685%"></span></span><span class="bench-value"><b>52.87 ms</b><small>51.19–54.56</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:17.643%"></span><span class="bench-range" style="left:17.198%;width:3.232%"></span></span><span class="bench-value"><b>86.67 ms</b><small>84.48–100.36</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:23.573%"></span><span class="bench-range" style="left:22.717%;width:2.483%"></span></span><span class="bench-value"><b>115.80 ms</b><small>111.60–123.80</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:29.228%"></span><span class="bench-range" style="left:28.783%;width:3.412%"></span></span><span class="bench-value"><b>143.58 ms</b><small>141.40–158.16</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:37.236%"></span><span class="bench-range" style="left:34.039%;width:8.296%"></span></span><span class="bench-value"><b>182.92 ms</b><small>167.21–207.97</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:96.561%"></span><span class="bench-range" style="left:91.690%;width:8.310%"></span></span><span class="bench-value"><b>474.35 ms</b><small>450.43–491.25</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.584%"></span><span class="bench-range" style="left:30.659%;width:2.784%"></span></span><span class="bench-value"><b>1.15 ms</b><small>1.08–1.18</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.060%"></span><span class="bench-range" style="left:37.285%;width:3.779%"></span></span><span class="bench-value"><b>1.38 ms</b><small>1.32–1.45</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.116%"></span><span class="bench-range" style="left:40.907%;width:9.305%"></span></span><span class="bench-value"><b>1.49 ms</b><small>1.44–1.77</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:45.898%"></span><span class="bench-range" style="left:44.870%;width:1.908%"></span></span><span class="bench-value"><b>1.62 ms</b><small>1.58–1.65</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.120%"></span><span class="bench-range" style="left:45.442%;width:4.124%"></span></span><span class="bench-value"><b>1.66 ms</b><small>1.60–1.75</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.598%"></span><span class="bench-range" style="left:73.684%;width:26.316%"></span></span><span class="bench-value"><b>2.74 ms</b><small>2.60–3.53</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.945%"></span><span class="bench-range" style="left:31.528%;width:4.662%"></span></span><span class="bench-value"><b>12.30 ms</b><small>11.77–13.52</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.403%"></span><span class="bench-range" style="left:40.071%;width:5.720%"></span></span><span class="bench-value"><b>15.84 ms</b><small>14.97–17.10</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.661%"></span><span class="bench-range" style="left:42.668%;width:12.874%"></span></span><span class="bench-value"><b>16.31 ms</b><small>15.94–20.74</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.753%"></span><span class="bench-range" style="left:45.863%;width:4.293%"></span></span><span class="bench-value"><b>17.83 ms</b><small>17.13–18.73</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.733%"></span><span class="bench-range" style="left:48.336%;width:3.252%"></span></span><span class="bench-value"><b>18.57 ms</b><small>18.05–19.27</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:75.591%"></span><span class="bench-range" style="left:71.171%;width:28.829%"></span></span><span class="bench-value"><b>28.23 ms</b><small>26.58–37.35</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:30.343%"></span><span class="bench-range" style="left:27.806%;width:5.160%"></span></span><span class="bench-value"><b>8.7 µs</b><small>8.0–9.5</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.375%"></span><span class="bench-range" style="left:32.178%;width:4.998%"></span></span><span class="bench-value"><b>9.9 µs</b><small>9.3–10.7</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.070%"></span><span class="bench-range" style="left:36.803%;width:3.901%"></span></span><span class="bench-value"><b>11.2 µs</b><small>10.6–11.7</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.712%"></span><span class="bench-range" style="left:41.961%;width:3.893%"></span></span><span class="bench-value"><b>12.6 µs</b><small>12.1–13.2</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.016%"></span><span class="bench-range" style="left:48.314%;width:5.061%"></span></span><span class="bench-value"><b>15.3 µs</b><small>13.9–15.4</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:81.808%"></span><span class="bench-range" style="left:79.354%;width:20.646%"></span></span><span class="bench-value"><b>23.6 µs</b><small>22.8–28.8</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.919%"></span><span class="bench-range" style="left:3.773%;width:0.376%"></span></span><span class="bench-value"><b>19 ms</b><small>18–20</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:7.712%"></span><span class="bench-range" style="left:7.464%;width:0.741%"></span></span><span class="bench-value"><b>37 ms</b><small>36–40</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.783%"></span><span class="bench-range" style="left:46.162%;width:12.600%"></span></span><span class="bench-value"><b>236 ms</b><small>223–284</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:67.093%"></span><span class="bench-range" style="left:66.177%;width:2.794%"></span></span><span class="bench-value"><b>324 ms</b><small>320–334</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:79.695%"></span><span class="bench-range" style="left:77.121%;width:4.369%"></span></span><span class="bench-value"><b>385 ms</b><small>373–394</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:92.534%"></span><span class="bench-range" style="left:89.302%;width:10.698%"></span></span><span class="bench-value"><b>448 ms</b><small>432–484</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:69.737%"></span><span class="bench-range" style="left:68.322%;width:3.041%"></span></span><span class="bench-value"><b>476 ms</b><small>466–487</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:74.265%"></span><span class="bench-range" style="left:73.602%;width:1.127%"></span></span><span class="bench-value"><b>506 ms</b><small>502–510</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:91.189%"></span><span class="bench-range" style="left:89.755%;width:9.276%"></span></span><span class="bench-value"><b>622 ms</b><small>612–675</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:91.403%"></span><span class="bench-range" style="left:87.791%;width:9.177%"></span></span><span class="bench-value"><b>623 ms</b><small>599–661</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:91.508%"></span><span class="bench-range" style="left:89.735%;width:5.202%"></span></span><span class="bench-value"><b>624 ms</b><small>612–647</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:98.384%"></span><span class="bench-range" style="left:96.029%;width:3.971%"></span></span><span class="bench-value"><b>671 ms</b><small>655–682</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:75.873%"></span><span class="bench-range" style="left:75.108%;width:1.976%"></span></span><span class="bench-value"><b>544 ms</b><small>539–553</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.266%"></span><span class="bench-range" style="left:75.858%;width:3.977%"></span></span><span class="bench-value"><b>554 ms</b><small>544–573</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:85.868%"></span><span class="bench-range" style="left:85.177%;width:4.082%"></span></span><span class="bench-value"><b>616 ms</b><small>611–640</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:93.263%"></span><span class="bench-range" style="left:88.807%;width:10.303%"></span></span><span class="bench-value"><b>669 ms</b><small>637–711</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:94.261%"></span><span class="bench-range" style="left:93.130%;width:5.162%"></span></span><span class="bench-value"><b>676 ms</b><small>668–705</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:97.284%"></span><span class="bench-range" style="left:96.530%;width:3.470%"></span></span><span class="bench-value"><b>698 ms</b><small>693–718</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/1ec5801/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/1ec5801/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches. Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">41.10<span role="tooltip" id="range-1">38.09–44.13</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">33.74<span role="tooltip" id="range-2">32.22–36.17</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.64<span role="tooltip" id="range-3">1.57–1.72</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">59.72<span role="tooltip" id="range-4">53.65–73.03</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">52.53<span role="tooltip" id="range-5">41.19–73.67</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">4.85<span role="tooltip" id="range-6">4.76–5.55</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">138.79<span role="tooltip" id="range-7">131.20–145.71</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">166.85<span role="tooltip" id="range-8">134.36–183.62</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.65<span role="tooltip" id="range-9">3.41–8.01</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">175.48<span role="tooltip" id="range-10">171.29–217.61</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">200.26<span role="tooltip" id="range-11">187.89–216.53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.24<span role="tooltip" id="range-12">2.78–3.92</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">359.85<span role="tooltip" id="range-13">336.30–371.04</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">437.90<span role="tooltip" id="range-14">405.10–468.31</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">4.26<span role="tooltip" id="range-15">3.99–14.45</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">77.72<span role="tooltip" id="range-16">74.92–80.17</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">72.14<span role="tooltip" id="range-17">68.78–75.86</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">29.26<span role="tooltip" id="range-18">24.49–31.33</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.15<span role="tooltip" id="range-19">1.08–1.18</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">12.30<span role="tooltip" id="range-20">11.77–13.52</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.38<span role="tooltip" id="range-21">1.32–1.45</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">15.84<span role="tooltip" id="range-22">14.97–17.10</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.66<span role="tooltip" id="range-23">1.60–1.75</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">18.57<span role="tooltip" id="range-24">18.05–19.27</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.62<span role="tooltip" id="range-25">1.58–1.65</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">17.83<span role="tooltip" id="range-26">17.13–18.73</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.74<span role="tooltip" id="range-27">2.60–3.53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">28.23<span role="tooltip" id="range-28">26.58–37.35</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.49<span role="tooltip" id="range-29">1.44–1.77</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">16.31<span role="tooltip" id="range-30">15.94–20.74</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">264<span role="tooltip" id="range-31">253–289</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">249<span role="tooltip" id="range-32">234–272</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">39<span role="tooltip" id="range-33">38–46</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">349<span role="tooltip" id="range-34">328–379</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">311<span role="tooltip" id="range-35">290–334</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">47<span role="tooltip" id="range-36">43–51</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">416<span role="tooltip" id="range-37">404–430</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">396<span role="tooltip" id="range-38">382–415</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">45<span role="tooltip" id="range-39">44–47</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">401<span role="tooltip" id="range-40">389–419</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">380<span role="tooltip" id="range-41">355–398</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">40<span role="tooltip" id="range-42">37–45</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">626<span role="tooltip" id="range-43">578–790</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">637<span role="tooltip" id="range-44">590–875</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">72<span role="tooltip" id="range-45">68–113</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">326<span role="tooltip" id="range-46">314–420</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">330<span role="tooltip" id="range-47">322–406</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">76<span role="tooltip" id="range-48">71–87</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">4.37<span role="tooltip" id="range-49">4.30–4.50</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">52.87<span role="tooltip" id="range-50">51.19–54.56</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.1<span role="tooltip" id="range-51">9.8–10.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">8.7<span role="tooltip" id="range-52">8.0–9.5</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.51<span role="tooltip" id="range-53">6.23–6.78</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">182.92<span role="tooltip" id="range-54">167.21–207.97</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">12.9<span role="tooltip" id="range-55">11.9–13.9</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">11.2<span role="tooltip" id="range-56">10.6–11.7</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.34<span role="tooltip" id="range-57">9.00–10.16</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">143.58<span role="tooltip" id="range-58">141.40–158.16</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">15.9<span role="tooltip" id="range-59">15.4–17.2</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">12.6<span role="tooltip" id="range-60">12.1–13.2</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.08<span role="tooltip" id="range-61">7.76–8.26</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">115.80<span role="tooltip" id="range-62">111.60–123.80</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">11.1<span role="tooltip" id="range-63">10.6–11.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">9.9<span role="tooltip" id="range-64">9.3–10.7</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">15.05<span role="tooltip" id="range-65">14.32–16.30</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">474.35<span role="tooltip" id="range-66">450.43–491.25</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">34.9<span role="tooltip" id="range-67">31.8–37.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">15.3<span role="tooltip" id="range-68">13.9–15.4</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">6.95<span role="tooltip" id="range-69">6.71–9.15</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">86.67<span role="tooltip" id="range-70">84.48–100.36</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">25.7<span role="tooltip" id="range-71">25.0–30.6</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">23.6<span role="tooltip" id="range-72">22.8–28.8</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.21<span role="tooltip" id="range-73">0.17–0.50</span></span> | 8,291 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.51<span role="tooltip" id="range-74">0.41–1.49</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.31<span role="tooltip" id="range-75">0.28–1.03</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.81<span role="tooltip" id="range-76">0.71–2.20</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.34<span role="tooltip" id="range-77">0.31–0.60</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">7.33<span role="tooltip" id="range-78">6.16–13.95</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.69<span role="tooltip" id="range-79">0.53–2.19</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.07<span role="tooltip" id="range-80">1.59–4.12</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.62<span role="tooltip" id="range-81">1.51–3.48</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.74<span role="tooltip" id="range-82">3.71–7.93</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.35<span role="tooltip" id="range-83">1.23–4.01</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.08<span role="tooltip" id="range-84">2.73–6.32</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.27<span role="tooltip" id="range-85">0.22–1.06</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.42<span role="tooltip" id="range-86">0.37–1.42</span></span> ms to restore. Compact JSON used 8,291 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.18<span role="tooltip" id="range-87">0.16–1.22</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.43<span role="tooltip" id="range-88">0.38–1.61</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">236<span role="tooltip" id="range-89">199–1299</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">72<span role="tooltip" id="range-90">56–210</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">262<span role="tooltip" id="range-91">219–563</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">364<span role="tooltip" id="range-92">317–1108</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">320<span role="tooltip" id="range-93">265–2500</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">86<span role="tooltip" id="range-94">73–254</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">334<span role="tooltip" id="range-95">289–631</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">416<span role="tooltip" id="range-96">355–673</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">484<span role="tooltip" id="range-97">379–1389</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">136<span role="tooltip" id="range-98">115–238</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">490<span role="tooltip" id="range-99">436–1830</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">548<span role="tooltip" id="range-100">492–876</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">429<span role="tooltip" id="range-101">344–1180</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">149<span role="tooltip" id="range-102">107–381</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">385<span role="tooltip" id="range-103">305–1069</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">496<span role="tooltip" id="range-104">404–1198</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1449<span role="tooltip" id="range-105">1231–2900</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">675<span role="tooltip" id="range-106">521–2168</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1649<span role="tooltip" id="range-107">1405–3526</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1701<span role="tooltip" id="range-108">1422–3302</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">388<span role="tooltip" id="range-109">308–798</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">106<span role="tooltip" id="range-110">83–222</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">383<span role="tooltip" id="range-111">311–2514</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">499<span role="tooltip" id="range-112">426–914</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at 1ec5801.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 5.9.3 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>1ec5801</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">19<span role="tooltip" id="range-113">18–20</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">476<span role="tooltip" id="range-114">466–487</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">544<span role="tooltip" id="range-115">539–553</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">37<span role="tooltip" id="range-116">36–40</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">506<span role="tooltip" id="range-117">502–510</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">554<span role="tooltip" id="range-118">544–573</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">385<span role="tooltip" id="range-119">373–394</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">671<span role="tooltip" id="range-120">655–682</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">698<span role="tooltip" id="range-121">693–718</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">236<span role="tooltip" id="range-122">223–284</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">623<span role="tooltip" id="range-123">599–661</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">616<span role="tooltip" id="range-124">611–640</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">448<span role="tooltip" id="range-125">432–484</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">622<span role="tooltip" id="range-126">612–675</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">669<span role="tooltip" id="range-127">637–711</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">324<span role="tooltip" id="range-128">320–334</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">624<span role="tooltip" id="range-129">612–647</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">676<span role="tooltip" id="range-130">668–705</span></span> |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 2.87 to 3.92. In separate CPU profiles of the first two workloads, graphql-js accounted for 27–42% of samples across the shared server and clients.

The timing run used Flamme at 1ec5801, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

## How the comparison works

- **Two cards** measures opening two records, renaming one and rereading both from cache.
- **Repeated edits** loads 32 records into one client. It renames four of them twice, checks each write immediately, then rereads all 32. A stale title, a changed neighbour or a request on a cache hit fails the run.
- **Warm server** repeats the edits with 32 and 1,000 cards. The server reuses validated documents while each client builds its own cache from scratch.
- **Sustained reads** repeats the full 1,000-card sweep twelve times. Flamme reads its generated fragment directly by card ID. Fate reads the card view by reference.

Current benchmark runs invoke `flamme generate --config flamme.config.json` for clean generation (the archived `1ec5801` table above predates moving clean generation into `flamme generate`). The compiler inlines eligible leaf fragments on the wire. This reduces GraphQL parsing and validation work while the client still reads masked fragments.

Flamme compiles a list of fixed cache keys for selections made entirely of unconditional scalar fields keyed by their own names. The runtime uses that list for reads and writes. Selections with nested fields, aliases that change a key or field arguments use the general traversal.

Each app uses Hono and an in-process GraphQL service. Each journey creates a client and awaits every request. The full time includes client creation, routing, GraphQL execution, serialization and correctness checks. Apollo and Fate use Fetch adapters. The other clients call the same GraphQL service directly. These measurements cover one user at a time and exclude browser rendering and network latency.

The coding agent starts with a configured client. It must add the title to the fragment or view, bind the URL parameter to the query and request the updated fields in the mutation. Each attempt has five minutes. The replay checks submitted code in a clean copy. The timing runs use the reference apps, so a failed edit cannot shorten a measured workflow.

## Feature comparison

The HTTP routes exercise a small part of each stack. This table describes the APIs that would matter when extending the card screen. The [capability guide](/parity) documents the individual tools, limits and versions behind the comparison. Its survey uses earlier releases of some packages. The run details above identify the exact versions executed here.

<div class="benchmark-table" role="region" aria-label="Application features by stack" tabindex="0">

| Stack | Declaring and reading card data | Paging through cards | Updating before the server replies |
| --- | --- | --- | --- |
| **Flamme**<small data-version="flamme">1ec5801</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">1ec5801</small> |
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
