-- Até 16/12/2026 ~08:09 (BRT) o script do GitHub Actions media a "NFC-e" no
-- servidor da NF-e da Sefaz-BA (nfe.sefaz.ba.gov.br) por engano — na Bahia a
-- NFC-e é autorizada pela SVRS. Essas medições não representam a NFC-e (na
-- queda de 11-14/12 mostravam NFC-e "fora" sem ela ter caído) e poluíam o
-- gráfico e o Histórico de Instabilidade. A primeira medição já na SVRS é de
-- 11:10:28 UTC; a última errada, 11:08:41 UTC. Apagadas a pedido do usuário.
delete from resposta_tempo
where documento = 'NFCe'
  and verificado_em < '2026-12-16T11:10:00+00:00';
