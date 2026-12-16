-- ---------- 1. limpeza de medições antigas ----------
-- As tabelas de medição recebem ~10 mil linhas por dia (a cada 2 min) e nunca
-- eram limpas — em dezembro de 2026 já passavam de 1,6 milhão de linhas desde
-- julho, caminhando pro limite de 500 MB do plano gratuito do Supabase.
-- Apaga de novembro pra trás (pedido do usuário, limpeza única — sem rotina
-- automática). notas_tecnicas e manuais_tecnicos NÃO entram: são o conteúdo
-- listado no site, não medições.
delete from resposta_tempo where verificado_em < '2026-12-01T00:00:00-03:00';
delete from disponibilidade_oficial where verificado_em < '2026-12-01T00:00:00-03:00';
delete from downdetector_status where verificado_em < '2026-12-01T00:00:00-03:00';

-- ---------- 2. desde quando + orientação nos monitores externos ----------
-- estado_desde: início do estado atual. Quando a fonte informa (Monitor
-- Nacional "since", início do incidente na Webmania), usa o dela; senão o
-- trigger marca a hora em que o estado mudou e mantém enquanto não muda.
-- orientacao: texto de contingência dado pela própria fonte, quando houver.
alter table monitores_externos add column if not exists estado_desde timestamptz;
alter table monitores_externos add column if not exists orientacao text;

-- Dois caminhos gravam a mesma linha (Edge Function e GitHub Actions) e nem
-- sempre mandam estado_desde — quando a coluna não vem no upsert, NEW traz o
-- valor antigo. Por isso a regra compara com OLD em vez de só olhar se é nulo.
create or replace function manter_estado_desde() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.estado_desde := coalesce(new.estado_desde, now());
  elsif new.estado is distinct from old.estado then
    -- Estado mudou: usa o início informado pela fonte, se veio um novo; senão agora.
    if new.estado_desde is null or new.estado_desde is not distinct from old.estado_desde then
      new.estado_desde := now();
    end if;
  elsif new.estado_desde is null then
    -- Mesmo estado e a fonte não informou início: mantém o que já estava.
    new.estado_desde := old.estado_desde;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_manter_estado_desde on monitores_externos;
create trigger trg_manter_estado_desde
  before insert or update on monitores_externos
  for each row execute function manter_estado_desde();

update monitores_externos set estado_desde = verificado_em where estado_desde is null;
