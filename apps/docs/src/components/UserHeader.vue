<script setup vapor lang="ts">
defineProps<{ fields: string[]; error: string }>();
</script>

<template>
  <button type="button" class="profile" :class="{ error }" aria-label="Inspect UserHeader">
    <img
      v-if="fields.includes('avatarUrl')"
      src="./mina.svg"
      class="portrait"
      alt="Mina’s solar flame"
      width="88"
      height="88"
    />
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
  background: radial-gradient(ellipse 35% 135% at 5% 20%, #ff9a1f24, transparent), #100b0b;
  box-shadow: inset 0 0 0 1px #efc38970;
  overflow: hidden;
}
.profile::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    linear-gradient(0deg, #11081166, transparent 30%, transparent 83%, #0f091044),
    url('/hero/plate.webp') center 38% / cover;
  width: 166%;
  left: -4%;
  mask-image: linear-gradient(90deg, transparent 7%, #0002 29%, black 47%);
}
.portrait {
  flex: none;
  width: clamp(4rem, 6vw, 5.6rem);
  height: auto;
  border-radius: 50%;
  box-shadow:
    0 0 20px #ff741435,
    0 7px 14px #060305a6;
}
.identity {
  display: grid;
  text-shadow: 0 1px 6px #120701;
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
  color: #f7ead9;
}
.owner {
  position: absolute;
  right: 0.8rem;
  top: 0.75rem;
  padding: 0.3rem 0.5rem;
  border-radius: 6px;
  border: 1px solid #ffe6b563;
  background: #140c09d9;
  font: 0.715rem var(--mono);
  color: #ffe6b5;
}
.error .owner {
  background: #631e34;
  color: #fff;
}
@container (max-width: 32rem) {
  .profile {
    padding: 1rem;
    gap: 0.75rem;
  }
  .profile::before {
    width: 182%;
    mask-image: linear-gradient(90deg, transparent 15%, #0003 37%, black 49%);
  }
  .portrait {
    width: 3.65rem;
  }
  strong {
    font-size: 1.27rem;
  }
  .bio {
    font-size: 0.75rem;
  }
  .owner {
    font-size: 0.65rem;
    padding: 0.12rem 0.38rem;
    top: 0.42rem;
    right: 0.42rem;
  }
}
</style>
