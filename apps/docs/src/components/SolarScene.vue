<script setup vapor lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { mountOptics } from '../observatory.js';

const canvas = ref<HTMLCanvasElement>();
const dust = Array.from({ length: 94 }, (_, index) => {
  const angle = index * 2.4;
  const radius = 90 + ((index * 83) % 244);
  return {
    x: Math.round(Math.cos(angle) * radius),
    y: Math.round(Math.sin(angle) * radius * 0.83),
    size: 0.5 + (index % 7) * 0.19,
  };
});
const owner = new AbortController();
const renderer = ref('');
const interactive = ref(false);
onMounted(() => {
  if (canvas.value && typeof IntersectionObserver !== 'undefined')
    mountOptics(canvas.value, false, owner, (name, canOrbit) => {
      renderer.value = name;
      interactive.value = canOrbit;
    });
});
onBeforeUnmount(() => owner.abort());
</script>

<template>
  <figure class="sun">
    <Transition name="genesis">
      <svg
        v-if="!renderer || renderer === 'HTML'"
        class="genesis"
        aria-hidden="true"
        viewBox="-400 -350 800 700"
        fill="none"
      >
        <defs>
          <radialGradient id="halo">
            <stop stop-color="#fff9b6" />
            <stop offset=".18" stop-color="#ffad25" stop-opacity=".93" />
            <stop offset=".43" stop-color="#ed520a" stop-opacity=".28" />
            <stop offset=".76" stop-color="#be3a58" stop-opacity=".08" />
            <stop offset="1" stop-color="#ad3061" stop-opacity="0" />
          </radialGradient>
          <radialGradient id="core" cx=".45" cy=".43" r=".58">
            <stop stop-color="white" />
            <stop offset=".52" stop-color="#fffede" />
            <stop offset=".8" stop-color="#fff583" />
            <stop offset=".94" stop-color="#ffaf22" />
            <stop offset="1" stop-color="#ff6810" />
          </radialGradient>
          <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
            <stop stop-color="#bc6518" />
            <stop offset=".25" stop-color="#ffcc7e" />
            <stop offset=".52" stop-color="#fffde5" />
            <stop offset=".7" stop-color="#e19532" />
            <stop offset="1" stop-color="#fe691e" />
          </linearGradient>
          <filter id="diffuse" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="13" />
          </filter>
          <filter id="stellar-gas" x="-25%" y="-25%" width="150%" height="150%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency=".012 .025"
              numOctaves="3"
              seed="9"
              result="gas"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="gas"
              scale="66"
              xChannelSelector="R"
              yChannelSelector="B"
            />
            <feGaussianBlur stdDeviation="3" />
          </filter>
          <path
            id="plume"
            pathLength="100"
            d="M-345 84C-313 -166 -30 -283 161 -159C307 -65 179 178 7 141C-109 116 -134 -16 -55 -58C16 -96 75 -39 41 13Q18 40 0 0"
          />
          <g id="whorl">
            <use href="#plume" stroke-width="31" opacity=".42" filter="url(#diffuse)" />
            <use href="#plume" stroke-width="10" opacity=".54" filter="url(#stellar-gas)" />
            <use
              v-for="n in 5"
              :key="n"
              href="#plume"
              :transform="'rotate(' + n * 2.3 + ') scale(' + (1 - n * 0.034) + ')'"
              :opacity="0.75 / n"
              :stroke-width="n % 2 ? 1.15 : 2.5"
            />
            <use href="#plume" class="infall" stroke-width="2.5" stroke-linecap="round" />
            <use
              href="#plume"
              class="infall sparks"
              stroke-width="4"
              stroke-linecap="round"
              transform="rotate(13) scale(.86)"
            />
          </g>
          <path
            id="flare"
            d="M0 -215C4 -10 8 -4 191 0C8 4 4 10 0 215C-4 10 -8 4 -191 0C-8 -4 -4 -10 0 -215"
            fill="white"
          />
          <path
            id="glint"
            d="M0 -17Q1 -1 13 0Q1 1 0 17Q-1 1 -13 0Q-1 -1 0 -17"
            fill="currentColor"
          />
        </defs>
        <circle r="326" fill="url(#halo)" />
        <g transform="rotate(-22)">
          <circle
            v-for="(dot, i) in dust"
            :key="i"
            :cx="dot.x"
            :cy="dot.y"
            :r="dot.size"
            :fill="i % 3 ? 'var(--metal)' : 'var(--sky)'"
            :opacity="0.28 + (i % 5) * 0.14"
          />
          <g transform="scale(1 .68)">
            <g class="nebula">
              <use href="#whorl" stroke="var(--sky)" />
              <use href="#whorl" stroke="var(--violet)" transform="rotate(110) scale(.94)" />
              <use
                href="#whorl"
                stroke="var(--accent-bright)"
                transform="rotate(230) scale(1.06)"
              />
            </g>
          </g>
          <g stroke="url(#ring)">
            <ellipse rx="257" ry="97" stroke-width="1.5" />
            <ellipse rx="271" ry="105" stroke-dasharray="1 8" stroke-width="2" />
            <ellipse rx="200" ry="188" stroke-width=".9" opacity=".55" />
            <ellipse rx="207" ry="197" stroke-dasharray="36 226 2 5 2 55" stroke-width="2" />
            <ellipse rx="118" ry="228" transform="rotate(-8)" opacity=".6" />
          </g>
          <circle r="199" class="corona" stroke="url(#ring)" stroke-width="3" />
          <g class="star">
            <circle r="182" fill="url(#halo)" />
            <circle r="80" stroke="#ffae23" stroke-width="24" filter="url(#stellar-gas)" />
            <circle r="72" fill="url(#core)" />
            <circle r="76" stroke="#ffefbc" stroke-width="1.5" />
            <circle r="83" stroke="#ffcca0" stroke-dasharray="1 2 22 8 1 5" />
            <use href="#flare" transform="rotate(22)" opacity=".92" />
            <use href="#flare" transform="rotate(67) scale(.68)" opacity=".72" />
            <ellipse
              rx="232"
              ry="14"
              transform="rotate(22)"
              fill="url(#halo)"
              filter="url(#diffuse)"
            />
            <ellipse rx="232" ry="1.3" transform="rotate(22)" fill="url(#ring)" opacity=".75" />
          </g>
          <path d="M-257 0 A257 97 0 0 0 257 0" stroke="url(#ring)" stroke-width="3" />
          <path d="M-248 0 A248 90 0 0 0 248 0" stroke="url(#ring)" />
          <g color="var(--text-strong)">
            <use href="#glint" transform="translate(218 -51) rotate(22)" />
            <use href="#glint" transform="translate(-165 73) rotate(22) scale(.73)" />
            <use href="#glint" transform="translate(58 193) rotate(22) scale(.55)" />
            <use href="#glint" transform="translate(-72 -186) rotate(22) scale(.6)" />
          </g>
        </g>
      </svg>
    </Transition>
    <canvas
      ref="canvas"
      :class="{ interactive }"
      :aria-label="
        interactive
          ? 'A turbulent sun suspended in metallic rings. Drag horizontally to orbit.'
          : 'A turbulent sun suspended in metallic rings.'
      "
    />
    <figcaption v-if="interactive && renderer && renderer !== 'HTML'">
      <svg
        width="23"
        height="15"
        viewBox="0 0 23 15"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d="m16 6 3 3 3-3M4 9a8 4 0 1 1 15-1" />
        <circle cx="11" cy="7" r="2" />
      </svg>
      <span>Drag to orbit</span> {{ renderer }}
    </figcaption>
  </figure>
