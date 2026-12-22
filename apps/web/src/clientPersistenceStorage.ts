import {
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  type ClientSettings,
  type LocalApi,
} from "@t3tools/contracts";

import {
  getLocalStorageItem,
  readLocalStorageValue,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "./hooks/useLocalStorage";

const CLIENT_SETTINGS_STORAGE_KEY = "t3code:client-settings:v1";
const DESKTOP_RULES_KEY = "t3code:desktop-browser-link-rules:v1";
const BrowserLinkRules = ClientSettingsSchema.fields.browserLinkRules;

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function readBrowserClientSettings(): ClientSettings | null {
  if (!hasWindow()) {
    return null;
  }

  return getLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, ClientSettingsSchema);
}

export function writeBrowserClientSettings(settings: ClientSettings): void {
  if (!hasWindow()) {
    return;
  }

  setLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, settings, ClientSettingsSchema);
}

export function createClientSettingsPersistence(): LocalApi["persistence"] {
  // A custom frontend can run on an older desktop whose IPC schema silently drops new fields.
  let desktopStoresRules = false;
  return {
    getClientSettings: async () => {
      if (!window.desktopBridge) return readBrowserClientSettings();
      const settings = await window.desktopBridge.getClientSettings();
      desktopStoresRules = settings !== null && Object.hasOwn(settings, "browserLinkRules");
      if (settings?.browserLinkRules && Object.keys(settings.browserLinkRules).length > 0) {
        return settings;
      }
      const rules = readLocalStorageValue(DESKTOP_RULES_KEY, null, BrowserLinkRules);
      return rules
        ? { ...(settings ?? DEFAULT_CLIENT_SETTINGS), browserLinkRules: rules }
        : settings;
    },
    setClientSettings: async (settings) => {
      if (!window.desktopBridge) return writeBrowserClientSettings(settings);
      await window.desktopBridge.setClientSettings(settings);
      // After an upgrade, keep the fallback until the first successful native save.
      if (desktopStoresRules || Object.keys(settings.browserLinkRules).length === 0) {
        removeLocalStorageItem(DESKTOP_RULES_KEY);
      } else {
        setLocalStorageItem(DESKTOP_RULES_KEY, settings.browserLinkRules, BrowserLinkRules);
      }
    },
  };
}

/** Storage events fire only for other tabs' writes; a null key means storage was cleared. */
export function subscribeBrowserClientSettingsWrites(onChange: () => void): () => void {
  if (!hasWindow()) {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === CLIENT_SETTINGS_STORAGE_KEY ||
      event.key === DESKTOP_RULES_KEY ||
      event.key === null
    ) {
      onChange();
    }
  };
  const target = window;
  target.addEventListener("storage", handleStorage);
  return () => target.removeEventListener("storage", handleStorage);
}
