/**
 * Pure Vue 3.6 Vapor test mount helper using `createVaporApp` + `@vue/test-utils`'s `DOMWrapper`,
 * with zero VDOM wrapper and zero `vaporInteropPlugin`.
 */
import { DOMWrapper } from '@vue/test-utils';
import {
  createComponent,
  createVaporApp,
  defineVaporComponent,
  template,
  type App,
  type Plugin,
  type VaporComponent,
} from 'vue';

/** A plugin entry matching Vue Test Utils' `global.plugins` shape. */
export type VaporPluginEntry = Plugin | readonly [Plugin, ...unknown[]];

/** Options for {@link mountVapor}. */
export interface VaporMountOptions {
  readonly props?: Readonly<Record<string, unknown>>;
  readonly slots?: Readonly<Record<string, string>>;
  readonly attachTo?: Element;
  readonly global?: {
    readonly plugins?: readonly VaporPluginEntry[];
  };
}

/** DOM wrapper around a pure Vapor app mounted into a test host element. */
export interface VaporWrapper {
  readonly app: App;
  readonly element: Element;
  find(selector: string): DOMWrapper<Element>;
  findAll(selector: string): DOMWrapper<Element>[];
  text(): string;
  html(): string;
  attributes(): Record<string, string>;
  attributes(key: string): string | undefined;
  classes(): string[];
  classes(className: string): boolean;
  trigger(eventString: string, options?: Record<string, unknown>): Promise<void>;
  emitted(eventName?: string): unknown[] | undefined;
  unmount(): void;
}

function isPluginTuple(entry: VaporPluginEntry): entry is readonly [Plugin, ...unknown[]] {
  return Array.isArray(entry);
}

/** Installs `plugin` (or `[plugin, ...options]`) onto a Vapor app. */
function installPlugin(app: App, entry: VaporPluginEntry): void {
  if (isPluginTuple(entry)) {
    const [plugin, ...rest] = entry;
    app.use(plugin, ...rest);
    return;
  }
  app.use(entry);
}

/** Wraps a Vapor component with raw HTML slots and event spies without entering VDOM. */
function wrapForMount(
  component: VaporComponent,
  props: Readonly<Record<string, unknown>>,
  slots: Readonly<Record<string, string>> | undefined,
): VaporComponent {
  if (slots === undefined && Object.keys(props).length === 0) {
    return component;
  }
  const compiledSlots: Record<string, () => Node> | undefined =
    slots === undefined ? undefined : {};
  if (slots !== undefined && compiledSlots !== undefined) {
    for (const [name, html] of Object.entries(slots)) {
      const factory = template(html);
      compiledSlots[name] = () => factory();
    }
  }
  return defineVaporComponent({
    name: 'VaporTestHost',
    setup() {
      const rawProps: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(props)) {
        rawProps[key] = /^on[A-Z]/.test(key) && typeof value === 'function' ? value : () => value;
      }
      return createComponent(component, rawProps, compiledSlots);
    },
  });
}

/** Mounts a Vue 3.6 Vapor component directly via `createVaporApp`. */
export function mountVapor(component: unknown, options: VaporMountOptions = {}): VaporWrapper {
  const host = document.createElement('div');
  (options.attachTo ?? document.body).append(host);
  const emittedMap = new Map<string, unknown[][]>();
  const baseProps: Record<string, unknown> = { ...options.props };
  for (const event of ['click', 'toggle', 'remove', 'select', 'next', 'previous']) {
    const handlerName = `on${event[0]!.toUpperCase()}${event.slice(1)}`;
    if (!(handlerName in baseProps)) {
      baseProps[handlerName] = (...args: unknown[]) => {
        const list = emittedMap.get(event) ?? [];
        list.push(args);
        emittedMap.set(event, list);
      };
    }
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SFC compiled in vapor mode is a VaporComponent at runtime
  const root = wrapForMount(component as VaporComponent, baseProps, options.slots);
  const app = createVaporApp(root);
  for (const entry of options.global?.plugins ?? []) {
    installPlugin(app, entry);
  }
  app.mount(host);

  const rootWrapper = (): DOMWrapper<Element> =>
    new DOMWrapper(
      host.children.length === 1 && host.firstElementChild !== null ? host.firstElementChild : host,
    );
  const hostWrapper = new DOMWrapper(host);

  function attributes(): Record<string, string>;
  function attributes(key: string): string | undefined;
  function attributes(key?: string): Record<string, string> | string | undefined {
    const target = rootWrapper();
    return key === undefined ? target.attributes() : target.attributes(key);
  }

  function classes(): string[];
  function classes(className: string): boolean;
  function classes(className?: string): string[] | boolean {
    const target = rootWrapper();
    return className === undefined ? target.classes() : target.classes(className);
  }

  return {
    app,
    get element(): Element {
      return rootWrapper().element;
    },
    find(selector: string): DOMWrapper<Element> {
      return hostWrapper.find(selector);
    },
    findAll(selector: string): DOMWrapper<Element>[] {
      return hostWrapper.findAll(selector);
    },
    text(): string {
      return hostWrapper.text();
    },
    html(): string {
      return host.innerHTML;
    },
    attributes,
    classes,
    trigger(eventString: string, triggerOptions?: Record<string, unknown>): Promise<void> {
      return rootWrapper().trigger(eventString, triggerOptions);
    },
    emitted(eventName?: string): unknown[] | undefined {
      if (eventName === undefined) {
        return [...emittedMap.entries()];
      }
      return emittedMap.get(eventName);
    },
    unmount(): void {
      app.unmount();
      host.remove();
    },
  };
}
