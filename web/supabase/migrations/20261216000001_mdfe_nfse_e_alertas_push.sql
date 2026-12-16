-- ---------- MDF-e e NFS-e no tempo de resposta ----------
-- O script do GitHub Actions passa a medir também o MDF-e (webservice da SVRS)
-- e a NFS-e Nacional (Sefin Nacional).
alter table resposta_tempo drop constraint if exists resposta_tempo_documento_check;
alter table resposta_tempo add constraint resposta_tempo_documento_check
  check (documento in ('NFe', 'NFCe', 'CTe', 'MDFe', 'NFSe'));

-- ---------- alertas por notificação push (Web Push) ----------
-- Inscrições dos navegadores que ativaram os alertas no site. Sem policy
-- nenhuma: o público não lê nem grava direto — só a Edge Function
-- "inscrever-alertas" (que valida o endpoint) e a "verificar" (que envia),
-- ambas com service_role.
create table if not exists push_inscricoes (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  criado_em timestamptz not null default now(),
  ultimo_envio_em timestamptz
);
alter table push_inscricoes enable row level security;

-- Último estado já avisado por documento, pra notificar só na MUDANÇA
-- (caiu / voltou) e não a cada verificação de 2 min.
create table if not exists alertas_estado (
  documento text primary key,
  em_problema boolean not null,
  desde timestamptz,
  atualizado_em timestamptz not null default now()
);
alter table alertas_estado enable row level security;
