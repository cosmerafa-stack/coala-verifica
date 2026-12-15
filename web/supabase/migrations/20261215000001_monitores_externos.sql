-- Status da Sefaz-BA segundo monitores independentes (Webmania, Monitor
-- Nacional DF-e, Tecnospeed). A fonte oficial (nfe.fazenda.gov.br) sozinha
-- demora a refletir quedas — chegou a mostrar "tudo verde" com a NF-e da BA
-- totalmente fora do ar há mais de 20h. Esses monitores fazem a consulta real
-- ao webservice de autorização, então refletem a queda na hora.
--
-- Guarda só o estado atual de cada (fonte, documento): a Edge Function
-- "verificar" faz upsert a cada execução. verificado_em só é atualizado quando
-- a consulta à fonte dá certo — se uma fonte parar de responder, o site mostra
-- que o dado está velho em vez de exibir um estado desatualizado como atual.
create table if not exists monitores_externos (
  fonte text not null,
  documento text not null check (documento in ('NFe', 'NFCe', 'CTe', 'MDFe')),
  estado text not null check (estado in ('ok', 'lento', 'instavel', 'fora', 'manutencao', 'desconhecido')),
  detalhe text,
  atualizado_na_fonte timestamptz,
  verificado_em timestamptz not null default now(),
  primary key (fonte, documento)
);

alter table monitores_externos enable row level security;
create policy "leitura publica monitores_externos" on monitores_externos for select using (true);
