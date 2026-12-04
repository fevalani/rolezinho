-- Migration incremental: nível "challenge" (modo desafio) do Fronteiras
-- Rodar depois de `fronteiras_difficulty_migration.sql`.
-- Só amplia o check da coluna difficulty para aceitar 'challenge'.

alter table public.fronteiras_games
  drop constraint if exists fronteiras_games_difficulty_check;

alter table public.fronteiras_games
  add constraint fronteiras_games_difficulty_check
    check (difficulty in ('easy', 'hard', 'challenge'));
