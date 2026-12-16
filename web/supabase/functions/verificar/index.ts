// Verificador Coala — Edge Function que verifica notas técnicas (MDFe, NFSe Nacional, SPED).
// Portado do app desktop (C#/.NET) para Deno. Chamada periodicamente por um cron job
// do Supabase (pg_cron -> net.http_post) e também pelo botão "Atualizar agora" do site.
// NFe/NFCe e CTe (disponibilidade, tempo de resposta e notas técnicas) NÃO ficam aqui:
// nfe.fazenda.gov.br/cte.fazenda.gov.br/sefaz.ba.gov.br derrubam a conexão de clientes
// não-Windows. Essas checagens rodam via GitHub Actions (web/scripts/verificar-sefaz.ps1).
import { DOMParser, Element } from "https://deno.land/x/deno_dom@v0.1.45/deno-dom-wasm.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CoalaVerifica/1.0";

interface Resultado {
  notas: number;
  erros: string[];
}

// ---------- utilidades HTTP ----------

/** Alguns portais da Fazenda exigem uma sessão de cookie (AspxAutoDetectCookieSupport) —
 * a primeira requisição fixa o cookie e redireciona; repetimos a chamada carregando-o. */
async function fetchComSessao(url: string): Promise<string> {
  const primeira = await fetch(url, {
    headers: { "User-Agent": USER_AGENT },
    redirect: "manual",
  });

  const cookie = primeira.headers.get("set-cookie");
  const location = primeira.headers.get("location");

  if (primeira.status >= 300 && primeira.status < 400 && location) {
    const proximaUrl = new URL(location, url).toString();
    const segunda = await fetch(proximaUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        ...(cookie ? { Cookie: cookie.split(";")[0] } : {}),
      },
    });
    return await segunda.text();
  }

  return await primeira.text();
}

function parseHtml(html: string) {
  return new DOMParser().parseFromString(html, "text/html")!;
}

function ehNotaTecnica(titulo: string): boolean {
  return /nota\s*t[eé]cnica/i.test(titulo);
}

