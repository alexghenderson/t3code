import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function getTestWindow(): Window & typeof globalThis {
  const localStorage = createLocalStorageStub();
  const testWindow = {
    localStorage,
  } as Window & typeof globalThis;
  vi.stubGlobal("window", testWindow);
  vi.stubGlobal("localStorage", localStorage);
  return testWindow;
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("clientPersistenceStorage", () => {
  it("keeps hostname rules across reloads when the installed desktop drops the new field", async () => {
    const testWindow = getTestWindow();
    let native: Omit<ClientSettings, "browserLinkRules"> | null = null;
    Object.assign(testWindow, {
      desktopBridge: {
        getClientSettings: async () => native,
        setClientSettings: async ({ browserLinkRules: _ignored, ...settings }: ClientSettings) => {
          native = settings;
        },
      },
    });
    const { createClientSettingsPersistence } = await import("./clientPersistenceStorage");
    const settings = {
      ...DEFAULT_CLIENT_SETTINGS,
      browserLinkTarget: "app",
      browserLinkRules: { "example.com": "system", localhost: "app" },
    } satisfies ClientSettings;
    const initial = createClientSettingsPersistence();
    expect(await initial.getClientSettings()).toBeNull();
    await initial.setClientSettings(settings);
    const reloaded = createClientSettingsPersistence();
    expect(await reloaded.getClientSettings()).toEqual(settings);

    await reloaded.setClientSettings({ ...settings, browserLinkRules: {} });
    const cleared = await createClientSettingsPersistence().getClientSettings();
    expect(cleared?.browserLinkTarget).toBe("app");
    expect(cleared?.browserLinkRules ?? {}).toEqual({});
  });

  it("hands rules to an upgraded desktop without resurrecting them after a native reset", async () => {
    const testWindow = getTestWindow();
    const { createClientSettingsPersistence } = await import("./clientPersistenceStorage");
    const settings = {
      ...DEFAULT_CLIENT_SETTINGS,
      browserLinkRules: { localhost: "app" },
    } satisfies ClientSettings;
    let native = DEFAULT_CLIENT_SETTINGS;
    Object.assign(testWindow, {
      desktopBridge: {
        getClientSettings: async () => native,
        setClientSettings: async (next: ClientSettings) => {
          native = next;
        },
      },
    });
    testWindow.localStorage.setItem(
      "t3code:desktop-browser-link-rules:v1",
      JSON.stringify(settings.browserLinkRules),
    );
    const upgraded = createClientSettingsPersistence();
    expect(await upgraded.getClientSettings()).toEqual(settings);
    await upgraded.setClientSettings(settings);
    expect(native).toEqual(settings);
    native = DEFAULT_CLIENT_SETTINGS;
    expect(await createClientSettingsPersistence().getClientSettings()).toEqual(
      DEFAULT_CLIENT_SETTINGS,
    );
  });

  it.each(['{"wordWrap":"invalid"}'])(
    "does not treat invalid saved settings as absent: %s",
    async (value) => {
      const testWindow = getTestWindow();
      testWindow.localStorage.setItem("t3code:client-settings:v1", value);
      const { readBrowserClientSettings } = await import("./clientPersistenceStorage");

      expect(() => readBrowserClientSettings()).toThrow(
        expect.objectContaining({
          _tag: "LocalStorageOperationError",
          operation: "decode",
          storageKey: "t3code:client-settings:v1",
        }),
      );
      expect(testWindow.localStorage.getItem("t3code:client-settings:v1")).toBe(value);
    },
  );
});
