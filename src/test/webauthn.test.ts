import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  native: false,
  plugin: true,
  web: true,
  throws: false,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => {
      if (h.throws) throw new Error("boom");
      return h.native;
    },
    isPluginAvailable: () => h.plugin,
  },
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => h.web,
}));

import { isPasskeySupported, getDefaultDeviceName } from "../lib/webauthn";

beforeEach(() => {
  h.native = false;
  h.plugin = true;
  h.web = true;
  h.throws = false;
});
afterEach(() => vi.unstubAllGlobals());

describe("isPasskeySupported", () => {
  it("nativo com o plugin registrado é suportado", () => {
    h.native = true;
    expect(isPasskeySupported()).toBe(true);
  });
  it("nativo sem o plugin não é suportado, mesmo que o navegador suportasse", () => {
    h.native = true;
    h.plugin = false;
    h.web = true;
    expect(isPasskeySupported()).toBe(false);
  });
  it("web usa a detecção do navegador", () => {
    h.web = true;
    expect(isPasskeySupported()).toBe(true);
    h.web = false;
    expect(isPasskeySupported()).toBe(false);
  });
  it("erro na detecção vira não suportado", () => {
    h.throws = true;
    expect(isPasskeySupported()).toBe(false);
  });
});

describe("getDefaultDeviceName", () => {
  const withUA = (userAgent: string) => vi.stubGlobal("navigator", { userAgent });

  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone"],
    ["Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)", "iPad"],
    ["Mozilla/5.0 (Linux; Android 14; SM-S911B)", "Android"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "Mac"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64)", "Navegador"],
  ])("%s => %s", (ua, nome) => {
    withUA(ua);
    expect(getDefaultDeviceName()).toBe(nome);
  });
});