function normalizarEspacos(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

async function sha256(texto: string): Promise<string> {
  const dados = new TextEncoder().encode(texto);
  const hashBuffer = await crypto.subtle.digest("SHA-256", dados);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

// ---------- notas técnicas: MDFe (portal SVRS) ----------

async function verificarMdfe(resultado: Resultado) {
  const url = "https://dfe-portal.svrs.rs.gov.br/mdfe/Documentos";
  try {
    const html = await fetchComSessao(url);
    const doc = parseHtml(html);
    const artigos = doc.querySelectorAll("article.conteudo-lista__item");

    const linhas: Record<string, unknown>[] = [];
    for (const artigoNode of artigos) {
      const artigo = artigoNode as Element;
      const linkTitulo = artigo.querySelector("h2.conteudo-lista__item__titulo a");
      if (!linkTitulo) continue;

      const titulo = normalizarEspacos(linkTitulo.textContent);
      if (!titulo || !ehNotaTecnica(titulo)) continue;

      const tempo = artigo.querySelector("time.conteudo-lista__item__datahora");
      const data = tempo?.getAttribute("datetime")?.trim() || tempo?.textContent?.trim() || null;

      const paragrafos = Array.from(artigo.querySelectorAll("p")).map((p) => normalizarEspacos(p.textContent));
      let descricao = paragrafos.join(" ").trim();
      if (descricao.length > 220) descricao = descricao.slice(0, 220).trim() + "...";

      linhas.push({
        fonte: "MDFe",
        titulo,
        descricao: descricao || null,
        data_publicacao: data,
        url,
      });
    }

    if (linhas.length > 0) {
      const { error } = await supabase.from("notas_tecnicas").upsert(linhas, {
        onConflict: "fonte,titulo,url",
        ignoreDuplicates: true,
      });
      if (error) resultado.erros.push(`MDFe upsert: ${error.message}`);
      else resultado.notas += linhas.length;
    }
  } catch (ex) {
    resultado.erros.push(`MDFe: ${(ex as Error).message}`);
  }
}

// ---------- notas técnicas: NFSe Nacional ----------

async function verificarNfse(resultado: Resultado) {
  const url = "https://www.gov.br/nfse/pt-br/noticias";
  try {
    const html = await fetchComSessao(url);
    const doc = parseHtml(html);
    const links = doc.querySelectorAll("h2.titulo a");

    const linhas: Record<string, unknown>[] = [];
    for (const linkNode of links) {
      const link = linkNode as Element;
      const titulo = normalizarEspacos(link.textContent);
      const href = link.getAttribute("href");
      if (!titulo || !href || !ehNotaTecnica(titulo)) continue;

      const li = link.closest("li");
      const dataNode = li?.querySelector("span.data");
      const categoriaNode = li?.querySelector("div.categoria-noticia");

      linhas.push({
        fonte: "NFSe Nacional",
        titulo,
        descricao: categoriaNode ? normalizarEspacos(categoriaNode.textContent) : null,
        data_publicacao: dataNode ? normalizarEspacos(dataNode.textContent) : null,
        url: new URL(href, url).toString(),
      });
    }

    if (linhas.length > 0) {
      const { error } = await supabase.from("notas_tecnicas").upsert(linhas, {
        onConflict: "fonte,titulo,url",
        ignoreDuplicates: true,
      });
      if (error) resultado.erros.push(`NFSe upsert: ${error.message}`);
      else resultado.notas += linhas.length;
    }
  } catch (ex) {
    resultado.erros.push(`NFSe: ${(ex as Error).message}`);
  }
}

// ---------- notas técnicas: SPED (monitor de mudança por hash) ----------

const PAGINAS_SPED = [
  { nome: "ECD", url: "https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/sped-sistema-publico-de-escrituracao-digital/escrituracao-contabil-digital-ecd/escrituracao-contabil-digital-ecd" },
  { nome: "ECF", url: "https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/sped-sistema-publico-de-escrituracao-digital/escrituracao-contabil-fiscal-ecf/sped-programa-sped-contabil-fiscal" },
  { nome: "EFD ICMS-IPI", url: "https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/sped-sistema-publico-de-escrituracao-digital/escrituracao-fiscal-digital-efd/escrituracao-fiscal-digital-efd" },
  { nome: "EFD-Contribuições", url: "https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/sped-sistema-publico-de-escrituracao-digital/efd-contribuicoes/programa-validador-da-escrituracao-fiscal-digital-das-contribuicoes-incidentes-sobre-a-receita-efd-contribuicoes-2" },
];

async function verificarSped(resultado: Resultado) {
  for (const pagina of PAGINAS_SPED) {
    const fonte = `SPED - ${pagina.nome}`;
    try {
      const html = await fetchComSessao(pagina.url);
      const doc = parseHtml(html);
      const texto = normalizarEspacos(doc.body?.textContent ?? html);
      const hash = await sha256(texto);

      const { data: anterior, error: erroLeitura } = await supabase
        .from("sped_hash_atual")
        .select("hash")
        .eq("fonte", fonte)
        .maybeSingle();
      if (erroLeitura) {
        resultado.erros.push(`SPED ${pagina.nome} leitura hash: ${erroLeitura.message}`);
        continue;
      }

      if (anterior?.hash === hash) continue; // nada mudou

      const { error: erroUpsertHash } = await supabase
        .from("sped_hash_atual")
        .upsert({ fonte, hash, atualizado_em: new Date().toISOString() });
      if (erroUpsertHash) {
        resultado.erros.push(`SPED ${pagina.nome} upsert hash: ${erroUpsertHash.message}`);
        continue;
      }

      // Sem hash anterior = primeira vez que vemos essa página, não é uma mudança real.
      if (!anterior) continue;

      const linha = {
        fonte,
        titulo: `Conteúdo da página atualizado (hash ${hash})`,
        descricao: `Alguma mudança foi detectada na página do módulo ${pagina.nome} do SPED (sem detalhamento automático — confira o link para ver o que mudou).`,
        data_publicacao: new Date().toLocaleDateString("pt-BR"),
        url: pagina.url,
      };

      const { error } = await supabase.from("notas_tecnicas").upsert([linha], {
        onConflict: "fonte,titulo,url",
        ignoreDuplicates: true,
      });
      if (error) resultado.erros.push(`SPED ${pagina.nome} upsert: ${error.message}`);
      else resultado.notas += 1;
    } catch (ex) {
      resultado.erros.push(`SPED ${pagina.nome}: ${(ex as Error).message}`);
    }
  }
}

// ---------- monitores externos independentes (Sefaz-BA) ----------
//
// A página oficial de disponibilidade (nfe.fazenda.gov.br) demora a refletir
// quedas — já mostrou "tudo verde" com a NF-e da BA totalmente fora do ar há
// mais de 20h. Esses três monitores consultam o webservice de autorização de
// verdade e expõem o resultado em JSON (API usada pelas próprias páginas deles,
// não scraping de HTML), então são fontes rápidas e estáveis. Cada fonte é
// independente: se uma falhar, as outras continuam sendo gravadas, e a que
// falhou fica com verificado_em antigo (o site mostra "sem dados recentes").

// CT-e retirado do Verificador (pedido do usuário) — não é mais coletado.
type Documento = "NFe" | "NFCe" | "MDFe";
type EstadoMonitor = "ok" | "lento" | "instavel" | "fora" | "manutencao" | "desconhecido";

interface LinhaMonitor {
  fonte: string;
  documento: Documento;
  estado: EstadoMonitor;
  detalhe: string | null;
  atualizado_na_fonte: string | null;
  verificado_em: string;
  // Início do estado atual, quando a fonte informa; null deixa o trigger do
  // banco marcar/manter (vira "agora" quando o estado muda).
  estado_desde: string | null;
  // Orientação de contingência dada pela própria fonte, quando houver.
  orientacao: string | null;
}

const TIMEOUT_MONITOR_MS = 15_000;

// O Monitor Nacional limita 120 req/min POR IP, e IPs de datacenter (Supabase,
// GitHub, Cloudflare) são compartilhados com muita gente — a cota às vezes
// chega esgotada e ele devolve 429. Mas o 429 vem com Retry-After de poucos
// segundos (a janela é de 1 min): esperar o tempo indicado e tentar de novo
// resolve quase sempre. Teto de espera pra não estourar o tempo da function.
const MAX_TENTATIVAS_429 = 3;
const ESPERA_MAXIMA_429_S = 20;

async function buscarJson(url: string): Promise<unknown> {
  for (let tentativa = 1; ; tentativa++) {
    const resp = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MONITOR_MS),
    });

    if (resp.status === 429 && tentativa < MAX_TENTATIVAS_429) {
      await resp.body?.cancel();
      const indicado = Number(resp.headers.get("retry-after") ?? resp.headers.get("x-ratelimit-reset") ?? "5");
      const espera = Math.min(Number.isFinite(indicado) && indicado > 0 ? indicado + 1 : 5, ESPERA_MAXIMA_429_S);
      await new Promise((r) => setTimeout(r, espera * 1000));
      continue;
    }

    if (!resp.ok) throw new Error(`HTTP ${resp.status}${tentativa > 1 ? ` (após ${tentativa} tentativas)` : ""}`);
    return await resp.json();
  }
}

