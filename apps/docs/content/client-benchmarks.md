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

[Measured client harness ↗](https://github.com/Hebilicious/flamme/blob/e0093e80/benchmarks/clients/direct.ts) · [HTTP harness ↗](https://github.com/Hebilicious/flamme/blob/e0093e80/benchmarks/clients/replay.ts) · [Reproduction steps](#reproduce-the-comparison)

Tables show **medians**. Hover, tap or focus an underlined value for its minimum and maximum. Client, HTTP and build timings use 6 rotated batches at Flamme commit `e0093e80` (matching the SSR and reactive lifecycle measurements below). Operation times are batch averages. Overlapping ranges make close rankings unreliable.

### Direct client operations

Each batch records a real GraphQL exchange, then replays the responses with 5 fresh clients. Each client loads 32 cards and makes 8 edits. The harness verifies every request, checks each edit and times the final sweep of 32 cached cards. No cache read can issue a request.

The clocks include client adapters and their transport wrappers. They exclude client construction, response cloning, Hono, GraphQL server execution and correctness checks. Each stack uses its own generated documents or views.

<div class="benchmark-table" role="region" aria-label="Direct client operations" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cache read (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-1">17.44<span role="tooltip" id="range-1">14.31–20.36</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-2">15.85<span role="tooltip" id="range-2">15.47–18.15</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-3">1.54<span role="tooltip" id="range-3">1.48–1.80</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-4">62.97<span role="tooltip" id="range-4">57.51–72.89</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-5">46.56<span role="tooltip" id="range-5">42.52–91.23</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-6">5.09<span role="tooltip" id="range-6">4.96–5.36</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-7">150.64<span role="tooltip" id="range-7">138.85–168.08</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-8">160.36<span role="tooltip" id="range-8">146.96–213.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-9">3.84<span role="tooltip" id="range-9">3.39–8.33</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-10">189.02<span role="tooltip" id="range-10">185.75–212.24</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-11">207.75<span role="tooltip" id="range-11">199.12–255.67</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-12">3.45<span role="tooltip" id="range-12">3.13–4.17</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-13">374.86<span role="tooltip" id="range-13">359.41–406.49</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-14">406.03<span role="tooltip" id="range-14">369.84–435.32</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-15">4.27<span role="tooltip" id="range-15">4.00–12.28</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-16">80.17<span role="tooltip" id="range-16">76.58–109.92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-17">72.16<span role="tooltip" id="range-17">71.03–107.08</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-18">29.89<span role="tooltip" id="range-18">27.21–36.03</span></span> |

</div>

### HTTP applications

All **6 stacks** passed five HTTP workloads using Hono 4.13.23 and an in-process GraphQL server. Across 4,788 journeys, the server handled 162,864 resolver calls. The apps served **555,264 cached reads** without a transport request. These timings include routing and response handling.

<div class="benchmark-table" role="region" aria-label="Complete workflows" tabindex="0">

| Stack | Two cards (ms) | Repeated edits (ms) |
| --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-19">0.98<span role="tooltip" id="range-19">0.95–1.16</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-20">12.12<span role="tooltip" id="range-20">11.64–12.46</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-21">1.45<span role="tooltip" id="range-21">1.40–1.48</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-22">16.09<span role="tooltip" id="range-22">15.80–17.55</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-23">1.75<span role="tooltip" id="range-23">1.72–1.80</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-24">19.39<span role="tooltip" id="range-24">19.16–20.69</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-25">1.68<span role="tooltip" id="range-25">1.65–1.70</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-26">18.76<span role="tooltip" id="range-26">18.06–22.45</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-27">2.83<span role="tooltip" id="range-27">2.74–2.90</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-28">28.90<span role="tooltip" id="range-28">28.18–29.07</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-29">1.51<span role="tooltip" id="range-29">1.49–1.55</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-30">17.02<span role="tooltip" id="range-30">16.54–18.20</span></span> |

</div>

### Route costs with 32 cards

The load and cached GET include JSON decoding. The PATCH includes the mutation response and cache update.

<div class="benchmark-table" role="region" aria-label="Costs by route" tabindex="0">

| Stack | Load (µs) | Rename (µs) | Cached GET (µs) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-31">255<span role="tooltip" id="range-31">243–260</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-32">251<span role="tooltip" id="range-32">247–258</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-33">41<span role="tooltip" id="range-33">40–43</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-34">356<span role="tooltip" id="range-34">348–384</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-35">316<span role="tooltip" id="range-35">308–361</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-36">46<span role="tooltip" id="range-36">45–51</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-37">431<span role="tooltip" id="range-37">412–452</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-38">423<span role="tooltip" id="range-38">409–465</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-39">47<span role="tooltip" id="range-39">47–54</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-40">421<span role="tooltip" id="range-40">405–516</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-41">401<span role="tooltip" id="range-41">380–461</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-42">44<span role="tooltip" id="range-42">41–46</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-43">627<span role="tooltip" id="range-43">612–634</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-44">647<span role="tooltip" id="range-44">634–681</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-45">78<span role="tooltip" id="range-45">73–81</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-46">337<span role="tooltip" id="range-46">329–362</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-47">360<span role="tooltip" id="range-47">333–380</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-48">77<span role="tooltip" id="range-48">72–83</span></span> |

</div>

### Warm server and larger caches

The server parses and validates each query and mutation once during warmup. Every request still runs the resolvers. Each journey starts with an empty client cache, loads every card, makes 8 edits and checks the results. The document count shows distinct GraphQL sources validated during the large warmup. The cached GET column covers 1,008 reads per large journey. A separate sustained run uses 1 warmup journey and 1 timed journey per batch, with 12 full cache sweeps after eight edits. Both GET timings include the HTTP response and JSON decoding.

<div class="benchmark-table" role="region" aria-label="Warm server workloads" tabindex="0">

| Stack | 32 cards (ms) | 1,000 cards (ms) | Cached GET (µs) | Sustained GET (µs) | Documents |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-49">3.43<span role="tooltip" id="range-49">3.33–3.68</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-50">34.99<span role="tooltip" id="range-50">34.52–37.52</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-51">9.9<span role="tooltip" id="range-51">9.2–10.4</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-52">9.0<span role="tooltip" id="range-52">8.5–9.7</span></span> | 2 |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-53">6.73<span role="tooltip" id="range-53">6.60–7.21</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-54">187.98<span role="tooltip" id="range-54">182.53–213.72</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-55">13.0<span role="tooltip" id="range-55">12.7–16.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-56">12.1<span role="tooltip" id="range-56">11.6–13.6</span></span> | 2 |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-57">9.71<span role="tooltip" id="range-57">9.33–10.17</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-58">152.99<span role="tooltip" id="range-58">147.65–176.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-59">16.2<span role="tooltip" id="range-59">15.7–20.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-60">13.6<span role="tooltip" id="range-60">13.2–14.9</span></span> | 2 |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-61">8.60<span role="tooltip" id="range-61">8.23–11.35</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-62">125.04<span role="tooltip" id="range-62">115.84–154.05</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-63">12.1<span role="tooltip" id="range-63">11.8–14.0</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-64">10.7<span role="tooltip" id="range-64">10.5–11.6</span></span> | 1,008 |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-65">15.56<span role="tooltip" id="range-65">15.09–16.46</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-66">496.55<span role="tooltip" id="range-66">483.59–526.04</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-67">36.9<span role="tooltip" id="range-67">35.4–40.1</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-68">16.3<span role="tooltip" id="range-68">15.2–17.0</span></span> | 2 |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-69">7.22<span role="tooltip" id="range-69">6.89–7.38</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-70">92.24<span role="tooltip" id="range-70">89.41–93.36</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-71">27.4<span role="tooltip" id="range-71">26.2–28.3</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-72">26.3<span role="tooltip" id="range-72">25.9–26.8</span></span> | 2 |

</div>

### Server rendering and hydration

After fetching 128 cards, the server reads them from cache, renders an HTML list and embeds the serialized state. Restore includes creating a fresh client from the embedded JSON and loading every card again. All six clients made zero transport requests during restore. These measurements exclude prefetch and browser DOM work.

Flamme shares repeated field names across records with `serializeJSON` and restores them with `createSSRClient`. Restored loads go through `client.query` with the same cache policy as initial loads. Each stack uses its own snapshot format and query API.

<div class="benchmark-table" role="region" aria-label="SSR and hydration" tabindex="0">

| Stack | Render (ms) | State (bytes) | Restore (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-73">0.23<span role="tooltip" id="range-73">0.17–0.35</span></span> | 8,321 | <span class="bench-median" tabindex="0" aria-describedby="range-74">0.53<span role="tooltip" id="range-74">0.43–1.30</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-75">0.33<span role="tooltip" id="range-75">0.31–1.58</span></span> | 12,980 | <span class="bench-median" tabindex="0" aria-describedby="range-76">0.88<span role="tooltip" id="range-76">0.76–2.34</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-77">0.38<span role="tooltip" id="range-77">0.32–1.48</span></span> | 11,534 | <span class="bench-median" tabindex="0" aria-describedby="range-78">7.64<span role="tooltip" id="range-78">6.47–9.53</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-79">0.85<span role="tooltip" id="range-79">0.59–1.88</span></span> | 43,892 | <span class="bench-median" tabindex="0" aria-describedby="range-80">2.13<span role="tooltip" id="range-80">1.71–5.34</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-81">1.77<span role="tooltip" id="range-81">1.50–3.12</span></span> | 13,449 | <span class="bench-median" tabindex="0" aria-describedby="range-82">4.39<span role="tooltip" id="range-82">3.89–7.20</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-83">1.46<span role="tooltip" id="range-83">1.34–3.04</span></span> | 14,633 | <span class="bench-median" tabindex="0" aria-describedby="range-84">3.21<span role="tooltip" id="range-84">2.90–8.66</span></span> |

</div>

The state column compares the encodings each app ships. A separate control alternated the two Flamme encodings over 42 pairs with identical cache reads, markup checks and mutation assertions. Plain snapshot JSON used 11,629 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-85">0.26<span role="tooltip" id="range-85">0.23–1.45</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-86">0.43<span role="tooltip" id="range-86">0.38–1.06</span></span> ms to restore. Compact JSON used 8,321 bytes, <span class="bench-median" tabindex="0" aria-describedby="range-87">0.17<span role="tooltip" id="range-87">0.16–0.23</span></span> ms to render, <span class="bench-median" tabindex="0" aria-describedby="range-88">0.41<span role="tooltip" id="range-88">0.39–0.99</span></span> ms to restore. This isolates the encoding choice within Flamme. Other stacks could also benefit from custom compression.

### Reactive updates and optimistic edits

Of 159 subscribers, 32 watch the edited card. The other 127 each watch a different card. Fan-out measures one mutation through completion. Every affected subscriber received a callback and no unrelated subscriber did. A client can emit more than once per subscriber.

<div class="benchmark-table" role="region" aria-label="Reactive and optimistic mutations" tabindex="0">

| Stack | Fan-out (µs) | Callbacks | Pending (µs) | Commit (µs) | Rollback (µs) |
| --- | --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-89">219<span role="tooltip" id="range-89">176–325</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-90">25<span role="tooltip" id="range-90">20–93</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-91">190<span role="tooltip" id="range-91">164–412</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-92">310<span role="tooltip" id="range-92">265–1681</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-93">325<span role="tooltip" id="range-93">279–2689</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-94">98<span role="tooltip" id="range-94">84–248</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-95">374<span role="tooltip" id="range-95">332–2762</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-96">457<span role="tooltip" id="range-96">401–2642</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-97">504<span role="tooltip" id="range-97">402–751</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-98">137<span role="tooltip" id="range-98">115–244</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-99">533<span role="tooltip" id="range-99">463–1881</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-100">593<span role="tooltip" id="range-100">503–844</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-101">448<span role="tooltip" id="range-101">368–1214</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-102">161<span role="tooltip" id="range-102">119–349</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-103">402<span role="tooltip" id="range-103">341–1305</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-104">521<span role="tooltip" id="range-104">444–1286</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-105">1668<span role="tooltip" id="range-105">1336–3237</span></span> | 32 | <span class="bench-median" tabindex="0" aria-describedby="range-106">719<span role="tooltip" id="range-106">613–1195</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-107">1807<span role="tooltip" id="range-107">1520–2978</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-108">1897<span role="tooltip" id="range-108">1535–3437</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-109">415<span role="tooltip" id="range-109">336–1537</span></span> | 64 | <span class="bench-median" tabindex="0" aria-describedby="range-110">120<span role="tooltip" id="range-110">94–199</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-111">428<span role="tooltip" id="range-111">349–742</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-112">568<span role="tooltip" id="range-112">457–1341</span></span> |

</div>

Pending measures the time to observe the optimistic title on the successful edit while the transport waits. Commit and rollback include the pending read and the server response. The server returns a different title on success and a GraphQL error on rejection. Both paths must leave all 128 cards correct. Each stack ran one warmup and 42 measured passes (seven full rotations) in rotated order in one process on Intel(R) Core(TM) Ultra 9 185H with Node v22.23.2 at e0093e80.

### Clean builds

Each batch generates artifacts in a clean app, then runs `pnpm exec tsc --strict --noEmit` with TypeScript 7.1.2 in separate processes, app first. App tsc checks Hono 4.13.23 routes. Client tsc checks the lifecycle adapter, including subscriptions and optimistic updates. A file audit excludes Hono and the app entry point from the client check. Removing the title breaks both checks for every stack. Times include startup. The programs cover different code, so their difference cannot measure Hono overhead.

<div class="benchmark-table" role="region" aria-label="Clean build timings" tabindex="0">

| Stack | Generate (ms) | Client tsc (ms) | App tsc (ms) |
| --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-113">41<span role="tooltip" id="range-113">39–75</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-114">86<span role="tooltip" id="range-114">79–92</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-115">93<span role="tooltip" id="range-115">83–110</span></span> |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-116">44<span role="tooltip" id="range-116">43–53</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-117">92<span role="tooltip" id="range-117">82–102</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-118">101<span role="tooltip" id="range-118">86–110</span></span> |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-119">402<span role="tooltip" id="range-119">388–486</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-120">108<span role="tooltip" id="range-120">97–146</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-121">113<span role="tooltip" id="range-121">103–122</span></span> |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small>2.3.1</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-122">254<span role="tooltip" id="range-122">230–280</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-123">96<span role="tooltip" id="range-123">93–111</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-124">100<span role="tooltip" id="range-124">96–109</span></span> |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small>CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-125">477<span role="tooltip" id="range-125">453–513</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-126">97<span role="tooltip" id="range-126">90–101</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-127">103<span role="tooltip" id="range-127">95–113</span></span> |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-128">119<span role="tooltip" id="range-128">108–128</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-129">103<span role="tooltip" id="range-129">99–111</span></span> | <span class="bench-median" tabindex="0" aria-describedby="range-130">105<span role="tooltip" id="range-130">101–121</span></span> |

</div>

### Client bundle size

Each stack’s `adapter.ts` (including its generated documents, normalized cache, subscriptions, optimistic rollback, and SSR snapshot helpers, with Hono and the GraphQL server excluded) is bundled for the browser (`es2022`, `NODE_ENV=production`, tree-shaken and minified via Vite/Rolldown) and compressed with level-9 gzip.

<div class="benchmark-table" role="region" aria-label="Client bundle size" tabindex="0">

| Stack | Minified (kB) | Gzip (kB) | Minified (bytes) | Gzip (bytes) |
| --- | --- | --- | --- | --- |
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small>e0093e80</small></span></span> | 68.9 | 18.0 | 70,528 | 18,401 |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small>tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | 78.6 | 21.9 | 80,493 | 22,406 |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small>2.0.13</small></span></span> | 89.5 | 23.6 | 91,643 | 24,206 |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small>Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | 243.1 | 55.7 | 248,886 | 57,059 |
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

Each batch warmed up on 25 two-card journeys and timed 100. For repeated edits it warmed up on 1 and timed 5. With a warm server, the 32-card workload used 5 warmups and 25 timed journeys. The 1,000-card workload used 1 warmup and 2 timed journeys. Node v22.23.2 ran on an Intel(R) Core(TM) Ultra 9 185H. The one-minute load average went from 6.71 to 3.32. In separate CPU profiles of the first two workloads, graphql-js accounted for 28–45% of samples across the shared server and clients.

The timing run used Flamme at e0093e80, Relay Compiler 21.0.1 and Runtime 21.0.1, Houdini 2.0.13, Fate 2.3.1, Codegen CLI 8.0.0 with client preset 7.0.1 and Apollo Client 4.3.9, and gql.tada 1.11.6 with urql core 6.0.4 and Graphcache 9.0.3.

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
| <span data-stack="flamme"><img class="stack-icon" src="/icons/stacks/flamme.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Flamme<small data-version="flamme">e0093e80</small></span></span> | Runtime masking, fragment arguments and multiple bindings via `@as` | Cursor or offset pages, with separate windows or a merged list | Rollback and automatic replacement of temporary IDs |
| <span data-stack="relay"><img class="stack-icon" src="/icons/stacks/relay.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Relay Compiler + Relay Runtime<small data-version="relay">Compiler 21.0.1 · Runtime 21.0.1</small></span></span> | Masked references, fragment arguments and `@alias` | Cursor pagination on a fragment | Optimistic layers, with restrictions for incremental operations |
| <span data-stack="houdini"><img class="stack-icon" src="/icons/stacks/houdini.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Houdini<small data-version="houdini">2.0.13</small></span></span> | Runtime masking and arguments, one binding per fragment on a record | Cursor and offset pagination | Temporary IDs and rollback. Repeat spread fields in the optimistic selection |
| <span data-stack="fate"><img class="stack-icon" src="/icons/stacks/fate.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">Fate + GraphQL transport<small data-version="fate">2.3.1</small></span></span> | Typed views that Fate converts into GraphQL operations | List views over Relay connections | Pending updates replay over confirmed data and roll back on failure |
| <span data-stack="apollo"><img class="stack-icon" src="/icons/stacks/apollo.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">GraphQL Code Generator + Apollo Client<small data-version="apollo">CLI 8.0.0 · Preset 7.0.1 · Apollo 4.3.9</small></span></span> | Generated documents and type-level masking. Apollo also offers opt-in runtime masking | Apollo field policies for Relay connections or offsets | Apollo's optimistic response |
| <span data-stack="tada"><img class="stack-icon" src="/icons/stacks/tada.svg" alt="" width="18" height="18" loading="lazy" /><span class="stack-text">gql.tada + urql + Graphcache<small data-version="tada">tada 1.11.6 · urql 6.0.4 · Graphcache 9.0.3</small></span></span> | Inferred types and type-level masking | Graphcache field resolvers for cursor or offset pages | Graphcache optimistic resolvers |

</div>

GraphQL Code Generator and gql.tada generate document types only; [Apollo Client](https://www.apollographql.com/docs/react/caching/overview) and [Graphcache](https://urql.dev/docs/graphcache/) supply the transport and normalized cache in those rows. [Fate's GraphQL transport](https://fate.technology/integrations/graphql) compiles views into GraphQL operations from a schema mapping.

## What Flamme adds to the card screen

<div class="benchmark-table" role="region" aria-label="Flamme features" tabindex="0">

| When the app needs to… | What Flamme provides <small data-version="flamme">e0093e80</small> |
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
