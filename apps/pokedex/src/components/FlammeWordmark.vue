<script setup vapor lang="ts">
/**
 * Custom pure-path `FLAMME` display wordmark derived from `brand/wordmark.svg`.
 */
</script>

<template>
  <svg
    class="flamme-wordmark"
    viewBox="28 24 544 72"
    fill="currentColor"
    role="img"
    aria-label="Flamme"
  >
    <path d="M33 91V46Q33 29 51 29H101L95 38.5H52.5Q45 38.5 45 45.5V55H92L86 64.5H45V91Z" />
    <path d="M115 29H127V74.5Q127 81.5 134.5 81.5H177L171 91H133Q115 91 115 74Z" />
    <path d="M181 91L217 32.8Q219.6 28.5 224 28.5T231 32.8L267 91H253L224 42.2L195 91Z" />
    <path
      d="M278 91V29h7q5 0 8 4l32.5 41.5L358 33q3-4 8-4h7V91h-11.5V47l-31 39q-2 2.5-5 2.5t-5-2.5l-31-39V91Z"
    />
    <path
      d="M390.5 91V29h7q5 0 8 4l32.5 41.5L470.5 33q3-4 8-4h7V91H474V47l-31 39q-2 2.5-5 2.5t-5-2.5l-31-39V91Z"
    />
    <path
      d="M567 29L561 38.5H522.5Q515 38.5 515 45.5V55H559L553 64.5H515V74.5Q515 81.5 522.5 81.5H567L561 91H521Q503 91 503 74V46Q503 29 521 29Z"
    />
    <path class="wordmark-flare" d="M206 83L221.2 64.5L236.5 68Q219 72 206 83Z" />
  </svg>
</template>

<style scoped>
.flamme-wordmark {
  display: block;
  height: 0.72rem;
  width: auto;
  overflow: visible;
}
.wordmark-flare {
  fill: var(--contact);
}
</style>
