---
title: "Client benchmark results"
group: "Start here"
order: 5
slug: "client-benchmarks"
---

# Client benchmark results

Side-by-side runtime, SSR, cache, codegen, and TypeScript benchmarks comparing Flamme against Relay, Houdini, Fate, Apollo Client, and urql + Graphcache on the same GraphQL card workload.

## Measurements

::: note Methodology and scope caveats
- **Node-only execution:** Every timing below runs in Node with an in-process GraphQL server and Hono routes, excluding browser network latency and Vue, React, or Svelte DOM rendering.
- **Scalar-only fast path:** The card workload selects unconditional scalar fields (`id`, `title`), where Flamme uses its compiled `scalarKeys` fast path; nested selections, aliases, and field arguments fall back to general traversal.
- **Transport harness difference:** Apollo Client and Fate run through Fetch adapters, while Flamme, Relay, Houdini, and urql invoke the in-process GraphQL service directly.
- **Bundle scope:** Flamme uses `@flamme-graphql/runtime/core`. The [measured adapter](#client-bundle-size) includes normalized caching, masking, fragment subscriptions, optimistic updates and SSR snapshots. The full runtime adds stores, plugins, named lists, pagination and incremental delivery.
:::

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/261fa28d/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/261fa28d/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches at Flamme commit `261fa28d` (matching the SSR and reactive lifecycle measurements below). Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">22.18<span role="tooltip" id="range-1">17.40–28.72</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">22.58<span role="tooltip" id="range-2">18.51–25.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.68<span role="tooltip" id="range-3">1.65–7.95</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">51.41<span role="tooltip" id="range-4">50.30–61.02</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">37.62<span role="tooltip" id="range-5">35.58–58.12</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">3.77<span role="tooltip" id="range-6">3.56–8.65</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">120.53<span role="tooltip" id="range-7">111.98–128.85</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">138.17<span role="tooltip" id="range-8">119.13–180.31</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">2.84<span role="tooltip" id="range-9">2.50–3.44</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">156.84<span role="tooltip" id="range-10">153.53–186.79</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">174.69<span role="tooltip" id="range-11">162.69–204.50</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.57<span role="tooltip" id="range-12">2.69–4.40</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">290.45<span role="tooltip" id="range-13">285.24–308.16</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">330.13<span role="tooltip" id="range-14">312.77–359.75</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">3.06<span role="tooltip" id="range-15">2.91–3.27</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">61.46<span role="tooltip" id="range-16">60.15–93.45</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">68.90<span role="tooltip" id="range-17">60.51–98.47</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">21.18<span role="tooltip" id="range-18">19.75–35.05</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">0.86<span role="tooltip" id="range-19">0.79–0.91</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">7.80<span role="tooltip" id="range-20">6.52–9.20</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.20<span role="tooltip" id="range-21">1.13–1.27</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">12.63<span role="tooltip" id="range-22">12.05–14.11</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.43<span role="tooltip" id="range-23">1.36–1.52</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">14.65<span role="tooltip" id="range-24">14.43–16.38</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.36<span role="tooltip" id="range-25">1.31–1.52</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">12.18<span role="tooltip" id="range-26">12.03–12.65</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.27<span role="tooltip" id="range-27">2.20–2.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">19.67<span role="tooltip" id="range-28">19.38–19.98</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.30<span role="tooltip" id="range-29">1.27–1.32</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">11.30<span role="tooltip" id="range-30">10.92–11.68</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">171<span role="tooltip" id="range-31">139–201</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">175<span role="tooltip" id="range-32">163–225</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">17<span role="tooltip" id="range-33">14–18</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">298<span role="tooltip" id="range-34">283–335</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">258<span role="tooltip" id="range-35">240–304</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">21<span role="tooltip" id="range-36">20–23</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">338<span role="tooltip" id="range-37">319–379</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">347<span role="tooltip" id="range-38">321–389</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">23<span role="tooltip" id="range-39">21–30</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">279<span role="tooltip" id="range-40">276–287</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">281<span role="tooltip" id="range-41">270–307</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">19<span role="tooltip" id="range-42">17–21</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">439<span role="tooltip" id="range-43">433–448</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">465<span role="tooltip" id="range-44">431–479</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">40<span role="tooltip" id="range-45">38–44</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">236<span role="tooltip" id="range-46">228–246</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">243<span role="tooltip" id="range-47">233–267</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">39<span role="tooltip" id="range-48">37–41</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">2.34<span role="tooltip" id="range-49">2.07–2.73</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">39.00<span role="tooltip" id="range-50">36.91–48.67</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">10.2<span role="tooltip" id="range-51">9.6–12.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">7.3<span role="tooltip" id="range-52">7.0–8.1</span></span> | 2 |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">3.87<span role="tooltip" id="range-53">3.53–4.28</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">158.21<span role="tooltip" id="range-54">154.94–169.73</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">13.6<span role="tooltip" id="range-55">12.4–15.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">9.4<span role="tooltip" id="range-56">9.0–9.7</span></span> | 2 |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">5.80<span role="tooltip" id="range-57">5.59–6.27</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">131.60<span role="tooltip" id="range-58">127.50–142.18</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">15.1<span role="tooltip" id="range-59">14.2–15.8</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">10.4<span role="tooltip" id="range-60">9.6–11.1</span></span> | 2 |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">5.78<span role="tooltip" id="range-61">5.67–6.42</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">119.76<span role="tooltip" id="range-62">116.16–142.82</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">11.7<span role="tooltip" id="range-63">10.6–13.2</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">9.0<span role="tooltip" id="range-64">8.8–9.4</span></span> | 1,008 |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">11.53<span role="tooltip" id="range-65">11.33–12.46</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">445.82<span role="tooltip" id="range-66">434.95–506.02</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">33.1<span role="tooltip" id="range-67">32.6–43.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">13.0<span role="tooltip" id="range-68">12.6–15.8</span></span> | 2 |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">4.27<span role="tooltip" id="range-69">4.21–5.87</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">89.37<span role="tooltip" id="range-70">86.45–123.53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">28.1<span role="tooltip" id="range-71">27.6–36.2</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">22.0<span role="tooltip" id="range-72">20.8–22.6</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and restores them with `createSSRClient`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.23<span role="tooltip" id="range-73">0.19–0.37</span></span> | 8,321 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.49<span role="tooltip" id="range-74">0.45–1.35</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.36<span role="tooltip" id="range-75">0.31–1.29</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.92<span role="tooltip" id="range-76">0.77–1.25</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.39<span role="tooltip" id="range-77">0.32–0.91</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">6.09<span role="tooltip" id="range-78">5.60–9.56</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">1.15<span role="tooltip" id="range-79">0.85–2.05</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.86<span role="tooltip" id="range-80">2.41–4.06</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.77<span role="tooltip" id="range-81">1.53–3.51</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.55<span role="tooltip" id="range-82">4.02–7.72</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.57<span role="tooltip" id="range-83">1.31–2.50</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.21<span role="tooltip" id="range-84">2.88–8.85</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,629 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.24<span role="tooltip" id="range-85">0.19–0.84</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.45<span role="tooltip" id="range-86">0.40–0.59</span></span> ms to restore. Compact JSON used 8,321 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.19<span role="tooltip" id="range-87">0.17–0.30</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.44<span role="tooltip" id="range-88">0.39–1.19</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">195<span role="tooltip" id="range-89">168–898</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">27<span role="tooltip" id="range-90">21–48</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">186<span role="tooltip" id="range-91">164–327</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">290<span role="tooltip" id="range-92">261–511</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">302<span role="tooltip" id="range-93">256–1190</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">101<span role="tooltip" id="range-94">85–221</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">371<span role="tooltip" id="range-95">316–682</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">450<span role="tooltip" id="range-96">397–1410</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">435<span role="tooltip" id="range-97">352–2419</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">115<span role="tooltip" id="range-98">97–1736</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">462<span role="tooltip" id="range-99">410–2543</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">506<span role="tooltip" id="range-100">459–907</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">447<span role="tooltip" id="range-101">357–820</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">155<span role="tooltip" id="range-102">133–343</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">403<span role="tooltip" id="range-103">348–848</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">488<span role="tooltip" id="range-104">449–788</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1512<span role="tooltip" id="range-105">1185–7949</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">719<span role="tooltip" id="range-106">533–2104</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1732<span role="tooltip" id="range-107">1338–3124</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1705<span role="tooltip" id="range-108">1356–3027</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">389<span role="tooltip" id="range-109">337–686</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">108<span role="tooltip" id="range-110">83–267</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">375<span role="tooltip" id="range-111">309–1738</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">495<span role="tooltip" id="range-112">428–1552</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v26.15.1 at 261fa28d.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 7.1.2 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">76<span role="tooltip" id="range-113">73–81</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">90<span role="tooltip" id="range-114">83–100</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">89<span role="tooltip" id="range-115">85–111</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">43<span role="tooltip" id="range-116">41–52</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">82<span role="tooltip" id="range-117">79–93</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">89<span role="tooltip" id="range-118">83–104</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">360<span role="tooltip" id="range-119">349–365</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">101<span role="tooltip" id="range-120">93–122</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">103<span role="tooltip" id="range-121">99–117</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">222<span role="tooltip" id="range-122">218–229</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">91<span role="tooltip" id="range-123">87–95</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">95<span role="tooltip" id="range-124">92–117</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">427<span role="tooltip" id="range-125">423–527</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">97<span role="tooltip" id="range-126">94–166</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">103<span role="tooltip" id="range-127">97–202</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">104<span role="tooltip" id="range-128">101–114</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">99<span role="tooltip" id="range-129">96–109</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">101<span role="tooltip" id="range-130">98–126</span></span> |

</div>

### Client bundle size

Each stack’s `adapter.ts` (including its generated documents, normalized cache, subscriptions, optimistic rollback, and SSR snapshot helpers, with Hono and the GraphQL server excluded) is bundled for the browser (`es2022`, `NODE_ENV=production`, tree-shaken and minified via Vite/Rolldown) and compressed with level-9 gzip.

<div class="benchmark-table" role="region" aria-label="Client bundle size" tabindex="0">

| Stack | Minified (kB) | Gzip (kB) | Minified (bytes) | Gzip (bytes) |
| --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>261fa28d</small></span></span> | 68.9 | 18.0 | 70,528 | 18,400 |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | 78.6 | 21.9 | 80,493 | 22,405 |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | 89.5 | 23.6 | 91,643 | 24,205 |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | 243.1 | 55.7 | 248,886 | 57,060 |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | 250.0 | 60.2 | 255,984 | 61,646 |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | 284.6 | 74.7 | 291,456 | 76,497 |

</div>

### Coding-agent results

These archived runs were captured in an earlier coding-agent cohort (Flamme `107a7d1`) against the same competitor package versions and gave each agent one attempt per stack. Input and cache reads follow each provider’s accounting. Compare stacks within a cohort. A single attempt cannot establish which stack consistently uses fewer tokens.

#### DeepSeek Harness

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. 0.3.0-rc.1 ran opencode-go/deepseek-v4.1-flash at max effort.

<div class="benchmark-table" role="region" aria-label="DeepSeek Harness outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>107a7d1</small></span></span> | Passed | completed | 14 | 90.5 | 34,940 | 332,416 | 5,076 |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | Passed | completed | 17 | 96.9 | 30,075 | 374,656 | 5,506 |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | Passed | completed | 19 | 149.6 | 43,263 | 515,712 | 10,940 |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | Passed | completed | 24 | 210.1 | 70,428 | 1,056,000 | 12,823 |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | Passed | completed | 10 | 90.9 | 25,902 | 187,904 | 5,095 |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | Passed | completed | 9 | 75.1 | 25,363 | 164,864 | 4,722 |

</div>

#### Muse Code

**6 of 6 submissions passed** clean generation, strict typechecking and the two-card replay. Muse Code 1.4.28 (1.4.28-R10562.1) ran muse-spark-1.3 at high effort.

<div class="benchmark-table" role="region" aria-label="Muse Code outcomes and tokens" tabindex="0">

| Stack | Replay | Run | Calls | Seconds | Input | Cache read | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>107a7d1</small></span></span> | Passed | completed | 20 | 100.3 | 991,149 | 934,484 | 6,191 |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | Passed | completed | 11 | 53.4 | 414,882 | 340,729 | 2,799 |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | Passed | completed | 16 | 81.7 | 645,193 | 542,766 | 5,090 |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | Passed | completed | 25 | 124.3 | 1,281,374 | 1,184,167 | 6,067 |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | Passed | completed | 16 | 65.4 | 655,525 | 569,119 | 4,675 |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | Passed | completed | 11 | 54.1 | 416,385 | 343,161 | 3,155 |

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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v26.15.1 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 22.35 to 5.16. In separate CPU profiles of the first two workloads, graphql-js accounted for 33–50% of samples across the shared server and clients.

The timing run used Flamme at 261fa28d, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small data-version="flamme">261fa28d</small></span></span> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small data-version="houdini">2.0.13</small></span></span> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small data-version="fate">2.3.1</small></span></span> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

GraphQL Code Generator and gql.tada generate document types only; [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply the transport and normalized cache in those rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) compiles views into GraphQL operations from a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">261fa28d</small> |
| --- | --- |
| Load a card and its surrounding layout | The [route compiler](/routing#what-a-navigation-issues) binds URL parameters and combines compatible page and layout documents into one request. Conflicts fall back to separate loaders. |
| Show a thumbnail and a large image on the same card | Bind the [same fragment twice](/fragments#fragment-arguments) with different arguments. Each alias keeps its own typed reference and cache subscription. |
| Insert a card while its server ID is pending | [Optimistic keys](/directives#optimistickey) let the cache replace the temporary ID in records, links and lists when the response arrives. |
| Render the title before a slow activity feed | [Incremental delivery](/directives#defer) merges deferred fields and streamed items into the cache. During [server rendering](/ssr#defer-and-stream-during-ssr), route loaders settle on the first payload while `useAwaitedQuery` waits for all patches. |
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