// Webmania (monitorsefaz.webmaniabr.com) — página de status hospedada no
// Instatus. Na BA, a NF-e é autorizada pela própria Sefaz-BA; NFC-e e
// MDF-e são autorizados pela SVRS (Sefaz Virtual do RS).
const WEBMANIA_COMPONENTES: Record<Documento, { grupo: string; nomes: string[] }> = {
  NFe: { grupo: "Autorizadores de NF-e", nomes: ["BA"] },
  NFCe: { grupo: "Autorizadores de NFC-e", nomes: ["BA", "SVRS"] },
  MDFe: { grupo: "Autorizadores de MDF-e", nomes: ["BA", "SVRS"] },
};

const WEBMANIA_ESTADO: Record<string, EstadoMonitor> = {
  OPERATIONAL: "ok",
  DEGRADEDPERFORMANCE: "lento",
  PARTIALOUTAGE: "instavel",
  MAJOROUTAGE: "fora",
  UNDERMAINTENANCE: "manutencao",
};

interface ComponenteInstatus {
  name: string;
  status: string;
  group: { name: string } | null;
  activeIncidents?: { id: string; name: string; started?: string }[];
}

interface ResumoInstatus {
  activeIncidents?: { id: string; lastUpdate?: { message?: string } }[];
}

async function coletarWebmania(agora: string): Promise<LinhaMonitor[]> {
  const dados = (await buscarJson("https://monitorsefaz.webmaniabr.com/v2/components.json")) as {
    components: ComponenteInstatus[];
  };

  // O texto do incidente (ex.: "As notas fiscais devem ser emitidas no
  // ambiente de contingência SVC-RS") só vem no summary.json. Se essa segunda
  // chamada falhar, segue sem orientação — o status em si não depende dela.
  const mensagemPorIncidente = new Map<string, string>();
  try {
    const resumo = (await buscarJson("https://monitorsefaz.webmaniabr.com/summary.json")) as ResumoInstatus;
    for (const inc of resumo.activeIncidents ?? []) {
      if (inc.lastUpdate?.message) mensagemPorIncidente.set(inc.id, inc.lastUpdate.message);
    }
  } catch {
    // sem orientação nesta rodada
  }

  const linhas: LinhaMonitor[] = [];
  for (const [documento, { grupo, nomes }] of Object.entries(WEBMANIA_COMPONENTES) as [Documento, typeof WEBMANIA_COMPONENTES[Documento]][]) {
    let componente: ComponenteInstatus | undefined;
    for (const nome of nomes) {
      componente = dados.components.find((c) => c.group?.name === grupo && c.name === nome);
      if (componente) break;
    }
    if (!componente) continue;

    const incidente = componente.activeIncidents?.[0];
    linhas.push({
      fonte: "Webmania",
      documento,
      estado: WEBMANIA_ESTADO[componente.status] ?? "desconhecido",
      detalhe: [`Autorizador: ${componente.name}`, incidente?.name].filter(Boolean).join(" — "),
      atualizado_na_fonte: null,
      verificado_em: agora,
      estado_desde: incidente?.started ?? null,
      orientacao: incidente ? mensagemPorIncidente.get(incidente.id) ?? null : null,
    });
  }
  return linhas;
}

