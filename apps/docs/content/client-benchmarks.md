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

<div class="bench-chart" role="group" aria-label="Compare timings by workload">
<label><input type="radio" name="workload" checked>Client load</label>
<div class="bench-plot" role="group" aria-label="Client load">
<div class="bench-description">Mean time to load one card from a recorded GraphQL response into the client cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.189%"></span><span class="bench-range" style="left:7.512%;width:5.417%"></span></span><span class="bench-value"><b>46.70 µs</b><small>42.84–73.73</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:12.553%"></span><span class="bench-range" style="left:10.805%;width:14.883%"></span></span><span class="bench-value"><b>71.59 µs</b><small>61.62–146.49</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.920%"></span><span class="bench-range" style="left:13.837%;width:9.837%"></span></span><span class="bench-value"><b>85.09 µs</b><small>78.91–135.01</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:26.165%"></span><span class="bench-range" style="left:24.007%;width:21.095%"></span></span><span class="bench-value"><b>149.21 µs</b><small>136.91–257.21</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.140%"></span><span class="bench-range" style="left:31.369%;width:4.984%"></span></span><span class="bench-value"><b>194.70 µs</b><small>178.89–207.32</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:66.826%"></span><span class="bench-range" style="left:60.673%;width:39.327%"></span></span><span class="bench-value"><b>381.10 µs</b><small>346.01–570.29</small></span></div>
</div>
<label><input type="radio" name="workload">Client rename</label>
<div class="bench-plot" role="group" aria-label="Client rename">
<div class="bench-description">Mean time to apply one mutation and update the cache using a recorded response.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:6.413%"></span><span class="bench-range" style="left:5.978%;width:5.597%"></span></span><span class="bench-value"><b>36.30 µs</b><small>33.84–65.52</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:8.843%"></span><span class="bench-range" style="left:7.825%;width:19.204%"></span></span><span class="bench-value"><b>50.06 µs</b><small>44.29–153.01</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.109%"></span><span class="bench-range" style="left:12.832%;width:6.955%"></span></span><span class="bench-value"><b>79.87 µs</b><small>72.64–112.02</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:29.935%"></span><span class="bench-range" style="left:27.739%;width:42.864%"></span></span><span class="bench-value"><b>169.46 µs</b><small>157.03–399.68</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:37.124%"></span><span class="bench-range" style="left:34.144%;width:11.971%"></span></span><span class="bench-value"><b>210.16 µs</b><small>193.29–261.05</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:77.663%"></span><span class="bench-range" style="left:65.481%;width:34.519%"></span></span><span class="bench-value"><b>439.64 µs</b><small>370.68–566.09</small></span></div>
</div>
<label><input type="radio" name="workload">Cache read</label>
<div class="bench-plot" role="group" aria-label="Cache read">
<div class="bench-description">Mean time to read the ID and title of one cached card after all edits.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:4.387%"></span><span class="bench-range" style="left:4.164%;width:11.452%"></span></span><span class="bench-value"><b>1.77 µs</b><small>1.68–6.31</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.451%"></span><span class="bench-range" style="left:7.579%;width:3.607%"></span></span><span class="bench-value"><b>3.82 µs</b><small>3.06–4.52</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:11.594%"></span><span class="bench-range" style="left:8.597%;width:10.974%"></span></span><span class="bench-value"><b>4.68 µs</b><small>3.47–7.91</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:12.382%"></span><span class="bench-range" style="left:9.993%;width:28.695%"></span></span><span class="bench-value"><b>5.00 µs</b><small>4.04–15.63</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.367%"></span><span class="bench-range" style="left:12.201%;width:22.769%"></span></span><span class="bench-value"><b>5.40 µs</b><small>4.93–14.13</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:71.344%"></span><span class="bench-range" style="left:61.584%;width:38.416%"></span></span><span class="bench-value"><b>28.82 µs</b><small>24.88–40.40</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · 1,000 cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · 1,000 cards">
<div class="bench-description">Load 1,000 cards, make 8 edits and reread every card on a warm server.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:5.532%"></span><span class="bench-range" style="left:5.331%;width:3.200%"></span></span><span class="bench-value"><b>55.68 ms</b><small>53.66–85.87</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:9.359%"></span><span class="bench-range" style="left:8.961%;width:3.864%"></span></span><span class="bench-value"><b>94.20 ms</b><small>90.20–129.09</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:13.101%"></span><span class="bench-range" style="left:11.570%;width:10.048%"></span></span><span class="bench-value"><b>131.86 ms</b><small>116.46–217.60</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:14.882%"></span><span class="bench-range" style="left:14.106%;width:6.352%"></span></span><span class="bench-value"><b>149.79 ms</b><small>141.98–205.92</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:20.582%"></span><span class="bench-range" style="left:18.177%;width:20.132%"></span></span><span class="bench-value"><b>207.16 ms</b><small>182.96–385.60</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:52.310%"></span><span class="bench-range" style="left:45.015%;width:54.985%"></span></span><span class="bench-value"><b>526.53 ms</b><small>453.10–1006.55</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Two cards</label>
<div class="bench-plot" role="group" aria-label="HTTP · Two cards">
<div class="bench-description">Load two cards, rename one and reread both from cache.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:35.324%"></span><span class="bench-range" style="left:33.314%;width:8.333%"></span></span><span class="bench-value"><b>1.19 ms</b><small>1.12–1.40</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.516%"></span><span class="bench-range" style="left:41.513%;width:12.867%"></span></span><span class="bench-value"><b>1.47 ms</b><small>1.40–1.83</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:44.906%"></span><span class="bench-range" style="left:44.044%;width:29.051%"></span></span><span class="bench-value"><b>1.51 ms</b><small>1.48–2.46</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:52.811%"></span><span class="bench-range" style="left:48.685%;width:14.669%"></span></span><span class="bench-value"><b>1.78 ms</b><small>1.64–2.13</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:55.941%"></span><span class="bench-range" style="left:48.977%;width:14.459%"></span></span><span class="bench-value"><b>1.88 ms</b><small>1.65–2.14</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:84.675%"></span><span class="bench-range" style="left:79.873%;width:20.127%"></span></span><span class="bench-value"><b>2.85 ms</b><small>2.69–3.37</small></span></div>
</div>
<label><input type="radio" name="workload">HTTP · Repeated edits</label>
<div class="bench-plot" role="group" aria-label="HTTP · Repeated edits">
<div class="bench-description">Load 32 cards, rename four twice each and verify every cached title.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.238%"></span><span class="bench-range" style="left:37.056%;width:18.950%"></span></span><span class="bench-value"><b>13.24 ms</b><small>12.19–18.42</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.913%"></span><span class="bench-range" style="left:48.826%;width:9.410%"></span></span><span class="bench-value"><b>16.42 ms</b><small>16.06–19.16</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:51.272%"></span><span class="bench-range" style="left:49.763%;width:21.318%"></span></span><span class="bench-value"><b>16.87 ms</b><small>16.37–23.38</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:56.888%"></span><span class="bench-range" style="left:54.250%;width:8.220%"></span></span><span class="bench-value"><b>18.71 ms</b><small>17.85–20.55</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:62.376%"></span><span class="bench-range" style="left:56.245%;width:14.608%"></span></span><span class="bench-value"><b>20.52 ms</b><small>18.50–23.31</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:84.910%"></span><span class="bench-range" style="left:81.657%;width:18.343%"></span></span><span class="bench-value"><b>27.93 ms</b><small>26.86–32.90</small></span></div>
</div>
<label><input type="radio" name="workload">Sustained GET</label>
<div class="bench-plot" role="group" aria-label="Sustained GET">
<div class="bench-description">Time per cached HTTP read across 12 sweeps of 1,000 cards.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:27.541%"></span><span class="bench-range" style="left:25.636%;width:13.184%"></span></span><span class="bench-value"><b>9.2 µs</b><small>8.5–12.9</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.295%"></span><span class="bench-range" style="left:30.058%;width:18.502%"></span></span><span class="bench-value"><b>11.4 µs</b><small>10.0–16.2</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:40.266%"></span><span class="bench-range" style="left:37.579%;width:9.957%"></span></span><span class="bench-value"><b>13.4 µs</b><small>12.5–15.8</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.264%"></span><span class="bench-range" style="left:34.824%;width:18.562%"></span></span><span class="bench-value"><b>15.4 µs</b><small>11.6–17.8</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.984%"></span><span class="bench-range" style="left:44.810%;width:44.401%"></span></span><span class="bench-value"><b>18.3 µs</b><small>14.9–29.7</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:82.740%"></span><span class="bench-range" style="left:70.095%;width:29.905%"></span></span><span class="bench-value"><b>27.5 µs</b><small>23.3–33.3</small></span></div>
</div>
<label><input type="radio" name="workload">Generate</label>
<div class="bench-plot" role="group" aria-label="Generate">
<div class="bench-description">Generate client artifacts in a clean copy of each application.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:3.920%"></span><span class="bench-range" style="left:3.349%;width:1.934%"></span></span><span class="bench-value"><b>40 ms</b><small>34–54</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:4.003%"></span><span class="bench-range" style="left:3.737%;width:3.117%"></span></span><span class="bench-value"><b>41 ms</b><small>38–70</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:22.926%"></span><span class="bench-range" style="left:19.977%;width:10.756%"></span></span><span class="bench-value"><b>235 ms</b><small>205–315</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:34.312%"></span><span class="bench-range" style="left:31.412%;width:12.992%"></span></span><span class="bench-value"><b>351 ms</b><small>322–455</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:45.665%"></span><span class="bench-range" style="left:39.995%;width:28.920%"></span></span><span class="bench-value"><b>468 ms</b><small>410–706</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:47.744%"></span><span class="bench-range" style="left:42.714%;width:57.286%"></span></span><span class="bench-value"><b>489 ms</b><small>438–1024</small></span></div>
</div>
<label><input type="radio" name="workload">Client tsc</label>
<div class="bench-plot" role="group" aria-label="Client tsc">
<div class="bench-description">Strict TypeScript check of the client adapter without Hono.</div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:37.517%"></span><span class="bench-range" style="left:35.319%;width:22.436%"></span></span><span class="bench-value"><b>518 ms</b><small>488–797</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:46.026%"></span><span class="bench-range" style="left:42.736%;width:12.982%"></span></span><span class="bench-value"><b>635 ms</b><small>590–769</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.773%"></span><span class="bench-range" style="left:44.644%;width:24.157%"></span></span><span class="bench-value"><b>673 ms</b><small>616–950</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.370%"></span><span class="bench-range" style="left:46.517%;width:26.797%"></span></span><span class="bench-value"><b>681 ms</b><small>642–1012</small></span></div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.654%"></span><span class="bench-range" style="left:35.617%;width:42.534%"></span></span><span class="bench-value"><b>685 ms</b><small>492–1079</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:54.118%"></span><span class="bench-range" style="left:43.144%;width:56.856%"></span></span><span class="bench-value"><b>747 ms</b><small>596–1380</small></span></div>
</div>
<label><input type="radio" name="workload">App tsc</label>
<div class="bench-plot" role="group" aria-label="App tsc">
<div class="bench-description">Run strict TypeScript checks on each generated application.</div>
<div class="bench-row" data-stack="relay"><span class="bench-label">Relay Compiler + Relay Runtime</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:43.516%"></span><span class="bench-range" style="left:41.893%;width:30.051%"></span></span><span class="bench-value"><b>605 ms</b><small>583–1001</small></span></div>
<div class="bench-row" data-stack="flamme"><span class="bench-label">Flamme</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:48.387%"></span><span class="bench-range" style="left:41.486%;width:15.300%"></span></span><span class="bench-value"><b>673 ms</b><small>577–790</small></span></div>
<div class="bench-row" data-stack="fate"><span class="bench-label">Fate + GraphQL transport</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:49.826%"></span><span class="bench-range" style="left:44.710%;width:12.614%"></span></span><span class="bench-value"><b>693 ms</b><small>622–798</small></span></div>
<div class="bench-row" data-stack="apollo"><span class="bench-label">GraphQL Code Generator + Apollo Client</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:50.491%"></span><span class="bench-range" style="left:46.783%;width:53.217%"></span></span><span class="bench-value"><b>703 ms</b><small>651–1391</small></span></div>
<div class="bench-row" data-stack="tada"><span class="bench-label">gql.tada + urql + Graphcache</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:53.043%"></span><span class="bench-range" style="left:49.167%;width:21.810%"></span></span><span class="bench-value"><b>738 ms</b><small>684–988</small></span></div>
<div class="bench-row" data-stack="houdini"><span class="bench-label">Houdini</span><span class="bench-track" aria-hidden="true"><span class="bench-bar" style="width:62.124%"></span><span class="bench-range" style="left:49.596%;width:21.448%"></span></span><span class="bench-value"><b>864 ms</b><small>690–989</small></span></div>
</div>
<div class="bench-key"><span>Median</span><span>Min–max</span><b>Lower is better ↓</b></div>
</div>

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/6ddd63d/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/6ddd63d/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches. Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>6ddd63d</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">46.70<span role="tooltip" id="range-1">42.84–73.73</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">36.30<span role="tooltip" id="range-2">33.84–65.52</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.77<span role="tooltip" id="range-3">1.68–6.31</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">71.59<span role="tooltip" id="range-4">61.62–146.49</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">50.06<span role="tooltip" id="range-5">44.29–153.01</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">5.40<span role="tooltip" id="range-6">4.93–14.13</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">149.21<span role="tooltip" id="range-7">136.91–257.21</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">169.46<span role="tooltip" id="range-8">157.03–399.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">4.68<span role="tooltip" id="range-9">3.47–7.91</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">194.70<span role="tooltip" id="range-10">178.89–207.32</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">210.16<span role="tooltip" id="range-11">193.29–261.05</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.82<span role="tooltip" id="range-12">3.06–4.52</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">381.10<span role="tooltip" id="range-13">346.01–570.29</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">439.64<span role="tooltip" id="range-14">370.68–566.09</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">5.00<span role="tooltip" id="range-15">4.04–15.63</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">85.09<span role="tooltip" id="range-16">78.91–135.01</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">79.87<span role="tooltip" id="range-17">72.64–112.02</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">28.82<span role="tooltip" id="range-18">24.88–40.40</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme">Flamme<small>6ddd63d</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">1.19<span role="tooltip" id="range-19">1.12–1.40</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">13.24<span role="tooltip" id="range-20">12.19–18.42</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.47<span role="tooltip" id="range-21">1.40–1.83</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">16.42<span role="tooltip" id="range-22">16.06–19.16</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.88<span role="tooltip" id="range-23">1.65–2.14</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">20.52<span role="tooltip" id="range-24">18.50–23.31</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.78<span role="tooltip" id="range-25">1.64–2.13</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">18.71<span role="tooltip" id="range-26">17.85–20.55</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.85<span role="tooltip" id="range-27">2.69–3.37</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">27.93<span role="tooltip" id="range-28">26.86–32.90</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.51<span role="tooltip" id="range-29">1.48–2.46</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">16.87<span role="tooltip" id="range-30">16.37–23.38</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>6ddd63d</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">284<span role="tooltip" id="range-31">261–402</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">281<span role="tooltip" id="range-32">258–346</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">39<span role="tooltip" id="range-33">37–59</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">365<span role="tooltip" id="range-34">353–426</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">320<span role="tooltip" id="range-35">309–363</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">50<span role="tooltip" id="range-36">46–55</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">453<span role="tooltip" id="range-37">414–528</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">459<span role="tooltip" id="range-38">392–507</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">49<span role="tooltip" id="range-39">45–56</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">418<span role="tooltip" id="range-40">405–452</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">402<span role="tooltip" id="range-41">375–442</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">44<span role="tooltip" id="range-42">39–53</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">605<span role="tooltip" id="range-43">592–677</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">650<span role="tooltip" id="range-44">578–897</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">76<span role="tooltip" id="range-45">66–90</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">333<span role="tooltip" id="range-46">326–465</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">347<span role="tooltip" id="range-47">322–451</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">78<span role="tooltip" id="range-48">73–111</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme">Flamme<small>6ddd63d</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">4.65<span role="tooltip" id="range-49">4.44–16.05</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">55.68<span role="tooltip" id="range-50">53.66–85.87</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.4<span role="tooltip" id="range-51">10.0–21.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">9.2<span role="tooltip" id="range-52">8.5–12.9</span></span> | 2 |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.85<span role="tooltip" id="range-53">6.68–14.31</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">207.16<span role="tooltip" id="range-54">182.96–385.60</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">14.8<span role="tooltip" id="range-55">12.4–21.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">15.4<span role="tooltip" id="range-56">11.6–17.8</span></span> | 2 |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">10.17<span role="tooltip" id="range-57">9.16–16.71</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">149.79<span role="tooltip" id="range-58">141.98–205.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">16.0<span role="tooltip" id="range-59">14.2–21.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">13.4<span role="tooltip" id="range-60">12.5–15.8</span></span> | 2 |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">9.08<span role="tooltip" id="range-61">8.05–9.61</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">131.86<span role="tooltip" id="range-62">116.46–217.60</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">13.9<span role="tooltip" id="range-63">11.1–19.6</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">11.4<span role="tooltip" id="range-64">10.0–16.2</span></span> | 1,008 |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">15.85<span role="tooltip" id="range-65">14.62–21.01</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">526.53<span role="tooltip" id="range-66">453.10–1006.55</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">38.6<span role="tooltip" id="range-67">32.8–85.9</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">18.3<span role="tooltip" id="range-68">14.9–29.7</span></span> | 2 |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">7.38<span role="tooltip" id="range-69">6.93–8.12</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">94.20<span role="tooltip" id="range-70">90.20–129.09</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">28.3<span role="tooltip" id="range-71">27.0–33.1</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">27.5<span role="tooltip" id="range-72">23.3–33.3</span></span> | 2 |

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
| <span data-stack="flamme">Flamme<small>6ddd63d</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">40<span role="tooltip" id="range-113">34–54</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">518<span role="tooltip" id="range-114">488–797</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">673<span role="tooltip" id="range-115">577–790</span></span> |
| <span data-stack="relay">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">41<span role="tooltip" id="range-116">38–70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">685<span role="tooltip" id="range-117">492–1079</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">605<span role="tooltip" id="range-118">583–1001</span></span> |
| <span data-stack="houdini">Houdini<small>2.0.13</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">468<span role="tooltip" id="range-119">410–706</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">681<span role="tooltip" id="range-120">642–1012</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">864<span role="tooltip" id="range-121">690–989</span></span> |
| <span data-stack="fate">Fate + GraphQL transport<small>2.3.1</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">235<span role="tooltip" id="range-122">205–315</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">635<span role="tooltip" id="range-123">590–769</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">693<span role="tooltip" id="range-124">622–798</span></span> |
| <span data-stack="apollo">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">489<span role="tooltip" id="range-125">438–1024</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">747<span role="tooltip" id="range-126">596–1380</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">703<span role="tooltip" id="range-127">651–1391</span></span> |
| <span data-stack="tada">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">351<span role="tooltip" id="range-128">322–455</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">673<span role="tooltip" id="range-129">616–950</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">738<span role="tooltip" id="range-130">684–988</span></span> |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 3.95 to 8.97. In separate CPU profiles of the first two workloads, graphql-js accounted for 30–41% of samples across the shared server and clients.

