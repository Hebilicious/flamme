/**
 * The package-manager switch, client side: the control the build emits around install and CLI
 * fences (`pnpm`, `npm`, `yarn`, `bun`).
 *
 * All four panels live in the prerendered HTML so the page reads without JavaScript. Selecting a
 * tab updates `html[data-pm]`, syncs every switcher on the page, and persists the preference in
 * `localStorage` so `index.html` restores it before first paint with zero flash.
 */

/** Local storage key for the preferred package manager. */
export const PM_KEY = 'flamme-doc-pm';
/** Dataset key read on `document.documentElement`. */
export const PM_ATTRIBUTE = 'pm';

/** Supported package managers in tab order. */
export const PMS = ['pnpm', 'npm', 'yarn', 'bun'] as const;

/** Package manager identifier supported by the docs switcher. */
export type PackageManager = (typeof PMS)[number];

/** Returns true when `value` is a supported package manager identifier. */
export function isPackageManager(value: string | undefined): value is PackageManager {
  return value === 'pnpm' || value === 'npm' || value === 'yarn' || value === 'bun';
}

/** The active package manager shown on the page. */
export function currentPm(): PackageManager {
  const value = document.documentElement.dataset[PM_ATTRIBUTE];
  return isPackageManager(value) ? value : 'pnpm';
}

/** Switches every package-manager tab group on the page and saves the preference. */
export function applyPm(pm: PackageManager): void {
  document.documentElement.dataset[PM_ATTRIBUTE] = pm;
  for (const tab of document.querySelectorAll<HTMLButtonElement>('.pm-switch-tab')) {
    tab.setAttribute('aria-pressed', String(tab.dataset['pm'] === pm));
  }
  try {
    localStorage.setItem(PM_KEY, pm);
  } catch {}
}

/** Installs a single delegated click handler for all package-manager switchers. */
export function installPmSwitch(): () => void {
  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLElement>('.pm-switch-tab');
    const pm = tab?.dataset['pm'];
    if (isPackageManager(pm)) {
      applyPm(pm);
    }
  };
  document.addEventListener('click', onClick);
  applyPm(currentPm());
  return () => document.removeEventListener('click', onClick);
}
