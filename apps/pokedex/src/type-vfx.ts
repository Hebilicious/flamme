import { normalizeTypeName, type PokemonTypeName } from '../shared/type-chart.js';
import { prefersReducedMotion } from './view-transition.js';

const particles: Record<PokemonTypeName, string> = {
  fire: 'M13 0C16 10 2 8 6 19Q9 25 15 22Q22 19 18 8L15 13Q17 6 13 0Z',
  water: 'M12 2Q24 19 12 21Q0 19 12 2Z',
  electric: 'M18 0 4 14H11L6 24 21 9H14Z',
  grass: 'M3 21Q0 5 22 2Q20 22 5 20L17 7Z',
  ice: 'M12 0 18 10 12 24 6 10ZM12 3 9 10 12 20Z',
  fighting: 'M8 0 14 0 11 24ZM17 6 20 5 15 18Z',
  poison: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M6 13a6 6 0 1 0 12 0 6 6 0 1 0-12 0',
  ground: 'M2 16 8 7 17 5 22 17 13 15 8 20Z',
  flying: 'M0 18Q5 1 24 7Q8 8 0 18ZM6 20Q13 10 22 12Z',
  psychic: 'M12 1 23 12 12 23 1 12ZM12 6 6 12 12 18 18 12Z',
  bug: 'M11 16Q-4 10 5 4Q10 3 11 16ZM13 16Q27 10 20 4Q14 3 13 16Z',
  rock: 'M2 10 10 2 20 8 22 17 12 22 4 17ZM6 10 12 17 9 9 13 6Z',
  ghost: 'M12 0C14 8 0 14 7 20Q17 28 21 10Q15 16 15 13Q17 5 12 0Z',
  dragon: 'M0 21Q5 6 24 0Q12 6 0 21ZM4 24Q11 8 24 6Z',
  dark: 'M16 1C-3 1-3 23 16 23Q24 21 24 14C16 26 4 9 16 1Z',
  steel: 'M12 0 14 10 22 12 14 14 12 24 10 14 2 12 10 10Z',
  fairy: 'M12 0Q13 11 24 12Q13 13 12 24Q11 13 0 12Q11 11 12 0Z',
  normal: 'M12 6a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z',
};

export function burstOnTypeClick(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('button[data-type]:enabled');
  if (!button || prefersReducedMotion()) return;
  const type = normalizeTypeName(button.dataset['type'] ?? '');
  if (!type) return;

  const rect = button.getBoundingClientRect();
  const burst = document.createElement('div');
  burst.className = 'type-burst';
  burst.dataset['type'] = type;
  burst.setAttribute('aria-hidden', 'true');
  burst.style.left = rect.left + rect.width / 2 + 'px';
  burst.style.top = rect.top + rect.height / 2 + 'px';
  burst.style.setProperty('--particle', 'path(evenodd, "' + particles[type] + '")');
  const rise = type === 'fire' || type === 'ghost' || type === 'poison';
  for (let i = 0; i < 10; i++) {
    const spark = document.createElement('i');
    spark.style.setProperty('--angle', (rise ? i * 16 - 72 : i * 36) + 'deg');
    spark.style.setProperty('--distance', -(54 + ((i * 23) % 41)) + 'px');
    burst.append(spark);
  }
  if (button.closest('dialog[open]')) burst.popover = 'manual';
  document.body.append(burst);
  if (burst.popover) burst.showPopover();
  const effects =
    typeof burst.getAnimations === 'function' ? burst.getAnimations({ subtree: true }) : [];
  void Promise.allSettled(effects.map((effect) => effect.finished)).then(() => burst.remove());
}