// Monitor Nacional DF-e (monitornacionaldfe.com.br) — environment=1 é produção.
const MONITOR_NACIONAL_DOCUMENTO: Record<string, Documento> = {
  NFE: "NFe",
  NFCE: "NFCe",
  MDFE: "MDFe",
};

const MONITOR_NACIONAL_ESTADO: Record<string, EstadoMonitor> = {
  operational: "ok",
  degraded: "lento",
  warning: "instavel",
  unavailable: "fora",
  maintenance: "manutencao",
  unknown: "desconhecido",
};

interface DocumentoMonitorNacional {
  document: string;
  authorizerName: string;
  state: string;
  xmotivo: string | null;
  latencyObservedMs: number | null;
  lastCheckAt: string | null;
  inContingency: boolean;
  contingencyName: string | null;
}

async function coletarMonitorNacional(agora: string): Promise<LinhaMonitor[]> {
  const dados = (await buscarJson(
    "https://monitornacionaldfe.com.br/api/uf/BA/documents?environment=1",
  )) as DocumentoMonitorNacional[];

  const linhas: LinhaMonitor[] = [];
  for (const item of dados) {
    const documento = MONITOR_NACIONAL_DOCUMENTO[item.document];
    if (!documento) continue;

    const partes = [item.authorizerName];
    if (item.xmotivo) partes.push(item.xmotivo);
    if (item.latencyObservedMs != null) partes.push(`${item.latencyObservedMs} ms`);
    if (item.inContingency && item.contingencyName) partes.push(`em contingência: ${item.contingencyName}`);

    const estado = MONITOR_NACIONAL_ESTADO[item.state] ?? "desconhecido";
    linhas.push({
      fonte: "Monitor Nacional DF-e",
      documento,
      estado,
      detalhe: partes.join(" — "),
      atualizado_na_fonte: item.lastCheckAt,
      verificado_em: agora,
      // Só busca o "desde quando" de quem não está OK: é uma requisição a mais
      // por documento, e a cota deles por IP é apertada.
      estado_desde: estado === "ok" ? null : await buscarInicioMonitorNacional(item.document),
      orientacao: item.inContingency && item.contingencyName
        ? `Autorizador em contingência: ${item.contingencyName}`
        : null,
    });
  }
  return linhas;
}

async function buscarInicioMonitorNacional(codigoDocumento: string): Promise<string | null> {
  try {
    const dados = (await buscarJson(
      `https://monitornacionaldfe.com.br/api/uf/BA?document=${codigoDocumento}&environment=1`,
    )) as { since?: string | null };
    return dados.since ?? null;
  } catch {
    // sem início informado — o trigger do banco marca a hora em que viu a mudança
    return null;
  }
}