</template>

<style scoped>
.sun {
  position: relative;
  margin: 0;
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: pan-y;
  cursor: auto;
  mask-image:
    linear-gradient(90deg, transparent, #000 20%, #000 96%, transparent),
    linear-gradient(0deg, transparent, #000 12%, #000 91%, transparent);
  mask-composite: intersect;
}
canvas.interactive {
  cursor: grab;
}
canvas.interactive:active {
  cursor: grabbing;
}
canvas:not([data-gpu]) {
  opacity: 0;
}
.genesis {
  position: absolute;
  inset: 0;
  height: 100%;
  width: 100%;
  pointer-events: none;
}
canvas,
.genesis-leave-active {
  transition: opacity 0.55s ease;
}
.genesis-leave-to {
  opacity: 0;
}
.nebula {
  animation: disc 18s linear infinite;
}
.infall {
  stroke-dasharray: 0.1 4 1.2 6 5 15 2 7 0.4 8 0.2 9 4 10 0.8 17 3 9.3;
  animation: stream 3s linear infinite;
}
.sparks {
  animation-duration: 4.5s;
  stroke-dasharray: 0.05 14 0.05 7 0.05 16 0.05 12.8;
}
.star {
  animation: fusion 5s ease-in-out infinite;
}
.corona {
  animation: wave 5s ease-out infinite;
}
@keyframes disc {
  to {
    transform: rotate(360deg);
  }
}
@keyframes stream {
  to {
    stroke-dashoffset: -100;
  }
}
@keyframes fusion {
  0%,
  100% {
    transform: scale(0.85);
  }
  42% {
    transform: scale(0.55);
  }
  51% {
    transform: scale(1.13);
    filter: brightness(1.24);
  }
  70% {
    transform: scale(1);
  }
}
@keyframes wave {
  0%,
  43% {
    transform: scale(0.23);
    opacity: 0;
  }
  49% {
    opacity: 1;
  }
  80%,
  100% {
    transform: scale(1.55);
    opacity: 0;
  }
}
figcaption {
  position: absolute;
  right: 8%;
  bottom: 4.5%;
  display: flex;
  align-items: center;
  gap: 0.7rem;
  color: var(--text-faint);
  font: 0.65rem var(--mono);
  letter-spacing: 0.09em;
  text-transform: uppercase;
  pointer-events: none;
}
figcaption span {
  padding-right: 0.8rem;
  border-right: 1px solid var(--border-strong);
}
@media (prefers-reduced-motion: reduce) {
  figcaption {
    display: none;
  }
  canvas {
    cursor: auto;
  }
}
@media (max-width: 54rem) {
  figcaption {
    display: none;
  }
  canvas {
    mask-image: linear-gradient(0deg, transparent, #000 13%, #000 90%, transparent);
  }
}
</style>