The timing run used Flamme at 6ddd63d, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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

The benchmark routes exercise only a slice of each client's capabilities. The table below compares the APIs you rely on as an application grows. See [Comparison with other clients](/parity) for full details and caveats (note that the survey page may reference earlier package releases than the exact versions pinned in Run details above).

<div class="benchmark-table" role="region" aria-label="Application features by stack" tabindex="0">

| Stack | Declaring and reading card data | Paging through cards | Updating before the server replies |
| --- | --- | --- | --- |
| **Flamme**<small data-version="flamme">6ddd63d</small> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| Relay<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| Houdini<small data-version="houdini">2.0.13</small> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| Fate + GraphQL<small data-version="fate">2.3.1</small> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| Codegen + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

GraphQL Code Generator and gql.tada generate document types only; [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply the transport and normalized cache in those rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) compiles views into GraphQL operations from a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">6ddd63d</small> |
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

The `submissions` task replays archived agent edits offline. Both `measure` and `lifecycle` print the path to a fresh JSON timing file. Run `pnpm exec moon run client-benchmark:evaluate` for DeepSeek (or append `-- --muse` for Muse Code). Use the source links under [Measurements](#measurements) to inspect the exact harness revision. To regenerate this page from new timing files, run `pnpm exec moon run client-benchmark:report -- --performance "$TIMING_FILE" --lifecycle "$LIFECYCLE_FILE"`, then verify with `pnpm exec moon run client-benchmark:check-report`.
