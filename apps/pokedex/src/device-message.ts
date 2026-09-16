/**
 * The page → device message channel.
 *
 * A page used to render its own status paragraphs above its content, which meant every message that
 * appeared pushed the content down: the measured layout shift on a favourite toggle was 67px of
 * panel movement, twice. The device's status strip (`pages/+layout.vue`) is always rendered at a
 * fixed height, so messages belong there — and the strip is where a device would put them anyway.
 *
 * A page publishes and withdraws its messages; the layout renders whatever is current. The channel
 * is deliberately tiny: an id, the `data-testid` the tests address the message by, and the text.
 * Messages are the exception, not a log, so the list is expected to hold nought or one entries.
 */
import { shallowRef } from 'vue';

/** One message a page is publishing. */
export interface DeviceMessage {
  /** Stable key: publishing the same id twice replaces the entry. */
  readonly id: string;
  /** The `data-testid` the message is addressed by (`mutation-error`, `partial-warning`). */
  readonly testid: string;
  readonly text: string;
}

/** The messages currently on the device's status strip, in publication order. */
export const deviceMessages = shallowRef<readonly DeviceMessage[]>([]);

/** Publishes (or replaces) one message. */
export function setDeviceMessage(message: DeviceMessage): void {
  const rest = deviceMessages.value.filter((entry) => entry.id !== message.id);
  deviceMessages.value = [...rest, message];
}

/** Withdraws one message; unknown ids are ignored. */
export function clearDeviceMessage(id: string): void {
  if (deviceMessages.value.some((entry) => entry.id === id)) {
    deviceMessages.value = deviceMessages.value.filter((entry) => entry.id !== id);
  }
}

/**
 * Withdraws every message. A page calls this when it unmounts: the device outlives the page, so a
 * message published by the species screen must not still be on the strip after navigating away.
 */
export function clearDeviceMessages(): void {
  if (deviceMessages.value.length > 0) {
    deviceMessages.value = [];
  }
}
