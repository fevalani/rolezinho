-- Wrapped: bucket PRIVADO para a música de fundo (e outras mídias que não podem ser públicas).
-- Idempotente. Rodar no SQL Editor do Supabase. Depende só do schema `storage`.
--
-- Leitura: só quem está logado (o app pede uma URL assinada de curta duração).
-- Escrita: nenhuma policy para o app; suba o arquivo pelo painel (Storage → wrapped-media → Upload),
-- que usa a chave de serviço. Caminho esperado: 2026/tema.mp3 (campo `music.path` da edição).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'wrapped-media',
  'wrapped-media',
  false,
  20971520, -- 20MB
  array['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "wrapped_media_read_authenticated" on storage.objects;
create policy "wrapped_media_read_authenticated"
  on storage.objects for select to authenticated
  using (bucket_id = 'wrapped-media');