// Tecnospeed (monitor.tecnospeed.com.br) — status numérico com a mesma escala
// de tempo de resposta usada no resto do projeto. Não monitora MDF-e na BA
// (retorna lista vazia), então esse documento simplesmente não aparece.
const TECNOSPEED_DOCUMENTOS: Record<Documento, string> = {
  NFe: "nfe",
  NFCe: "nfce",
  MDFe: "mdfe",
};

const TECNOSPEED_ESTADO: Record<number, { estado: EstadoMonitor; rotulo: string }> = {
  1: { estado: "ok", rotulo: "Normal (até 2s)" },
  2: { estado: "lento", rotulo: "Lento (até 5s)" },
  3: { estado: "instavel", rotulo: "Muito lento (até 30s)" },
  4: { estado: "fora", rotulo: "Timeout (acima de 30s)" },
  5: { estado: "fora", rotulo: "Erro" },
};

interface LeituraTecnospeed {
  status: number;
  datahora: string;
  tempo: number | null;
  erro: string | null;
}

async function coletarTecnospeed(agora: string): Promise<LinhaMonitor[]> {
  const linhas: LinhaMonitor[] = [];
  for (const [documento, codigo] of Object.entries(TECNOSPEED_DOCUMENTOS) as [Documento, string][]) {
    const dados = (await buscarJson(
      `https://monitor.tecnospeed.com.br/monitores?current=true&worker_id=sefaz_${codigo}_envio_BA`,
    )) as LeituraTecnospeed[];
    const leitura = dados[0];
    if (!leitura) continue;

    const mapeado = TECNOSPEED_ESTADO[leitura.status] ?? { estado: "desconhecido" as EstadoMonitor, rotulo: `status ${leitura.status}` };
    const partes = [mapeado.rotulo];
    if (leitura.tempo != null) partes.push(`${leitura.tempo} ms`);
    if (leitura.erro) partes.push(leitura.erro);

    linhas.push({
      fonte: "Tecnospeed",
      documento,
      estado: mapeado.estado,
      detalhe: partes.join(" — "),
      atualizado_na_fonte: leitura.datahora,
      verificado_em: agora,
      // Tecnospeed não informa início nem orientação — o trigger do banco
      // marca a hora em que o estado mudou.
      estado_desde: null,
      orientacao: null,
    });
  }
  return linhas;
}

async function verificarMonitoresExternos(resultado: Resultado) {
  const agora = new Date().toISOString();
  const fontes: [string, (agora: string) => Promise<LinhaMonitor[]>][] = [
    ["Webmania", coletarWebmania],
    ["Monitor Nacional DF-e", coletarMonitorNacional],
    ["Tecnospeed", coletarTecnospeed],
  ];

  await Promise.all(
    fontes.map(async ([nome, coletar]) => {
      try {
        const linhas = await coletar(agora);
        if (linhas.length === 0) {
          resultado.erros.push(`${nome}: nenhum dado da BA encontrado na resposta`);
          return;
        }
        const { error } = await supabase.from("monitores_externos").upsert(linhas, { onConflict: "fonte,documento" });
        if (error) resultado.erros.push(`${nome} upsert: ${error.message}`);
      } catch (ex) {
        resultado.erros.push(`${nome}: ${(ex as Error).message}`);
      }
    }),
  );
}

// ---------- alertas push (queda / volta) ----------
//
// Mesma regra do site: um documento está com problema quando pelo menos 2
// monitores independentes, com leitura recente, dizem fora/instável. Só avisa
// na MUDANÇA de estado (guardada em alertas_estado), não a cada 2 min.
// "Voltou" exige 2 monitores recentes dizendo OK/lento — se os monitores só
// pararam de responder, não é volta, é falta de dado, e não avisa nada.

const VAPID_PUBLICA = Deno.env.get("VAPID_PUBLIC_KEY");
const VAPID_PRIVADA = Deno.env.get("VAPID_PRIVATE_KEY");
const VAPID_ASSUNTO = Deno.env.get("VAPID_SUBJECT") ?? "https://verificador.rafaelcosme.com";
const VALIDADE_MONITOR_MS = 10 * 60 * 1000;

