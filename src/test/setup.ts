import "@testing-library/jest-dom";
import { beforeEach, vi } from "vitest";
import { configure } from "@testing-library/react";
import { mockDb } from "./supabaseMock";

// Mock crypto
if (!globalThis.crypto) {
  Object.defineProperty(globalThis, "crypto", {
    value: {
      randomUUID: () => `test-${Math.random().toString(36).slice(2)}`,
      getRandomValues: (arr: Uint32Array) => {
        for (let i = 0; i < arr.length; i++)
          arr[i] = Math.floor(Math.random() * 0xffffffff);
        return arr;
      },
    },
  });
}

// Mock import.meta.env
Object.defineProperty(import.meta, "env", {
  value: {
    VITE_SUPABASE_URL: "https://test.supabase.co",
    VITE_SUPABASE_ANON_KEY: "test-key",
  },
});

// Testes não podem depender das chaves reais do .env.local do desenvolvedor
for (const k of [
  "VITE_TMDB_KEY",
  "VITE_GOOGLE_BOOKS_KEY",
  "VITE_GEMINI_KEY",
  "VITE_FOOTBALL_DATA_KEY",
  "VITE_RAPIDAPI_KEY",
  "VITE_PUBLIC_URL",
])
  vi.stubEnv(k, "");

// APIs de navegador que o jsdom não tem
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
Element.prototype.scrollIntoView = vi.fn();
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
// (atribuição direta: vi.unstubAllGlobals() nos testes não pode remover isto)
const g = globalThis as Record<string, unknown>;
if (!g.IntersectionObserver) g.IntersectionObserver = NoopObserver;
if (!g.ResizeObserver) g.ResizeObserver = NoopObserver;

// Mock Supabase (comportamento configurável em ./supabaseMock)
vi.mock("@/lib/supabase", async () => {
  const m = await import("./supabaseMock");
  return { supabase: m.supabaseMock };
});

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

const hasWorkingStorage = (() => {
  try {
    return typeof globalThis.localStorage?.clear === "function";
  } catch {
    return false;
  }
})();

if (!hasWorkingStorage) {
  const memory = createMemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: memory,
  });
  if (typeof window !== "undefined" && window !== (globalThis as unknown)) {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: memory,
    });
  }
}

beforeEach(() => {
  mockDb.reset();
  localStorage.clear();  
});

// Com a suíte inteira rodando em paralelo a CPU fica disputada e o padrão de 1s
// do findBy/waitFor estoura de vez em quando (falha intermitente, não bug).
configure({ asyncUtilTimeout: 4000 });
