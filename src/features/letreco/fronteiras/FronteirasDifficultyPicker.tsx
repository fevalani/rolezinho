import { FRONTEIRAS_DIFFICULTIES, FRONTEIRAS_DIFFICULTY_ORDER } from "../fronteirasLogic";
import type { FronteirasDifficulty } from "../fronteirasTypes";

/** Escolha do nível do dia — igual ao Sudoku: vale o dia inteiro e vem antes do mapa. */
export function FronteirasDifficultyPicker({
  gameDate,
  onPick,
  challengeAvailable = true,
  practice = false,
  onPractice,
  onBack,
}: {
  gameDate: string;
  onPick: (d: FronteirasDifficulty) => void;
  /** O desafio depende de o par do dia ter um país-chave que dê pra bloquear. */
  challengeAvailable?: boolean;
  /** Escolha de nível do treino: os 3 níveis sempre liberados, sem efeito no placar. */
  practice?: boolean;
  /** Ranqueado: abre a escolha do treino. */
  onPractice?: () => void;
  /** Treino: volta ao jogo anterior. */
  onBack?: () => void;
}) {
  return (
    <div className="flex flex-col px-4 py-6 gap-4 max-w-[420px] mx-auto w-full">
      <div>
        <p className="text-xs text-[var(--text-muted)]">
          Fronteiras do dia · {gameDate.split("-").reverse().join("/")}
        </p>
        <h2
          className="text-lg font-bold text-[var(--gold)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {practice ? "Treino — escolha o nível" : "Escolha a dificuldade"}
        </h2>
        <p className="text-[0.7rem] text-[var(--text-muted)] mt-1">
          {practice
            ? "Pares sorteados, sem gravar nem pontuar. Dá pra jogar quantas vezes quiser."
            : "Vale pro dia inteiro — só muda amanhã. O mapa e os países do dia aparecem depois da escolha."}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        {FRONTEIRAS_DIFFICULTY_ORDER.filter((d) => practice || d !== "challenge" || challengeAvailable).map((diff) => {
          const cfg = FRONTEIRAS_DIFFICULTIES[diff];
          return (
            <button
              key={diff}
              onClick={() => onPick(diff)}
              className="text-left px-4 py-3 rounded-xl border bg-[var(--bg-card)] border-[rgba(255,255,255,0.08)] hover:border-[rgba(201,165,90,0.4)] transition-all active:scale-[0.98]"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-[var(--text-primary)]">{cfg.label}</span>
                <span className="text-xs font-bold text-[var(--gold)]">
                  ×{cfg.scoreMultiplier.toFixed(2).replace(/\.?0+$/, "")}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">{cfg.description}</p>
            </button>
          );
        })}
      </div>

      {!practice && onPractice && (
        <button
          onClick={onPractice}
          className="text-xs text-[var(--gold)] underline underline-offset-2 self-center"
        >
          🎓 Modo treino (sem pontos, qualquer nível)
        </button>
      )}
      {practice && onBack && (
        <button onClick={onBack} className="text-xs text-[var(--text-muted)] underline self-center">
          ← Voltar
        </button>
      )}
    </div>
  );
}