const ROTULO_DOCUMENTO: Record<Documento, string> = { NFe: "NF-e", NFCe: "NFC-e", MDFe: "MDF-e" };
const DOCUMENTOS_COM_ALERTA: Documento[] = ["NFe", "NFCe"];

function formatarDuracao(ms: number): string {
  const minutos = Math.max(1, Math.round(ms / 60000));
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 48) return minutos % 60 ? `${horas} h ${minutos % 60} min` : `${horas} h`;
  return `${Math.floor(horas / 24)} dias`;
}

function horaBahia(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

interface Inscricao {
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function enviarParaTodos(mensagem: { titulo: string; corpo: string; tag: string }, resultado: Resultado) {
  const { default: webpush } = await import("npm:web-push@3.6.7");
  webpush.setVapidDetails(VAPID_ASSUNTO, VAPID_PUBLICA!, VAPID_PRIVADA!);

  const { data: inscricoes, error } = await supabase.from("push_inscricoes").select("endpoint,p256dh,auth");
  if (error) {
    resultado.erros.push(`alertas: leitura das inscrições: ${error.message}`);
    return;
  }

  const payload = JSON.stringify({ ...mensagem, url: "/" });
  await Promise.all(
    ((inscricoes ?? []) as Inscricao[]).map(async (i) => {
      try {
        await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, payload, { TTL: 3600 });
        await supabase.from("push_inscricoes").update({ ultimo_envio_em: new Date().toISOString() }).eq("endpoint", i.endpoint);
      } catch (ex) {
        const status = (ex as { statusCode?: number }).statusCode;
        // 404/410: o navegador cancelou a inscrição (desativou, limpou dados) — remove.
        if (status === 404 || status === 410) {
          await supabase.from("push_inscricoes").delete().eq("endpoint", i.endpoint);
        } else {
          resultado.erros.push(`alertas: envio falhou (${status ?? (ex as Error).message})`);
        }
      }
    }),
  );
}

interface LinhaMonitorGravada {
  fonte: string;
  documento: Documento;
  estado: EstadoMonitor;
  verificado_em: string;
  estado_desde: string | null;
  orientacao: string | null;
}

async function avaliarAlertas(resultado: Resultado) {
  if (!VAPID_PUBLICA || !VAPID_PRIVADA) {
    resultado.erros.push("alertas: chaves VAPID não configuradas");
    return;
  }

  const [{ data: monitores, error: erroMonitores }, { data: estados, error: erroEstados }] = await Promise.all([
    supabase.from("monitores_externos").select("fonte,documento,estado,verificado_em,estado_desde,orientacao"),
    supabase.from("alertas_estado").select("documento,em_problema,desde"),
  ]);
  if (erroMonitores || erroEstados) {
    resultado.erros.push(`alertas: leitura: ${(erroMonitores ?? erroEstados)!.message}`);
    return;
  }

  const agora = Date.now();
  // Só NF-e e NFC-e geram alerta (pedido do usuário); MDF-e continua
  // aparecendo no site, mas não notificam.
  for (const documento of DOCUMENTOS_COM_ALERTA) {
    const recentes = ((monitores ?? []) as LinhaMonitorGravada[]).filter(
      (m) => m.documento === documento && agora - new Date(m.verificado_em).getTime() <= VALIDADE_MONITOR_MS,
    );
    const ruins = recentes.filter((m) => m.estado === "fora" || m.estado === "instavel");
    const bons = recentes.filter((m) => m.estado === "ok" || m.estado === "lento");

    let emProblema: boolean;
    // Basta 1 monitor acusar (pedido do usuário); volta ao normal quando
    // nenhum monitor fresco acusa e pelo menos 1 diz que está ok.
    if (ruins.length >= 1) emProblema = true;
    else if (bons.length >= 1) emProblema = false;
    else continue; // dado insuficiente — não decide nada nesta rodada

    const anterior = (estados ?? []).find((e) => e.documento === documento);
    const agoraIso = new Date().toISOString();

    if (!anterior) {
      // Primeira vez: só registra o estado atual, sem notificar.
      await supabase.from("alertas_estado").insert({ documento, em_problema: emProblema, desde: agoraIso });
      continue;
    }
    if (anterior.em_problema === emProblema) continue;

    await supabase.from("alertas_estado").update({ em_problema: emProblema, desde: agoraIso, atualizado_em: agoraIso }).eq("documento", documento);

    const rotulo = ROTULO_DOCUMENTO[documento];
    if (emProblema) {
      const fora = ruins.some((m) => m.estado === "fora");
      const orientacao = ruins.find((m) => m.orientacao)?.orientacao;
      await enviarParaTodos({
        titulo: `⚠️ ${rotulo} ${fora ? "fora do ar" : "instável"} na Bahia`,
        corpo: `Apontado por ${ruins.map((m) => m.fonte).join(" e ")}.${orientacao ? " " + orientacao : ""}`,
        tag: `alerta-${documento}`,
      }, resultado);
    } else {
      const duracao = anterior.desde ? ` Ficou com problema por ${formatarDuracao(agora - new Date(anterior.desde).getTime())} (desde ${horaBahia(anterior.desde)}).` : "";
      await enviarParaTodos({
        titulo: `✅ ${rotulo} voltou ao normal na Bahia`,
        corpo: `Confirmado por ${bons.map((m) => m.fonte).join(" e ")}.${duracao}`,
        tag: `alerta-${documento}`,
      }, resultado);
    }
  }
}

// ---------- throttle ----------

// Essa function é pública (verify_jwt=false, precisa ser chamada pelo pg_cron
// e pelo botão "Atualizar agora"), então não há autenticação — sem limite de
// chamadas, qualquer um que descobrisse a URL poderia martelar o endpoint e
// gerar tráfego repetido contra sites de terceiros (SVRS, gov.br/nfse,
// Receita). O pg_cron chama a cada 2 min, então 60s de intervalo mínimo não
// atrapalha o funcionamento normal.
const NOME_FUNCAO = "verificar";
const INTERVALO_MINIMO_SEGUNDOS = 60;

async function jaExecutouRecentemente(): Promise<{ recente: boolean; segundosAtras: number }> {
  const { data } = await supabase
    .from("funcao_ultima_execucao")
    .select("executado_em")
    .eq("funcao", NOME_FUNCAO)
    .maybeSingle();

  if (!data) return { recente: false, segundosAtras: Infinity };

  const segundosAtras = (Date.now() - new Date(data.executado_em).getTime()) / 1000;
  return { recente: segundosAtras < INTERVALO_MINIMO_SEGUNDOS, segundosAtras };
}

async function marcarExecucaoAgora() {
  await supabase
    .from("funcao_ultima_execucao")
    .upsert({ funcao: NOME_FUNCAO, executado_em: new Date().toISOString() });
}

// ---------- handler principal ----------

// O botão "Atualizar agora" do site chama essa function direto do navegador
// (origem diferente: verificadorcoala.pages.dev -> *.supabase.co), então
// precisa dos cabeçalhos CORS — sem eles o navegador bloqueia a chamada.
// Restrito à origem real do site (em vez de "*") pra que só o próprio site
// consiga disparar essa chamada a partir do navegador de um visitante; o
// pg_cron chama de servidor pra servidor, então não passa pelo CORS.
const cabecalhosCors = {
  "Access-Control-Allow-Origin": "https://verificadorcoala.pages.dev",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: cabecalhosCors });
  }

  const { recente, segundosAtras } = await jaExecutouRecentemente();
  if (recente) {
    return new Response(
      JSON.stringify({
        executado: false,
        motivo: `Já rodou há ${segundosAtras.toFixed(0)}s — espera pelo menos ${INTERVALO_MINIMO_SEGUNDOS}s entre execuções.`,
      }),
      { status: 429, headers: { "Content-Type": "application/json", ...cabecalhosCors } },
    );
  }
  await marcarExecucaoAgora();

  const resultado: Resultado = { notas: 0, erros: [] };

  // Primeiro (e mais rápido): status de disponibilidade é o que mais importa
  // estar fresco; as notas técnicas abaixo dependem de sites mais lentos.
  await verificarMonitoresExternos(resultado);
  try {
    await avaliarAlertas(resultado);
  } catch (ex) {
    // Falha nos alertas nunca pode impedir o resto da verificação.
    resultado.erros.push(`alertas: ${(ex as Error).message}`);
  }
  await verificarMdfe(resultado);
  await verificarNfse(resultado);
  await verificarSped(resultado);

  return new Response(JSON.stringify(resultado, null, 2), {
    headers: { "Content-Type": "application/json", ...cabecalhosCors },
  });
});
