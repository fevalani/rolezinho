import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  FIRST_GAME_YEAR,
  getGameYear,
  getRankingYears,
  yearRange,
} from "@/features/letreco/letrecoLogic";
import { getOverallLeaderboard } from "@/features/letreco/letrecoService";
import { getLetrosoOverallEntries } from "@/features/letreco/letrosoService";
import { getSudokuOverallEntries } from "@/features/letreco/sudokuService";
import { getWord500OverallEntries } from "@/features/letreco/word500Service";
import { getFronteirasOverallEntries } from "@/features/letreco/fronteirasService";
import { OverallRankingModal } from "@/features/letreco/LetrecoOverallModal";
import { mockDb } from "./supabaseMock";

describe("ranking anual — lógica pura", () => {
  it("yearRange cobre 1º de janeiro a 31 de dezembro", () => {
    expect(yearRange(2027)).toEqual({ from: "2027-01-01", to: "2027-12-31" });
  });

  it("getGameYear usa o fuso de São Paulo (31/12 à noite ainda é o ano velho)", () => {
    // 2027-01-01 01:00 UTC = 31/12/2026 22:00 em São Paulo
    expect(getGameYear(new Date("2027-01-01T01:00:00Z"))).toBe(2026);
    expect(getGameYear(new Date("2027-01-01T04:00:00Z"))).toBe(2027);
  });

  it("getRankingYears lista do mais recente ao mais antigo, a partir de 2026", () => {
    expect(getRankingYears(new Date("2026-06-01T12:00:00Z"))).toEqual([2026]);
    expect(getRankingYears(new Date("2028-02-01T12:00:00Z"))).toEqual([2028, 2027, 2026]);
    expect(FIRST_GAME_YEAR).toBe(2026);
  });
});

describe("ranking anual — serviços filtram game_date pelo ano", () => {
  const cases: [string, string, (y?: number) => Promise<unknown>][] = [
    ["letreco_games", "letreco", getOverallLeaderboard],
    ["letroso_games", "letroso", getLetrosoOverallEntries],
    ["sudoku_games", "sudoku", getSudokuOverallEntries],
    ["word500_games", "word500", getWord500OverallEntries],
    ["fronteiras_games", "fronteiras", getFronteirasOverallEntries],
  ];

  it.each(cases)("%s: aplica gte/lte do ano pedido", async (table, _n, fetcher) => {
    mockDb.tables[table] = [];
    await fetcher(2027);
    const q = mockDb.queries.find((x) => x.table === table);
    expect(q?.calls).toContainEqual(["gte", ["game_date", "2027-01-01"]]);
    expect(q?.calls).toContainEqual(["lte", ["game_date", "2027-12-31"]]);
  });

  it.each(cases)("%s: sem ano usa o ano corrente", async (table, _n, fetcher) => {
    mockDb.tables[table] = [];
    await fetcher();
    const y = getGameYear();
    const q = mockDb.queries.find((x) => x.table === table);
    expect(q?.calls).toContainEqual(["gte", ["game_date", `${y}-01-01`]]);
  });

  it("anos diferentes não compartilham cache", async () => {
    mockDb.tables.letreco_games = [
      { user_id: "a", status: "won", score: 10, profiles: { display_name: "Ana", avatar_url: null } },
    ];
    expect(await getOverallLeaderboard(2031)).toHaveLength(1);
    mockDb.tables.letreco_games = [];
    // outro ano → nova consulta, não reaproveita o resultado de 2031
    expect(await getOverallLeaderboard(2032)).toHaveLength(0);
  });
});

describe("OverallRankingModal — filtro de anos", () => {
  const props = { gameMode: "letreco" as const, entries: [], meId: "u1", onClose: () => {} };

  it("mostra os anos, destaca o selecionado e avisa a troca", () => {
    const onYearChange = vi.fn();
    render(<OverallRankingModal {...props} year={2027} years={[2027, 2026]} onYearChange={onYearChange} />);
    expect(screen.getByText(/pontuação acumulada em 2027/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "2027" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "2026" }));
    expect(onYearChange).toHaveBeenCalledWith(2026);
  });

  it("com um único ano não mostra o filtro", () => {
    render(<OverallRankingModal {...props} year={2026} years={[2026]} onYearChange={() => {}} />);
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("sem props de ano mantém o texto antigo", () => {
    render(<OverallRankingModal {...props} />);
    expect(screen.getByText(/de todos os dias/)).toBeInTheDocument();
  });
});
