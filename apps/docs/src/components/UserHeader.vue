<script setup lang="ts">
defineProps<{ fields: string[]; error: string }>();
</script>

<template>
  <button type="button" class="profile" :class="{ error }" aria-label="Inspect UserHeader">
    <svg
      class="skyline"
      viewBox="0 0 600 180"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="dusk" x2="0" y2="1">
          <stop stop-color="#191736" />
          <stop offset=".4" stop-color="#57488b" />
          <stop offset=".72" stop-color="#ef937c" />
          <stop offset="1" stop-color="#ffca82" />
        </linearGradient>
        <radialGradient id="afterglow">
          <stop stop-color="#ffedb6" />
          <stop offset=".4" stop-color="#ff935e" stop-opacity=".62" />
          <stop offset="1" stop-color="#f08164" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="eclipse">
          <stop stop-color="#111124" />
          <stop offset="1" stop-color="#131426" stop-opacity="0" />
        </linearGradient>
        <pattern id="stars" width="139" height="67" patternUnits="userSpaceOnUse" fill="#fff">
          <circle cx="17" cy="24" r=".7" />
          <circle cx="55" cy="37" r=".5" />
          <circle cx="32" cy="63" r=".9" />
          <circle cx="123" cy="16" r="1" />
          <circle cx="80" cy="9" r=".6" />
          <circle cx="104" cy="56" r=".6" />
        </pattern>
      </defs>
      <path fill="url(#dusk)" d="M0 0h600v180H0z" />
      <path fill="url(#stars)" d="M0 0h600v136H0z" />
      <circle cx="463" cy="107" r="139" fill="url(#afterglow)" />
      <circle cx="463" cy="107" r="48" fill="#ffebb2" />
      <g stroke="#fff2cf" fill="none" opacity=".6">
        <circle cx="463" cy="107" r="56" stroke-dasharray="1 3" />
        <circle cx="463" cy="107" r="88" stroke-opacity=".4" />
        <ellipse cx="463" cy="107" rx="153" ry="25" transform="rotate(-24 463 107)" />
        <circle cx="554" cy="47" r="3" fill="#fff" />
      </g>
      <path
        fill="#935779"
        d="M0 107L214 88l64 18 32-7 51 22 19-4 33 10 30-19 10 6 46-24 24 18 34-18 43 12v78H0Z"
      />
      <path
        fill="#483661"
        d="M0 88l246 14 25-17 43 22 15-2 75 34 27-12 17 5 17-14 10 2 62-43 20 9 43-27v121H0Z"
      />
      <path fill="#2a234c" d="M0 62l295 57 16-7 78 41 31-8 33 7 54-36 16 3 46-37 31 5v93H0Z" />
      <path fill="#151528" d="M0 82l292 34 55 32 44 8 40 17 63-17 38-24 21-2 47-35v85H0Z" />
      <path fill="url(#eclipse)" d="M0 0h420v180H0z" />
    </svg>
    <svg
      v-if="fields.includes('avatarUrl')"
      viewBox="0 0 100 100"
      class="portrait"
      role="img"
      aria-label="Mina’s astronaut avatar"
    >
      <defs>
        <linearGradient id="helmet" x2=".8" y2="1">
          <stop stop-color="#fffde6" />
          <stop offset=".55" stop-color="#ffe1ac" />
          <stop offset="1" stop-color="#d8805a" />
        </linearGradient>
        <linearGradient id="visor" x2="0" y2="1">
          <stop stop-color="#201938" />
          <stop offset=".6" stop-color="#483d71" />
          <stop offset="1" stop-color="#b47289" />
        </linearGradient>
      </defs>
      <circle cx="50" cy="50" r="50" fill="#d89172" />
      <circle cx="50" cy="45" r="46" fill="#ffbf78" />
      <path fill="#63374c" d="M12 100v-18Q12 68 50 68T88 82v18" />
      <path fill="url(#helmet)" d="M17 100Q20 72 50 72T83 100" />
      <g stroke="#4a2a45" stroke-width="3">
        <rect x="16" y="40" width="68" height="22" rx="6" fill="#f58b53" />
        <rect x="21" y="14" width="59" height="63" rx="28" fill="url(#helmet)" />
        <rect x="29" y="32" width="48" height="34" rx="16" fill="url(#visor)" />
      </g>
      <path
        d="M35 46q2-9 15-9m-8-14q5-3 13-2"
        fill="none"
        stroke="#fff"
        stroke-width="4"
        stroke-linecap="round"
        opacity=".82"
      />
      <path fill="#f7a66e" d="m30 53 12-4 13 7 12-5 8 3q-6 13-26 10-15 0-19-11" />
      <path fill="#281c42" d="m33 57 11 1 8-5 6 4 8-2 6 3q-5 8-24 6-10 0-15-7" />
      <path fill="#fff" d="m63 37 1.4 5L69 44l-4.6 1.3L63 50l-1.4-4.7L57 44l4.6-2Z" />
      <path d="M28 83q20 10 45-1M50 88v12" stroke="#9c5749" stroke-width="4" fill="none" />
    </svg>
    <span class="identity">
      <strong>Mina Chen</strong>
      <span v-if="fields.includes('login')" class="login">@minachen</span>
      <span v-if="fields.includes('bio')" class="bio">Building offline tools for Vue.</span>
    </span>
    <span class="owner">{{ error ? error.split(' ')[0] : 'UserHeader.vue' }}</span>
  </button>
</template>

<style scoped>
.profile {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  gap: 1.2rem;
  padding: 1.6rem;
  border: 0;
  text-align: left;
  border-radius: 12px;
  color: #fffaf3;
  background: #151528;
}
.skyline {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: -1;
  border-radius: inherit;
}
.portrait {
  flex: none;
  width: clamp(4rem, 6vw, 5.6rem);
  border-radius: 50%;
  box-shadow:
    0 0 0 3px #fff9ebed,
    0 8px 30px #130a2270;
}
.identity {
  display: grid;
  text-shadow: 0 1px 6px #160c25;
  line-height: 1.5;
}
strong {
  font-size: 1.6rem;
  letter-spacing: -0.045em;
}
.login {
  font: 0.85rem/1.5 var(--mono);
  color: #ffe4af;
}
.bio {
  font-size: 0.88rem;
  font-weight: 600;
}
.owner {
  position: absolute;
  right: 0.8rem;
  top: 0.75rem;
  padding: 0.3rem 0.5rem;
  border-radius: 6px;
  background: #120f24bd;
  font: 0.715rem var(--mono);
  color: #bcecff;
}
.error .owner {
  background: #631e34;
  color: #fff;
}
@container (max-width: 32rem) {
  .profile {
    padding: 1rem;
    gap: 0.9rem;
    background: linear-gradient(90deg, #131323f5, #1313239e 57%, transparent);
  }
  .skyline {
    width: 64%;
    left: auto;
    mask-image: linear-gradient(90deg, transparent, #0009 65%, #000 84%);
  }
  .portrait {
    width: 3.5rem;
  }
  strong {
    font-size: 1.27rem;
  }
  .bio {
    font-size: 0.75rem;
  }
  .owner {
    font-size: 0.65rem;
    top: 0.42rem;
    right: 0.42rem;
  }
}
</style>
