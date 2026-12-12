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
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:12.435%"></span><span class="bench-range" style="left:11.227%;width:3.344%"></span></span><span class="bench-value"><b>52.22 µs</b><small>47.15–61.20</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.243%"></span><span class="bench-range" style="left:13.006%;width:8.280%"></span></span><span class="bench-value"><b>59.82 µs</b><small>54.62–89.40</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:18.807%"></span><span class="bench-range" style="left:18.181%;width:1.105%"></span></span><span class="bench-value"><b>78.99 µs</b><small>76.36–81.00</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.345%"></span><span class="bench-range" style="left:30.897%;width:2.631%"></span></span><span class="bench-value"><b>135.85 µs</b><small>129.76–140.81</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:42.346%"></span><span class="bench-range" style="left:41.512%;width:6.073%"></span></span><span class="bench-value"><b>177.85 µs</b><small>174.35–199.85</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:85.608%"></span><span class="bench-range" style="left:79.704%;width:20.296%"></span></span><span class="bench-value"><b>359.55 µs</b><small>334.75–420.00</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.730%"></span><span class="bench-range" style="left:7.030%;width:4.367%"></span></span><span class="bench-value"><b>49.11 µs</b><small>39.55–64.12</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.158%"></span><span class="bench-range" style="left:10.311%;width:3.243%"></span></span><span class="bench-value"><b>62.77 µs</b><small>58.01–76.25</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.505%"></span><span class="bench-range" style="left:12.050%;width:4.827%"></span></span><span class="bench-value"><b>75.97 µs</b><small>67.79–94.94</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:28.654%"></span><span class="bench-range" style="left:26.615%;width:2.918%"></span></span><span class="bench-value"><b>161.20 µs</b><small>149.73–166.14</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.444%"></span><span class="bench-range" style="left:34.017%;width:6.918%"></span></span><span class="bench-value"><b>193.77 µs</b><small>191.37–230.29</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:75.028%"></span><span class="bench-range" style="left:71.359%;width:28.641%"></span></span><span class="bench-value"><b>422.08 µs</b><small>401.44–562.56</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.555%"></span><span class="bench-range" style="left:5.393%;width:1.752%"></span></span><span class="bench-value"><b>1.70 µs</b><small>1.65–2.19</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.937%"></span><span class="bench-range" style="left:9.637%;width:4.030%"></span></span><span class="bench-value"><b>3.04 µs</b><small>2.95–4.18</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.802%"></span><span class="bench-range" style="left:11.186%;width:1.969%"></span></span><span class="bench-value"><b>3.61 µs</b><small>3.42–4.03</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.651%"></span><span class="bench-range" style="left:11.858%;width:21.733%"></span></span><span class="bench-value"><b>4.18 µs</b><small>3.63–10.28</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.858%"></span><span class="bench-range" style="left:15.593%;width:8.544%"></span></span><span class="bench-value"><b>5.16 µs</b><small>4.77–7.39</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:90.836%"></span><span class="bench-range" style="left:83.906%;width:16.094%"></span></span><span class="bench-value"><b>27.80 µs</b><small>25.68–30.61</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:10.960%"></span><span class="bench-range" style="left:10.597%;width:0.911%"></span></span><span class="bench-value"><b>57.23 ms</b><small>55.34–60.10</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:16.807%"></span><span class="bench-range" style="left:16.406%;width:4.576%"></span></span><span class="bench-value"><b>87.77 ms</b><small>85.68–109.57</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:22.449%"></span><span class="bench-range" style="left:21.723%;width:1.991%"></span></span><span class="bench-value"><b>117.23 ms</b><small>113.44–123.84</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:28.041%"></span><span class="bench-range" style="left:26.580%;width:3.055%"></span></span><span class="bench-value"><b>146.44 ms</b><small>138.81–154.76</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.786%"></span><span class="bench-range" style="left:32.156%;width:1.702%"></span></span><span class="bench-value"><b>171.22 ms</b><small>167.93–176.81</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.452%"></span><span class="bench-range" style="left:87.339%;width:12.661%"></span></span><span class="bench-value"><b>467.14 ms</b><small>456.11–522.22</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.369%"></span><span class="bench-range" style="left:38.765%;width:7.690%"></span></span><span class="bench-value"><b>1.20 ms</b><small>1.15–1.38</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.642%"></span><span class="bench-range" style="left:45.740%;width:2.365%"></span></span><span class="bench-value"><b>1.39 ms</b><small>1.36–1.43</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.399%"></span><span class="bench-range" style="left:48.348%;width:14.150%"></span></span><span class="bench-value"><b>1.53 ms</b><small>1.44–1.86</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.216%"></span><span class="bench-range" style="left:53.811%;width:3.138%"></span></span><span class="bench-value"><b>1.65 ms</b><small>1.60–1.70</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.318%"></span><span class="bench-range" style="left:53.375%;width:7.154%"></span></span><span class="bench-value"><b>1.68 ms</b><small>1.59–1.80</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.768%"></span><span class="bench-range" style="left:88.244%;width:11.756%"></span></span><span class="bench-value"><b>2.67 ms</b><small>2.63–2.98</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:37.713%"></span><span class="bench-range" style="left:35.886%;width:7.706%"></span></span><span class="bench-value"><b>12.84 ms</b><small>12.22–14.84</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.174%"></span><span class="bench-range" style="left:44.910%;width:4.066%"></span></span><span class="bench-value"><b>16.06 ms</b><small>15.29–16.68</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:50.332%"></span><span class="bench-range" style="left:46.851%;width:11.118%"></span></span><span class="bench-value"><b>17.14 ms</b><small>15.95–19.74</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.819%"></span><span class="bench-range" style="left:53.264%;width:3.484%"></span></span><span class="bench-value"><b>18.32 ms</b><small>18.14–19.32</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.965%"></span><span class="bench-range" style="left:53.530%;width:2.326%"></span></span><span class="bench-value"><b>18.71 ms</b><small>18.23–19.02</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:81.641%"></span><span class="bench-range" style="left:79.377%;width:20.623%"></span></span><span class="bench-value"><b>27.80 ms</b><small>27.03–34.05</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:32.653%"></span><span class="bench-range" style="left:30.633%;width:6.691%"></span></span><span class="bench-value"><b>9.0 µs</b><small>8.4–10.3</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:36.476%"></span><span class="bench-range" style="left:33.564%;width:8.788%"></span></span><span class="bench-value"><b>10.1 µs</b><small>9.3–11.7</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:39.947%"></span><span class="bench-range" style="left:38.940%;width:3.888%"></span></span><span class="bench-value"><b>11.0 µs</b><small>10.7–11.8</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.811%"></span><span class="bench-range" style="left:45.199%;width:15.237%"></span></span><span class="bench-value"><b>12.9 µs</b><small>12.5–16.7</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.875%"></span><span class="bench-range" style="left:49.693%;width:8.629%"></span></span><span class="bench-value"><b>15.1 µs</b><small>13.7–16.1</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:90.086%"></span><span class="bench-range" style="left:87.251%;width:12.749%"></span></span><span class="bench-value"><b>24.8 µs</b><small>24.0–27.6</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:4.006%"></span><span class="bench-range" style="left:3.812%;width:0.422%"></span></span><span class="bench-value"><b>19 ms</b><small>18–20</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.305%"></span><span class="bench-range" style="left:7.616%;width:1.284%"></span></span><span class="bench-value"><b>40 ms</b><small>36–42</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:61.774%"></span><span class="bench-range" style="left:46.992%;width:23.148%"></span></span><span class="bench-value"><b>294 ms</b><small>224–334</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:69.670%"></span><span class="bench-range" style="left:67.225%;width:13.735%"></span></span><span class="bench-value"><b>332 ms</b><small>320–386</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:83.421%"></span><span class="bench-range" style="left:80.923%;width:17.091%"></span></span><span class="bench-value"><b>398 ms</b><small>386–467</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:94.904%"></span><span class="bench-range" style="left:91.312%;width:8.688%"></span></span><span class="bench-value"><b>452 ms</b><small>435–477</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.693%"></span><span class="bench-range" style="left:71.402%;width:4.327%"></span></span><span class="bench-value"><b>502 ms</b><small>486–515</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:73.745%"></span><span class="bench-range" style="left:70.516%;width:15.261%"></span></span><span class="bench-value"><b>502 ms</b><small>480–584</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:87.688%"></span><span class="bench-range" style="left:87.220%;width:8.669%"></span></span><span class="bench-value"><b>597 ms</b><small>594–653</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:90.113%"></span><span class="bench-range" style="left:84.945%;width:12.805%"></span></span><span class="bench-value"><b>613 ms</b><small>578–665</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:94.151%"></span><span class="bench-range" style="left:89.131%;width:10.048%"></span></span><span class="bench-value"><b>641 ms</b><small>607–675</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:97.711%"></span><span class="bench-range" style="left:96.086%;width:3.914%"></span></span><span class="bench-value"><b>665 ms</b><small>654–681</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:74.777%"></span><span class="bench-range" style="left:72.255%;width:6.213%"></span></span><span class="bench-value"><b>558 ms</b><small>540–586</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:76.078%"></span><span class="bench-range" style="left:73.348%;width:5.356%"></span></span><span class="bench-value"><b>568 ms</b><small>548–588</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:84.190%"></span><span class="bench-range" style="left:82.976%;width:9.344%"></span></span><span class="bench-value"><b>629 ms</b><small>620–689</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:88.599%"></span><span class="bench-range" style="left:84.806%;width:7.964%"></span></span><span class="bench-value"><b>662 ms</b><small>633–693</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:89.110%"></span><span class="bench-range" style="left:88.195%;width:5.828%"></span></span><span class="bench-value"><b>665 ms</b><small>659–702</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:97.112%"></span><span class="bench-range" style="left:92.836%;width:7.164%"></span></span><span class="bench-value"><b>725 ms</b><small>693–747</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/fa4de74/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/fa4de74/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches. Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">52.22<span role="tooltip" id="range-1">47.15–61.20</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">62.77<span role="tooltip" id="range-2">58.01–76.25</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.70<span role="tooltip" id="range-3">1.65–2.19</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">59.82<span role="tooltip" id="range-4">54.62–89.40</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">49.11<span role="tooltip" id="range-5">39.55–64.12</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">5.16<span role="tooltip" id="range-6">4.77–7.39</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">135.85<span role="tooltip" id="range-7">129.76–140.81</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">161.20<span role="tooltip" id="range-8">149.73–166.14</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.61<span role="tooltip" id="range-9">3.42–4.03</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">177.85<span role="tooltip" id="range-10">174.35–199.85</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">193.77<span role="tooltip" id="range-11">191.37–230.29</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.04<span role="tooltip" id="range-12">2.95–4.18</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">359.55<span role="tooltip" id="range-13">334.75–420.00</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">422.08<span role="tooltip" id="range-14">401.44–562.56</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">4.18<span role="tooltip" id="range-15">3.63–10.28</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">78.99<span role="tooltip" id="range-16">76.36–81.00</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">75.97<span role="tooltip" id="range-17">67.79–94.94</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">27.80<span role="tooltip" id="range-18">25.68–30.61</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.20<span role="tooltip" id="range-19">1.15–1.38</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">12.84<span role="tooltip" id="range-20">12.22–14.84</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.39<span role="tooltip" id="range-21">1.36–1.43</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">16.06<span role="tooltip" id="range-22">15.29–16.68</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.65<span role="tooltip" id="range-23">1.60–1.70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">18.71<span role="tooltip" id="range-24">18.23–19.02</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.68<span role="tooltip" id="range-25">1.59–1.80</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">18.32<span role="tooltip" id="range-26">18.14–19.32</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.67<span role="tooltip" id="range-27">2.63–2.98</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">27.80<span role="tooltip" id="range-28">27.03–34.05</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.53<span role="tooltip" id="range-29">1.44–1.86</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">17.14<span role="tooltip" id="range-30">15.95–19.74</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">270<span role="tooltip" id="range-31">260–307</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">295<span role="tooltip" id="range-32">272–344</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">38<span role="tooltip" id="range-33">36–45</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">355<span role="tooltip" id="range-34">339–363</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">307<span role="tooltip" id="range-35">297–322</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">48<span role="tooltip" id="range-36">43–51</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">410<span role="tooltip" id="range-37">404–417</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">430<span role="tooltip" id="range-38">385–452</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">46<span role="tooltip" id="range-39">44–47</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">413<span role="tooltip" id="range-40">405–428</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">392<span role="tooltip" id="range-41">387–423</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">43<span role="tooltip" id="range-42">40–47</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">614<span role="tooltip" id="range-43">592–740</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">632<span role="tooltip" id="range-44">590–768</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">72<span role="tooltip" id="range-45">67–100</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">344<span role="tooltip" id="range-46">319–389</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">339<span role="tooltip" id="range-47">327–419</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">77<span role="tooltip" id="range-48">70–88</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">5.13<span role="tooltip" id="range-49">4.82–5.47</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">57.23<span role="tooltip" id="range-50">55.34–60.10</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.6<span role="tooltip" id="range-51">10.2–11.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">9.0<span role="tooltip" id="range-52">8.4–10.3</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.46<span role="tooltip" id="range-53">6.33–6.97</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">171.22<span role="tooltip" id="range-54">167.93–176.81</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">12.4<span role="tooltip" id="range-55">11.9–13.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">11.0<span role="tooltip" id="range-56">10.7–11.8</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.19<span role="tooltip" id="range-57">8.70–9.47</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">146.44<span role="tooltip" id="range-58">138.81–154.76</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">15.7<span role="tooltip" id="range-59">14.8–17.7</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">12.9<span role="tooltip" id="range-60">12.5–16.7</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.25<span role="tooltip" id="range-61">7.95–9.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">117.23<span role="tooltip" id="range-62">113.44–123.84</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">11.6<span role="tooltip" id="range-63">10.9–12.5</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">10.1<span role="tooltip" id="range-64">9.3–11.7</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">14.73<span role="tooltip" id="range-65">14.44–19.32</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">467.14<span role="tooltip" id="range-66">456.11–522.22</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">34.1<span role="tooltip" id="range-67">32.4–40.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">15.1<span role="tooltip" id="range-68">13.7–16.1</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">7.28<span role="tooltip" id="range-69">6.62–10.89</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">87.77<span role="tooltip" id="range-70">85.68–109.57</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">26.0<span role="tooltip" id="range-71">25.4–35.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">24.8<span role="tooltip" id="range-72">24.0–27.6</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and expands the rows with `hydrateJSON`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.22<span role="tooltip" id="range-73">0.17–1.12</span></span> | 8,291 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.51<span role="tooltip" id="range-74">0.41–1.39</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.31<span role="tooltip" id="range-75">0.27–1.02</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.86<span role="tooltip" id="range-76">0.74–1.87</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.37<span role="tooltip" id="range-77">0.30–1.17</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">7.63<span role="tooltip" id="range-78">6.10–9.09</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.67<span role="tooltip" id="range-79">0.57–2.07</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.13<span role="tooltip" id="range-80">1.66–3.95</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.66<span role="tooltip" id="range-81">1.41–4.80</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.93<span role="tooltip" id="range-82">3.73–14.00</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.40<span role="tooltip" id="range-83">1.25–3.08</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.12<span role="tooltip" id="range-84">2.81–5.78</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,599 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.30<span role="tooltip" id="range-85">0.25–1.56</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.45<span role="tooltip" id="range-86">0.39–1.58</span></span> ms to restore. Compact JSON used 8,291 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.20<span role="tooltip" id="range-87">0.17–1.98</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.47<span role="tooltip" id="range-88">0.42–1.80</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">291<span role="tooltip" id="range-89">234–1756</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">63<span role="tooltip" id="range-90">43–159</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">255<span role="tooltip" id="range-91">199–1181</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">381<span role="tooltip" id="range-92">309–501</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">321<span role="tooltip" id="range-93">270–700</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">87<span role="tooltip" id="range-94">72–232</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">348<span role="tooltip" id="range-95">291–1455</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">420<span role="tooltip" id="range-96">359–1199</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">514<span role="tooltip" id="range-97">389–1828</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">137<span role="tooltip" id="range-98">122–227</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">523<span role="tooltip" id="range-99">436–1581</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">580<span role="tooltip" id="range-100">477–842</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">450<span role="tooltip" id="range-101">346–2409</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">142<span role="tooltip" id="range-102">113–294</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">389<span role="tooltip" id="range-103">315–660</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">498<span role="tooltip" id="range-104">416–811</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1545<span role="tooltip" id="range-105">1272–4785</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">696<span role="tooltip" id="range-106">523–4403</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1683<span role="tooltip" id="range-107">1326–5487</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1715<span role="tooltip" id="range-108">1356–4403</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">429<span role="tooltip" id="range-109">326–747</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">112<span role="tooltip" id="range-110">95–259</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">414<span role="tooltip" id="range-111">329–702</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">515<span role="tooltip" id="range-112">420–1035</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at fa4de74.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 5.9.3 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>fa4de74</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">19<span role="tooltip" id="range-113">18–20</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">502<span role="tooltip" id="range-114">480–584</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">568<span role="tooltip" id="range-115">548–588</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">40<span role="tooltip" id="range-116">36–42</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">502<span role="tooltip" id="range-117">486–515</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">558<span role="tooltip" id="range-118">540–586</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">398<span role="tooltip" id="range-119">386–467</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">665<span role="tooltip" id="range-120">654–681</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">725<span role="tooltip" id="range-121">693–747</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">294<span role="tooltip" id="range-122">224–334</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">613<span role="tooltip" id="range-123">578–665</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">629<span role="tooltip" id="range-124">620–689</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">452<span role="tooltip" id="range-125">435–477</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">597<span role="tooltip" id="range-126">594–653</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">665<span role="tooltip" id="range-127">659–702</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">332<span role="tooltip" id="range-128">320–386</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">641<span role="tooltip" id="range-129">607–675</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">662<span role="tooltip" id="range-130">633–693</span></span> |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 5.22 to 3.81. In separate CPU profiles of the first two workloads, graphql-js accounted for 27–44% of samples across the shared server and clients.

The timing run used Flamme at fa4de74, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| **Flamme**<small data-version="flamme">fa4de74</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

Codegen and gql.tada supply document types. Neither provides its own transport or normalized cache. [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply those parts in their respective rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) builds operations from views and a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">fa4de74</small> |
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
