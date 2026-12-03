import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "@/lib/AuthContext";
import { LoginPage } from "@/pages/LoginPage";

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <BrowserRouter>
      <AuthProvider>{ui}</AuthProvider>
    </BrowserRouter>,
  );
}

const openEmailLogin = async () =>
  fireEvent.click(
    await screen.findByRole("button", { name: "Entrar com e-mail e senha" }),
  );

describe("LoginPage", () => {
  it("renders the login form", async () => {
    renderWithProviders(<LoginPage />);
    expect(await screen.findByText("Rolezinho Roots")).toBeInTheDocument();
  });

  it("shows the email and password option first", async () => {
    renderWithProviders(<LoginPage />);
    expect(
      await screen.findByRole("button", { name: "Entrar com e-mail e senha" }),
    ).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Email")).not.toBeInTheDocument();
  });
 

  it("shows email input", async () => {
    renderWithProviders(<LoginPage />);
    await openEmailLogin();
    expect(await screen.findByPlaceholderText("Email")).toBeInTheDocument();
  });

  it("shows password input", async () => {
    renderWithProviders(<LoginPage />);
    await openEmailLogin();
    expect(
      await screen.findByPlaceholderText("Senha (mínimo 6 caracteres)"),
    ).toBeInTheDocument();
  });

  it("shows submit button", async () => {
    renderWithProviders(<LoginPage />);
    await openEmailLogin();
    expect(
      await screen.findByRole("button", { name: "Entrar" }),
    ).toBeInTheDocument();
  });

  it("has toggle between login and signup", async () => {
    renderWithProviders(<LoginPage />);
    await openEmailLogin();
    expect(
      await screen.findByText("Não tem conta? Criar agora"),
    ).toBeInTheDocument();
  });
});

describe("Types", () => {
  it("DICE_CONFIG has all types", async () => {
    const { DICE_CONFIG, DICE_TYPES } = await import("@/lib/types");
    DICE_TYPES.forEach((t) => {
      expect(DICE_CONFIG[t]).toBeDefined();
      expect(DICE_CONFIG[t].sides).toBeGreaterThan(0);
    });
  });

  it("APP_FEATURES has dados (Taverna) enabled", async () => {
    const { APP_FEATURES } = await import("@/lib/types");
    const taverna = APP_FEATURES.find((f) => f.id === "dados");
    expect(taverna).toBeDefined();
    expect(taverna!.enabled).toBe(true);
  });
});
