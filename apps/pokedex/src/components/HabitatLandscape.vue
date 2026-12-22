<script setup vapor lang="ts">
defineProps<{ readonly habitat: string | null }>();
</script>
<template>
  <svg class="landscape" aria-hidden="true" viewBox="0 0 900 300" preserveAspectRatio="none">
    <g v-if="!habitat" fill="none" stroke="currentColor">
      <g v-for="i in 9" :key="i" :transform="'translate(0 ' + (i - 1) * 13 + ')'">
        <path d="M-10 89Q90 28 156 66T279 64Q357 11 414 91T551 103Q663 32 756 74T919 40" />
        <path d="M-10 149Q92 111 166 136T310 155Q355 133 401 165T565 174Q630 133 769 143T910 112" />
      </g>
      <circle cx="671" cy="139" r="28" />
      <path d="M671 90v98M622 139h98" stroke-width="2" />
      <circle cx="671" cy="139" r="6" fill="currentColor" />
    </g>
    <g v-else>
      <circle
        v-if="habitat !== 'cave'"
        cx="655"
        cy="97"
        r="50"
        fill="var(--scene-light)"
        opacity=".68"
      />
      <path
        v-if="habitat !== 'cave'"
        fill="var(--scene-light)"
        opacity=".42"
        d="M31 94h122l-64-6 157-5 39 6 75 3-49 3-84-2-50 5Zm423-24 121-5 108 3-141 6Zm163 44 74-7 96 2-48 4 112 3-98 2Z"
      />
      <template v-if="habitat === 'mountain'">
        <path
          opacity=".29"
          d="m0 154 64-40 58 13 95-69 85 68 37-25 81 38 69-56 50 30 35-24 64 47 64-47 27 15 98-68 73 49v215H0Z"
        />
        <path
          opacity=".62"
          d="m0 131 80-42 36 24 61-25 42 11 57-59 86 90 30 3 48 32 40-12 32-25 19 3 82-62 28 22 26-8 28 21 55-68 78 78 72-40v226H0Z"
        />
        <path
          fill="var(--scene-light)"
          opacity=".85"
          d="m219 99 57-59 57 60-41-25-9 13-9-21-24 29 5-21Zm353 1 41-31 28 22-28-8-6 10-3-6Zm123 4 55-68 54 54-43-26-14 25-7-28Z"
        />
        <path
          opacity=".78"
          d="m0 128 91 29 78-32 48 17 29-4 135 60 66 8 83-19 104-41 48 4 48-23 31 1 44-24 95 20v176H0Z"
        />
      </template>
      <template v-else-if="habitat === 'forest' || habitat === 'grassland'">
        <path opacity=".27" d="M0 112q149-44 333 46t344-10q133-98 223-43v195H0Z" />
        <path opacity=".46" d="M0 183q171-85 347 2t364-20q54-42 189-41v176H0Z" />
        <g v-if="habitat === 'forest'">
          <g
            v-for="n in 39"
            :key="n"
            :transform="
              'translate(' +
              (n * 24 - 30) +
              ' 202) scale(' +
              (0.32 + ((n * 7) % 9) / 10 + Math.abs(n - 20) / 54) +
              ')'
            "
          >
            <path
              :opacity="n % 2 ? 0.7 : 0.46"
              d="M-4 0v-21l-29 2 20-27-13 3 17-25-11 1 14-23-9 4 15-38 15 38-10-4 16 25-11-4 18 26-15-3 20 27-29-2V0Z"
            />
          </g>
        </g>
        <path opacity=".75" d="M0 157q127-19 267 29t335-3q117-41 298 7v110H0Z" />
        <path
          v-if="habitat === 'grassland'"
          d="M104 190q-2-39-38-61l41 18q-9-33-3-43l15 42 33-32-27 50 6 27Zm103 10-50-39 54 26-18-50 32 48 20-41-11 58Zm532-13-24-42 33 29 15-64-2 64 42-39-35 59Z"
        />
      </template>
      <template v-else-if="habitat === 'waters-edge' || habitat === 'sea'">
        <path
          opacity=".27"
          d="M0 143q36-36 77-24l109-45 90 33 22-7 104 46 170-8 99-17 87-34 88 35 54-11v60H0Z"
        />
        <path opacity=".36" d="M0 148h900v152H0Z" />
        <path
          v-for="n in 8"
          :key="n"
          :transform="'translate(' + (((n * 41) % 140) - 70) + ' ' + n * 12 + ')'"
          fill="none"
          stroke="var(--scene-light)"
          stroke-width="2"
          opacity=".64"
          d="M81 149h56m23 0h87m15 0h21m100 0h86m56 0h71m24 0h103m21 0h15"
        />
        <path
          v-if="habitat === 'waters-edge'"
          opacity=".86"
          d="M0 110q104-9 170 8l122 34-99 17 203 26-146 29 650 14v62H0Zm900 24-112 2-132 38 88 5-83 24 239 13Z"
        />
        <path
          v-else
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          d="M599 80q13-8 19 3 9-10 21-8m44 25q7-4 12 2 7-8 15-5"
        />
      </template>
      <template v-else-if="habitat === 'cave'">
        <path
          opacity=".36"
          d="M0 0h900v300H0ZM270 177l97 24 232-1 65-80-87-63-42-5-20 40-19-50-67-7-52 11-19 74-28-54Z"
          fill-rule="evenodd"
        />
        <path
          opacity=".69"
          d="M0 0h900v300H0ZM196 165l34 46 171 30 180-15 165-60-46-89-25 16-34-72-12 50-34-37-89-23-159 5-46 42-20 78-27-93Z"
          fill-rule="evenodd"
        />
        <path
          d="m108 214 33-111 34 113 20-38 29 35 38-71 17 77 57-15 87 41 147-28 37 3 22-65 34 34 32-72 25 83 34-13 17-87 41 131v69H108Z"
        />
        <path
          fill="var(--secondary)"
          d="m256 186 6-44 17 77Zm-114-79 11 83-20-46Zm487 48 10 40-23-2Zm66-38 10 47-39 37Z"
        />
      </template>
      <template v-else-if="habitat === 'rough-terrain'">
        <path
          opacity=".32"
          d="m0 110 135 4 41-57 58 4 39 66 106 31 173 15 50-41 26-51 79-2 42 67 151-45v199H0Z"
        />
        <path
          opacity=".72"
          d="m0 154 98-53 67 8 12 49 112 34 91-5 62 37 81-20 126-15 55-48 14-83 45-7 21 87 116 3v159H0Z"
        />
        <path d="m56 198 117-21 35 9 55-18 36 40 82 19 119-4 108-15 156-45 136-1v138H0Z" />
      </template>
      <template v-else-if="habitat === 'urban'">
        <g
          v-for="i in 32"
          :key="i"
          :transform="'translate(' + (i * 30 - 40) + ' ' + (64 + ((i * 73) % 95)) + ')'"
        >
          <path d="M0 0h32v180H0ZM4-8h17v8H4Z" :opacity="i % 2 ? 0.52 : 0.78" />
          <path
            d="M5 8h18M8 14h16m-20 6h10m-9 6h20"
            stroke="var(--scene-light)"
            stroke-width="2"
            opacity=".55"
          />
        </g>
      </template>
      <template v-else>
        <path
          v-for="i in 16"
          :key="i"
          :transform="
            'translate(' +
            ((i * 163) % 900) +
            ' ' +
            (22 + ((i * 47) % 143)) +
            ') scale(' +
            ((i % 3) + 1) +
            ')'
          "
          d="M0-5Q1 0 4 0Q0 1 0 5Q-1 0-4 0Q0-1 0-5Z"
          fill="var(--scene-light)"
        />
        <path opacity=".5" d="m0 162 174-35 207 65 213-42 113 32 67-58 126 4v172H0Z" />
      </template>
      <path opacity=".76" d="M0 174Q216 196 301 218T647 212T900 174V300H0Z" />
    </g>
  </svg>
</template>
<style scoped>
.landscape {
  width: 100%;
  height: 100%;
  display: block;
  fill: currentColor;
  color: var(--scene-ridge);
  pointer-events: none;
}
</style>
