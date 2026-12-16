const headers = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
};

let ultimosPontosGrafico = null;

// ---------- portão de senha ----------

const SENHA_ACESSO = "any@2019";
const CHAVE_SESSAO_SENHA = "coala-verifica-autenticado";

function pedirPermissaoNotificacao() {
  const aviso = document.getElementById("avisoNotificacaoBloqueada");
  if (typeof Notification === "undefined") return;

  if (Notification.permission === "default") {
    Notification.requestPermission().then(() => pedirPermissaoNotificacao());
    return;
  }

  // Depois de negada, o navegador não deixa mais mostrar o pop-up nativo de
  // novo (proteção contra site insistindo) — só dá pra reverter manualmente
  // nas configurações do site. Por isso, em vez de "perguntar de novo",
  // mostra um aviso na tela lembrando de liberar manualmente.
  aviso.classList.toggle("oculta", Notification.permission !== "denied");
}

function notificar(titulo, corpo) {
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  new Notification(titulo, { body: corpo, icon: "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f428.png" });
}

const portao = document.getElementById("portaoSenha");
if (sessionStorage.getItem(CHAVE_SESSAO_SENHA) === "1") {
  portao.classList.add("oculto");
  pedirPermissaoNotificacao();
}

document.getElementById("formSenha").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const valor = document.getElementById("campoSenha").value;
  if (valor === SENHA_ACESSO) {
    sessionStorage.setItem(CHAVE_SESSAO_SENHA, "1");
    portao.classList.add("oculto");
    pedirPermissaoNotificacao();
  } else {
    document.getElementById("erroSenha").style.display = "block";
  }
});

document.getElementById("botaoSair").addEventListener("click", () => {
  sessionStorage.removeItem(CHAVE_SESSAO_SENHA);
  document.getElementById("campoSenha").value = "";
  document.getElementById("erroSenha").style.display = "none";
  portao.classList.remove("oculto");
});

// ---------- tema claro/escuro ----------

const CHAVE_TEMA = "coala-verifica-tema";

function aplicarTema(tema) {
  document.documentElement.setAttribute("data-theme", tema);
  document.getElementById("botaoTema").textContent = tema === "light" ? "🌙" : "☀️";
  localStorage.setItem(CHAVE_TEMA, tema);
  if (ultimosPontosGrafico) atualizarGrafico(ultimosPontosGrafico);
}

document.getElementById("botaoTema").addEventListener("click", () => {
  const atual = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
  aplicarTema(atual);
});

aplicarTema(localStorage.getItem(CHAVE_TEMA) || "dark");

async function supabaseGet(caminho) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, { headers });
  if (!resp.ok) throw new Error(`Erro ${resp.status} ao consultar ${caminho}`);
  return await resp.json();
}

// ---------- navegação entre seções ----------

document.querySelectorAll(".aba-principal").forEach((botao) => {
  botao.addEventListener("click", () => {
    document.querySelectorAll(".aba-principal").forEach((b) => b.classList.remove("ativa"));
    botao.classList.add("ativa");
    const secao = botao.dataset.secao;
    document.querySelectorAll("main > section.secao").forEach((s) => {
      s.classList.toggle("oculta", s.id !== `secao-${secao}`);
    });
  });
});

let documentoAtivo = "NFe";
let grafico = null;

document.querySelectorAll(".aba-doc").forEach((botao) => {
  botao.addEventListener("click", async () => {
    document.querySelectorAll(".aba-doc").forEach((b) => b.classList.remove("ativa"));
    botao.classList.add("ativa");
    documentoAtivo = botao.dataset.doc;
    await carregarStatus();
  });
});

// ---------- seção status Sefaz ----------

// Linha da página oficial de disponibilidade (nfe.fazenda.gov.br) que
// corresponde a cada aba. NFC-e, MDF-e e NFS-e da Bahia não têm disponibilidade
// oficial publicada (a NFC-e e o MDF-e são da SVRS, cujo portal só lista
// endereços; a NFS-e Nacional não tem painel) — antes a aba NFC-e mostrava a
// linha da NF-e por engano. CT-e foi retirado do Verificador (pedido do usuário).
const DOCUMENTO_OFICIAL_POR_ABA = { NFe: "NFe / NFCe", NFCe: null, MDFe: null, NFSe: null };

// Servidor que a nossa medição de tempo de resposta consulta em cada aba —
// sempre o que realmente autoriza aquele documento pra Bahia.
const SERVIDOR_MEDIDO_POR_ABA = {
  NFe: "Sefaz-BA (nfe.sefaz.ba.gov.br) — autorizador da NF-e na Bahia",
  NFCe: "SVRS (nfce.svrs.rs.gov.br) — autorizador da NFC-e na Bahia",
  MDFe: "SVRS (mdfe.svrs.rs.gov.br) — autorizador do MDF-e em todo o país",
  NFSe: "Sefin Nacional (sefin.nfse.gov.br) — Ambiente Nacional da NFS-e",
};
const NIVEL_PARA_Y = { Normal: 1, Lento: 2, MuitoLento: 3, Timeout: 4, Erro: 5 };
const COR_NIVEL = {
  Normal: "#5eb1fa",
  Lento: "#e6c83c",
  MuitoLento: "#e68c28",
  Timeout: "#dc4646",
  Erro: "#9632a0",
};

async function carregarStatus() {
  const nomeOficial = DOCUMENTO_OFICIAL_POR_ABA[documentoAtivo];
  document.getElementById("servidorMedido").textContent = `Servidor medido: ${SERVIDOR_MEDIDO_POR_ABA[documentoAtivo]}`;

  if (!nomeOficial) {
    const alvo = { NFCe: "a NFC-e da Bahia", MDFe: "o MDF-e da Bahia", NFSe: "a NFS-e Nacional" }[documentoAtivo] || documentoAtivo;
    document.querySelector("#tabelaServicos tbody").innerHTML =
      `<tr><td colspan="2" class="texto-apagado">Não existe disponibilidade oficial publicada para ${alvo}. Use os monitores independentes (acima) e o tempo de resposta (abaixo).</td></tr>`;
  } else {
    try {
      const servicos = await supabaseGet(
        `disponibilidade_oficial?documento=eq.${encodeURIComponent(nomeOficial)}&select=*&order=verificado_em.desc&limit=30`
      );
      preencherTabelaServicos(servicos);
    } catch (e) {
      console.error(e);
    }
  }

  try {
    // Janela deslizante de 1h: sempre "agora menos 1h" pra frente, então o
    // ponto mais antigo vai saindo sozinho conforme o tempo passa, em vez de
    // ficar preso num início fixo.
    const umaHoraAtras = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const pontos = await supabaseGet(
      `resposta_tempo?documento=eq.${encodeURIComponent(documentoAtivo)}&verificado_em=gte.${umaHoraAtras}&select=*&order=verificado_em.desc&limit=120`
    );
    pontos.reverse();
    atualizarGrafico(pontos);
  } catch (e) {
    console.error(e);
  }

  const monitores = await carregarMonitoresExternos();
  const problemas = problemasPorConsenso(monitores);
  await atualizarStatusGeral(problemas);
  preencherOrientacao(problemas);
  preencherTabelaMonitores(monitores);
  await verificarDadosDesatualizados(monitores);
}

// ---------- monitores externos independentes ----------

const FONTES_MONITOR = ["Webmania", "Monitor Nacional DF-e", "Tecnospeed"];
const DOCUMENTOS_MONITOR = [
  { codigo: "NFe", rotulo: "NF-e" },
  { codigo: "NFCe", rotulo: "NFC-e" },
  { codigo: "MDFe", rotulo: "MDF-e" },
];
const ROTULO_ESTADO_MONITOR = {
  ok: "OK",
  lento: "Lento",
  instavel: "Instável",
  fora: "Fora do ar",
  manutencao: "Manutenção",
  desconhecido: "Indefinido",
};
// A coleta roda a cada ~2 min; passou bem disso sem atualizar, a fonte parou
// de responder — mostra "sem dados recentes" em vez de um estado velho como atual.
const VALIDADE_MONITOR_MS = 10 * 60 * 1000;

async function carregarMonitoresExternos() {
  try {
    return await supabaseGet("monitores_externos?select=*");
  } catch (e) {
    console.error(e);
    return null;
  }
}

function monitorEstaFresco(m) {
  return Date.now() - new Date(m.verificado_em).getTime() <= VALIDADE_MONITOR_MS;
}

function formatarHora(iso) {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function formatarDataHora(iso) {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatarDuracao(ms) {
  const minutos = Math.max(1, Math.round(ms / 60000));
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 48) {
    const resto = minutos % 60;
    return resto ? `${horas} h ${resto} min` : `${horas} h`;
  }
  return `${Math.floor(horas / 24)} dias`;
}

// Usada quando o próprio monitor não informou o que fazer. NF-e na BA: o SVC
// é o SVC-RS (o mesmo que a Sefaz-BA ativou na queda de dez/2026). NFC-e não
// tem SVC — a contingência é offline, no próprio emissor.
const ORIENTACAO_PADRAO = {
  NFe: "Emita em contingência SVC-RS (tpEmis 7), o ambiente de contingência da NF-e para a Bahia.",
  NFCe: "A NFC-e não tem ambiente SVC: use a contingência offline do seu emissor (tpEmis 9) e transmita as notas quando a autorização voltar.",
  MDFe: "Siga o procedimento de contingência do seu emissor e acompanhe os comunicados oficiais da Sefaz.",
};

// Documentos que pelo menos 1 monitor independente (com dado fresco) aponta
// como fora do ar/instável — pedido do usuário: basta um acusar (o Monitor
// Nacional já acusou sozinho uma queda real); "lento" não conta como problema.
// "desde" usa o início MAIS RECENTE entre os monitores que concordam — assim a
// duração mostrada é "há pelo menos X", nunca exagerada por um monitor só.
function problemasPorConsenso(monitores) {
  if (!monitores) return [];
  const problemas = [];
  for (const { codigo, rotulo } of DOCUMENTOS_MONITOR) {
    const ruins = monitores.filter(
      (m) => m.documento === codigo && monitorEstaFresco(m) && (m.estado === "fora" || m.estado === "instavel")
    );
    if (ruins.length < 1) continue;

    const inicios = ruins.map((m) => m.estado_desde).filter(Boolean).map((d) => new Date(d).getTime());
    const comOrientacao = ruins.find((m) => m.orientacao);
    problemas.push({
      codigo,
      rotulo,
      fora: ruins.some((m) => m.estado === "fora"),
      fontes: ruins.map((m) => m.fonte),
      desde: inicios.length ? new Date(Math.max(...inicios)).toISOString() : null,
      orientacao: comOrientacao ? comOrientacao.orientacao : ORIENTACAO_PADRAO[codigo],
      fonteOrientacao: comOrientacao ? comOrientacao.fonte : null,
    });
  }
  return problemas;
}

function preencherOrientacao(problemas) {
  const caixa = document.getElementById("orientacaoIncidentes");
  caixa.textContent = "";
  caixa.classList.toggle("oculta", problemas.length === 0);

  // textContent em tudo: a orientação pode vir de site de terceiro.
  for (const p of problemas) {
    const titulo = document.createElement("p");
    const destaque = document.createElement("strong");
    destaque.textContent = `${p.rotulo} ${p.fora ? "fora do ar" : "instável"}`;
    titulo.append(destaque);
    const tempo = p.desde ? ` há pelo menos ${formatarDuracao(Date.now() - new Date(p.desde).getTime())} (desde ${formatarDataHora(p.desde)})` : "";
    titulo.append(`${tempo} — segundo ${p.fontes.join(" e ")}.`);

    const oQueFazer = document.createElement("p");
    oQueFazer.textContent = `O que fazer: ${p.orientacao}`;

    const fonte = document.createElement("p");
    fonte.className = "fonte-orientacao";
    fonte.textContent = p.fonteOrientacao ? `Orientação informada por ${p.fonteOrientacao}.` : "Orientação geral (o monitor não informou uma específica).";

    caixa.append(titulo, oQueFazer, fonte);
  }
}

// ---------- alertas push (funcionam com o site fechado) ----------
// O navegador se inscreve num serviço de push (Google/Mozilla/Apple/Microsoft)
// e a inscrição é guardada pela Edge Function "inscrever-alertas". Quando a
// Edge Function "verificar" detecta queda ou volta, envia o alerta, que o
// sw.js mostra como notificação mesmo sem nenhuma aba do site aberta.

let alertasPushAtivos = false;
const URL_INSCRICAO_ALERTAS = `${SUPABASE_URL}/functions/v1/inscrever-alertas`;

function base64UrlParaBytes(base64Url) {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function suportaAlertasPush() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && Boolean(VAPID_PUBLIC_KEY);
}

async function inscricaoAtual() {
  const registro = await navigator.serviceWorker.getRegistration("/");
  return registro ? await registro.pushManager.getSubscription() : null;
}

async function enviarInscricao(metodo, inscricao) {
  const resp = await fetch(URL_INSCRICAO_ALERTAS, {
    method: metodo,
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(inscricao.toJSON()),
  });
  if (!resp.ok) throw new Error(`Erro ${resp.status} ao ${metodo === "POST" ? "ativar" : "desativar"} os alertas`);
}

async function atualizarBotaoAlertas() {
  const botao = document.getElementById("botaoAlertas");
  const texto = document.getElementById("textoAlertas");
  if (!suportaAlertasPush()) {
    botao.hidden = true;
    texto.textContent = VAPID_PUBLIC_KEY
      ? "Este navegador não suporta alertas push. No iPhone, adicione o site à Tela de Início primeiro."
      : "Alertas push ainda não configurados.";
    return;
  }

  const inscricao = await inscricaoAtual();
  alertasPushAtivos = Boolean(inscricao);
  botao.hidden = false;
  botao.disabled = false;
  if (inscricao) {
    botao.textContent = "🔕 Desativar alertas";
    botao.classList.add("ativo");
    texto.textContent = "✅ Alertas ativos neste navegador: você será avisado quando a NF-e ou a NFC-e da Bahia cair e quando voltar, mesmo com o site fechado.";
  } else if (Notification.permission === "denied") {
    botao.textContent = "🔔 Ativar alertas";
    botao.classList.remove("ativo");
    texto.textContent = "As notificações deste site estão bloqueadas no navegador. Libere no ícone de cadeado ao lado do endereço e tente de novo.";
  } else {
    botao.textContent = "🔔 Ativar alertas";
    botao.classList.remove("ativo");
    texto.textContent = "Receba um alerta no computador ou celular quando a NF-e ou a NFC-e da Bahia cair e quando voltar — mesmo com o site fechado.";
  }
}

document.getElementById("botaoAlertas").addEventListener("click", async () => {
  const botao = document.getElementById("botaoAlertas");
  const texto = document.getElementById("textoAlertas");
  botao.disabled = true;
  try {
    const existente = await inscricaoAtual();
    if (existente) {
      await enviarInscricao("DELETE", existente).catch(() => {}); // remove no servidor mesmo se falhar aqui
      await existente.unsubscribe();
    } else {
      const permissao = await Notification.requestPermission();
      if (permissao !== "granted") {
        await atualizarBotaoAlertas();
        return;
      }
      const registro = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const nova = await registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlParaBytes(VAPID_PUBLIC_KEY),
      });
      try {
        await enviarInscricao("POST", nova);
      } catch (e) {
        await nova.unsubscribe(); // não deixa inscrição "fantasma" que o servidor não conhece
        throw e;
      }
    }
    await atualizarBotaoAlertas();
  } catch (e) {
    console.error(e);
    botao.disabled = false;
    texto.textContent = `Não foi possível concluir: ${e.message}. Tente de novo em instantes.`;
  }
});

atualizarBotaoAlertas();

// ---------- aviso de coleta parada ----------
// Se a coleta automática parar (GitHub Actions ou pg_cron), o site seguiria
// mostrando o último estado como se fosse atual. Esse aviso deixa explícito.
const LIMITE_DADOS_PARADOS_MS = 10 * 60 * 1000;

async function verificarDadosDesatualizados(monitores) {
  const aviso = document.getElementById("avisoDadosDesatualizados");
  const parados = [];

  try {
    const [ultima] = await supabaseGet("resposta_tempo?select=verificado_em&order=verificado_em.desc&limit=1");
    if (ultima && Date.now() - new Date(ultima.verificado_em).getTime() > LIMITE_DADOS_PARADOS_MS) {
      parados.push(`a medição de tempo de resposta da Sefaz (última às ${formatarDataHora(ultima.verificado_em)}, há ${formatarDuracao(Date.now() - new Date(ultima.verificado_em).getTime())})`);
    }
  } catch (e) {
    console.error(e);
  }

  if (monitores && monitores.length > 0) {
    const maisRecente = Math.max(...monitores.map((m) => new Date(m.verificado_em).getTime()));
    if (Date.now() - maisRecente > LIMITE_DADOS_PARADOS_MS) {
      parados.push(`os monitores independentes (última leitura às ${formatarDataHora(new Date(maisRecente).toISOString())}, há ${formatarDuracao(Date.now() - maisRecente)})`);
    }
  }

  aviso.classList.toggle("oculta", parados.length === 0);
  aviso.textContent = parados.length
    ? `⚠️ Dados desatualizados: ${parados.join(" e ")}. A coleta automática pode estar parada — o que aparece abaixo pode não refletir a situação atual.`
    : "";
}

function preencherTabelaMonitores(monitores) {
  const corpo = document.querySelector("#tabelaMonitores tbody");
  corpo.innerHTML = "";

  if (!monitores) {
    corpo.innerHTML = `<tr><td colspan="4" class="texto-apagado">Não foi possível carregar os monitores agora — nova tentativa em ~2 min.</td></tr>`;
    return;
  }

  // Monta com textContent (nunca innerHTML) porque o "detalhe" vem de sites de
  // terceiros — evita que um texto malicioso vindo deles vire HTML/script aqui.
  for (const { codigo, rotulo } of DOCUMENTOS_MONITOR) {
    const linha = document.createElement("tr");
    const celulaDoc = document.createElement("td");
    celulaDoc.textContent = rotulo;
    linha.appendChild(celulaDoc);

    for (const fonte of FONTES_MONITOR) {
      const celula = document.createElement("td");
      const selo = document.createElement("span");
      const bolinha = document.createElement("span");
      bolinha.className = "bolinha-mini";
      const texto = document.createElement("span");
      selo.append(bolinha, texto);

      const m = monitores.find((x) => x.fonte === fonte && x.documento === codigo);
      if (!m) {
        selo.className = "selo-monitor sem-dados";
        texto.textContent = "—";
        selo.title = `${fonte} não monitora ${rotulo} na Bahia (ou ainda não houve leitura).`;
      } else if (!monitorEstaFresco(m)) {
        selo.className = "selo-monitor sem-dados";
        texto.textContent = "Sem dados recentes";
        selo.title = `Última leitura com sucesso às ${formatarHora(m.verificado_em)} — a fonte não respondeu desde então.\nÚltimo estado: ${ROTULO_ESTADO_MONITOR[m.estado] || m.estado}${m.detalhe ? " — " + m.detalhe : ""}`;
      } else {
        selo.className = `selo-monitor ${m.estado === "desconhecido" ? "sem-dados" : m.estado}`;
        texto.textContent = ROTULO_ESTADO_MONITOR[m.estado] || m.estado;
        const leitura = m.atualizado_na_fonte ? `Leitura do monitor às ${formatarHora(m.atualizado_na_fonte)}` : `Consultado às ${formatarHora(m.verificado_em)}`;
        const desde = m.estado_desde
          ? `${ROTULO_ESTADO_MONITOR[m.estado] || m.estado} desde ${formatarDataHora(m.estado_desde)} (há ${formatarDuracao(Date.now() - new Date(m.estado_desde).getTime())})`
          : null;
        selo.title = [m.detalhe, desde, leitura].filter(Boolean).join("\n");
      }

      celula.appendChild(selo);
      linha.appendChild(celula);
    }
    corpo.appendChild(linha);
  }
}

function preencherTabelaServicos(servicos) {
  const vistos = new Set();
  const linhas = [];
  for (const s of servicos) {
    if (vistos.has(s.servico)) continue;
    vistos.add(s.servico);
    linhas.push(s);
  }

  const corpo = document.querySelector("#tabelaServicos tbody");
  corpo.innerHTML = "";
  if (linhas.length === 0) {
    corpo.innerHTML = `<tr><td colspan="2" class="texto-apagado">Sem dados ainda — aguarde a próxima verificação automática.</td></tr>`;
    return;
  }

  for (const s of linhas) {
    const { texto, classe } =
      s.cor === "verde" ? { texto: "OK", classe: "status-ok" } :
      s.cor === "amarela" ? { texto: "Instável", classe: "status-instavel" } :
      { texto: "Falha", classe: "status-falha" };
    corpo.innerHTML += `<tr><td>${s.servico}</td><td class="${classe}">${texto}</td></tr>`;
  }
}

function atualizarGrafico(pontos) {
  ultimosPontosGrafico = pontos;

  const estilo = getComputedStyle(document.documentElement);
  const corTexto = estilo.getPropertyValue("--texto-apagado").trim();
  const corGrade = estilo.getPropertyValue("--borda").trim();
  const corDestaque = estilo.getPropertyValue("--destaque").trim();

  const ctx = document.getElementById("graficoResposta");
  const labels = pontos.map((p) => new Date(p.verificado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
  const dados = pontos.map((p) => NIVEL_PARA_Y[p.nivel] ?? null);
  const cores = pontos.map((p) => COR_NIVEL[p.nivel] ?? "#888");

  if (grafico) grafico.destroy();
  grafico = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        data: dados,
        borderColor: corDestaque,
        pointBackgroundColor: cores,
        pointBorderColor: cores,
        pointRadius: 5,
        tension: 0,
      }],
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        y: {
          min: 0.5, max: 5.5,
          ticks: {
            stepSize: 1,
            color: corTexto,
            callback: (v) => ({ 1: "Normal: <= 2s", 2: "Lento: <= 5s", 3: "Muito lento: < 30s", 4: "Timeout: > 30s", 5: "Erro" }[v] ?? ""),
          },
          grid: { color: corGrade },
        },
        x: {
          ticks: {
            color: corTexto,
            // Por padrão o Chart.js decide sozinho quais rótulos cabem sem
            // sobrepor e pode esconder justamente o mais recente. Mostra só
            // ~15 espaçados, mas o último (dado mais novo) sempre aparece.
            autoSkip: false,
            maxRotation: 60,
            minRotation: 60,
            callback: (_valor, indice) => {
              const passo = Math.max(1, Math.ceil(labels.length / 15));
              return indice === labels.length - 1 || indice % passo === 0 ? labels[indice] : "";
            },
          },
          grid: { color: corGrade },
        },
      },
    },
  });
}

let problemaConhecido = null; // null = ainda não temos uma leitura de referência

async function atualizarStatusGeral(problemas) {
  const bolinha = document.getElementById("bolinhaGeral");
  const texto = document.getElementById("textoStatusGeral");
  const ultimaVerificacao = document.getElementById("ultimaVerificacao");
  try {
    const disp = await supabaseGet("disponibilidade_oficial?select=*&order=verificado_em.desc&limit=30");
    const problemaOficial = disp.some((d) => d.cor !== "verde");
    // A página oficial demora a refletir quedas (já mostrou tudo verde com a
    // NF-e da BA fora do ar há quase um dia), então os monitores independentes
    // também contam — basta 1 deles acusar problema no documento.
    const temProblema = problemaOficial || problemas.length > 0;
    bolinha.className = "bolinha " + (temProblema ? "problema" : "ok");
    const resumoProblemas = problemas
      .map((p) => (p.desde ? `${p.rotulo} (há ${formatarDuracao(Date.now() - new Date(p.desde).getTime())})` : p.rotulo))
      .join(", ");
    texto.textContent = !temProblema
      ? "Tudo certo na Bahia!"
      : problemas.length > 0
        ? `Instabilidade na Bahia: ${resumoProblemas}`
        : "Instabilidade detectada para a Bahia";

    if (disp.length > 0) {
      const maisRecente = disp.reduce((a, b) => (a.verificado_em > b.verificado_em ? a : b));
      const hora = new Date(maisRecente.verificado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      ultimaVerificacao.textContent = `Última verificação: ${hora}`;
    }

    // Notificação só para NF-e e NFC-e (pedido do usuário) — MDF-e/NFS-e
    // continuam no site, mas não notificam. A linha oficial "NFe / NFCe" é a
    // da Sefaz-BA (NF-e).
    const problemasNotificaveis = problemas.filter((p) => p.codigo === "NFe" || p.codigo === "NFCe").map((p) => p.rotulo);
    if (disp.some((d) => d.documento === "NFe / NFCe" && d.cor !== "verde") && !problemasNotificaveis.includes("NF-e")) {
      problemasNotificaveis.push("NF-e");
    }
    const temProblemaNotificavel = problemasNotificaveis.length > 0;

    // Com os alertas push ativos, o aviso já chega pelo servidor — não duplica.
    if (problemaConhecido !== null && temProblemaNotificavel && !problemaConhecido && !alertasPushAtivos) {
      notificar("Verificador Coala — instabilidade na Sefaz", `Problema detectado na Bahia: ${problemasNotificaveis.join(" e ")}.`);
    }
    problemaConhecido = temProblemaNotificavel;
  } catch {
    bolinha.className = "bolinha";
    texto.textContent = "Sem dados";
  }
}

// ---------- histórico de instabilidade ----------

const TIPO_INSTABILIDADE_LABEL = {
  Lento: "Lento (até 5s)",
  MuitoLento: "Muito lento (até 30s)",
  Timeout: "Timeout (acima de 30s)",
  Erro: "Erro de conexão",
};

let todosHistoricoInstabilidade = [];

function formatarParaDatetimeLocal(data) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${data.getFullYear()}-${pad(data.getMonth() + 1)}-${pad(data.getDate())}T${pad(data.getHours())}:${pad(data.getMinutes())}`;
}

function definirJanelaPadraoHistorico() {
  const agora = new Date();
  const setentaEDuasHorasAtras = new Date(Date.now() - 72 * 60 * 60 * 1000);
  document.getElementById("filtroHistoricoDe").value = formatarParaDatetimeLocal(setentaEDuasHorasAtras);
  document.getElementById("filtroHistoricoAte").value = formatarParaDatetimeLocal(agora);
}

async function carregarHistoricoInstabilidade() {
  try {
    // Traz os registros de instabilidade mais recentes (qualquer nível
    // diferente de "Normal", nas 3 fontes); o filtro de data é aplicado no
    // cliente, então a janela padrão de 72h é só o valor inicial dos campos.
    todosHistoricoInstabilidade = await supabaseGet(
      `resposta_tempo?nivel=neq.Normal&documento=neq.CTe&select=*&order=verificado_em.desc&limit=1000`
    );
    aplicarFiltrosHistorico();
  } catch (e) {
    console.error(e);
  }
}

function aplicarFiltrosHistorico() {
  const fonte = document.getElementById("filtroFonteHistorico").value;
  const tipo = document.getElementById("filtroTipoHistorico").value;
  const de = document.getElementById("filtroHistoricoDe").value;
  const ate = document.getElementById("filtroHistoricoAte").value;

  let filtrados = todosHistoricoInstabilidade;
  if (fonte) filtrados = filtrados.filter((r) => r.documento === fonte);
  if (tipo) filtrados = filtrados.filter((r) => r.nivel === tipo);
  if (de) filtrados = filtrados.filter((r) => new Date(r.verificado_em) >= new Date(de));
  if (ate) filtrados = filtrados.filter((r) => new Date(r.verificado_em) <= new Date(ate));

  const corpo = document.querySelector("#tabelaHistoricoInstabilidade tbody");
  if (filtrados.length === 0) {
    corpo.innerHTML = `<tr><td colspan="4" class="texto-apagado">Nenhuma instabilidade encontrada para o filtro selecionado.</td></tr>`;
  } else {
    corpo.innerHTML = filtrados.map((r) => `
      <tr>
        <td>${r.documento}</td>
        <td>${new Date(r.verificado_em).toLocaleString("pt-BR")}</td>
        <td>${TIPO_INSTABILIDADE_LABEL[r.nivel] || r.nivel}</td>
        <td>${r.detalhe || "-"}</td>
      </tr>
    `).join("");
  }

  document.getElementById("contagemHistorico").textContent = `${filtrados.length} de ${todosHistoricoInstabilidade.length} registro(s)`;
}

const modalHistorico = document.getElementById("modalHistoricoInstabilidade");

document.getElementById("botaoHistoricoInstabilidade").addEventListener("click", async () => {
  modalHistorico.classList.remove("oculta");
  if (!document.getElementById("filtroHistoricoDe").value && !document.getElementById("filtroHistoricoAte").value) {
    definirJanelaPadraoHistorico();
  }
  await carregarHistoricoInstabilidade();
});

document.getElementById("btnFecharHistorico").addEventListener("click", () => {
  modalHistorico.classList.add("oculta");
});

modalHistorico.addEventListener("click", (ev) => {
  if (ev.target === modalHistorico) modalHistorico.classList.add("oculta");
});

["filtroFonteHistorico", "filtroTipoHistorico", "filtroHistoricoDe", "filtroHistoricoAte"].forEach((id) => {
  document.getElementById(id).addEventListener("input", aplicarFiltrosHistorico);
});

document.getElementById("btnLimparFiltrosHistorico").addEventListener("click", () => {
  document.getElementById("filtroFonteHistorico").value = "";
  document.getElementById("filtroTipoHistorico").value = "";
  definirJanelaPadraoHistorico();
  aplicarFiltrosHistorico();
});

// ---------- seções de lista filtrável (notas técnicas / manuais técnicos) ----------
// Mesma estrutura pras duas: fonte/título/descrição/data_publicacao/url/detectado_em,
// com os mesmos filtros e tabela — só muda a tabela do Supabase e os ids no DOM.

// O monitor de mudança do SPED grava "Conteúdo da página atualizado (hash ...)"
// pra saber quando algo mudou, mas isso não é uma nota técnica de verdade —
// não deve aparecer na lista de notas técnicas.
function ehNotaTecnicaDeVerdade(item) {
  return !item.titulo.startsWith("Conteúdo da página atualizado");
}

function criarListaFiltravel({ tabela, filtro, tituloNotificacao, ids }) {
  let todosItens = [];
  let idsConhecidos = null; // null = ainda não temos uma leitura de referência

  async function carregar() {
    // CT-e foi retirado do Verificador (pedido do usuário): notas antigas de
    // CT-e que ainda estejam no banco não aparecem na lista.
    let itens = await supabaseGet(`${tabela}?select=*&fonte=neq.CTe&order=detectado_em.desc&limit=1000`);
    if (filtro) itens = itens.filter(filtro);
    todosItens = itens;

    const idsAtuais = new Set(todosItens.map((n) => n.id));
    if (idsConhecidos) {
      for (const n of todosItens) {
        if (!idsConhecidos.has(n.id)) {
          notificar(`Verificador Coala — ${tituloNotificacao}`, `${n.fonte}: ${n.titulo}`);
        }
      }
    }
    idsConhecidos = idsAtuais;

    const selectFonte = document.getElementById(ids.fonte);
    const fontes = [...new Set(todosItens.map((n) => n.fonte))].sort();
    selectFonte.innerHTML = `<option value="">Todas as fontes</option>` + fontes.map((f) => `<option value="${f}">${f}</option>`).join("");

    aplicarFiltros();
  }

  function aplicarFiltros() {
    const fonte = document.getElementById(ids.fonte).value;
    const titulo = document.getElementById(ids.titulo).value.toLowerCase();
    const assunto = document.getElementById(ids.assunto).value.toLowerCase();
    const campoData = document.getElementById(ids.campoData).value;
    const de = document.getElementById(ids.de).value;
    const ate = document.getElementById(ids.ate).value;

    let filtrados = todosItens;
    if (fonte) filtrados = filtrados.filter((n) => n.fonte === fonte);
    if (titulo) filtrados = filtrados.filter((n) => n.titulo.toLowerCase().includes(titulo));
    if (assunto) filtrados = filtrados.filter((n) => (n.descricao || "").toLowerCase().includes(assunto));

    if (de || ate) {
      filtrados = filtrados.filter((n) => {
        let dataStr = n[campoData];
        if (!dataStr) return false;
        let data;
        if (campoData === "data_publicacao") {
          const partes = dataStr.split("/");
          if (partes.length !== 3) return false;
          data = new Date(`${partes[2]}-${partes[1]}-${partes[0]}`);
        } else {
          data = new Date(dataStr);
        }
        if (de && data < new Date(de)) return false;
        if (ate && data > new Date(ate + "T23:59:59")) return false;
        return true;
      });
    }

    const corpo = document.querySelector(`#${ids.tabela} tbody`);
    corpo.innerHTML = filtrados.map((n) => `
      <tr>
        <td>${n.fonte}</td>
        <td title="${n.titulo}"><a href="${n.url}" target="_blank" rel="noopener" style="color:inherit">${n.titulo}</a></td>
        <td>${n.descricao || "-"}</td>
        <td>${n.data_publicacao || "-"}</td>
        <td>${new Date(n.detectado_em).toLocaleString("pt-BR")}</td>
      </tr>
    `).join("");

    document.getElementById(ids.contagem).textContent = `${filtrados.length} de ${todosItens.length} item(ns)`;
  }

  [ids.fonte, ids.titulo, ids.assunto, ids.campoData, ids.de, ids.ate].forEach((id) => {
    document.getElementById(id).addEventListener("input", aplicarFiltros);
  });

  document.getElementById(ids.btnLimpar).addEventListener("click", () => {
    document.getElementById(ids.fonte).value = "";
    document.getElementById(ids.titulo).value = "";
    document.getElementById(ids.assunto).value = "";
    document.getElementById(ids.campoData).value = "data_publicacao";
    document.getElementById(ids.de).value = "";
    document.getElementById(ids.ate).value = "";
    aplicarFiltros();
  });

  return { carregar };
}

const listaNotas = criarListaFiltravel({
  tabela: "notas_tecnicas",
  filtro: ehNotaTecnicaDeVerdade,
  tituloNotificacao: "nova nota técnica",
  ids: {
    fonte: "filtroFonte", titulo: "filtroTitulo", assunto: "filtroAssunto",
    campoData: "filtroCampoData", de: "filtroDe", ate: "filtroAte",
    btnLimpar: "btnLimparFiltros", contagem: "contagemNotas", tabela: "tabelaNotas",
  },
});

const listaManuais = criarListaFiltravel({
  tabela: "manuais_tecnicos",
  filtro: null,
  tituloNotificacao: "novo manual técnico",
  ids: {
    fonte: "filtroFonteManuais", titulo: "filtroTituloManuais", assunto: "filtroAssuntoManuais",
    campoData: "filtroCampoDataManuais", de: "filtroDeManuais", ate: "filtroAteManuais",
    btnLimpar: "btnLimparFiltrosManuais", contagem: "contagemManuais", tabela: "tabelaManuais",
  },
});

async function carregarNotas() { await listaNotas.carregar(); }
async function carregarManuais() { await listaManuais.carregar(); }

// ---------- intervalo de atualização ----------
//
// Fixo em 2 min — o mesmo ritmo em que o backend verifica todas as fontes,
// então não faz sentido deixar configurável pra mais devagar (só atrasaria a
// exibição) nem mais rápido (não teria dado novo pra mostrar).

const INTERVALO_ATUALIZACAO_MS = 120_000;

function aplicarIntervalo(ms) {
  setInterval(carregarStatus, ms);
  setInterval(carregarNotas, ms);
  setInterval(carregarManuais, ms);
  setInterval(() => {
    if (!modalHistorico.classList.contains("oculta")) carregarHistoricoInstabilidade();
  }, ms);
}

// ---------- forçar atualização (desativado) ----------
//
// Botão "Atualizar agora" comentado: com tudo já rodando automático a cada
// 2 min (mesmo ritmo do Tecnospeed) e "Última verificação" mostrando o
// horário, forçar não trazia dado mais fresco. Descomentar aqui e o bloco
// correspondente em index.html (dentro de .topo-acoes) se precisar de volta.
//
// const botaoAtualizar = document.getElementById("botaoAtualizar");
// const mensagemAtualizar = document.getElementById("mensagemAtualizar");
//
// botaoAtualizar.addEventListener("click", async () => {
//   botaoAtualizar.disabled = true;
//   botaoAtualizar.textContent = "🔄 Verificando...";
//   mensagemAtualizar.textContent = "";
//
//   try {
//     const [resultadoVerificar, resultadoSefaz] = await Promise.all([
//       fetch(`${SUPABASE_URL}/functions/v1/verificar`, { method: "POST" }).then((r) => r.json()).catch(() => null),
//       fetch(`${SUPABASE_URL}/functions/v1/disparar-verificacao-sefaz`, { method: "POST" }).then((r) => r.json()).catch(() => null),
//     ]);
//
//     await Promise.all([carregarStatus(), carregarNotas()]);
//
//     const partes = [];
//     if (resultadoVerificar) partes.push(`MDFe/NFSe/SPED verificados agora (${resultadoVerificar.notas} notas conferidas)`);
//     if (resultadoSefaz?.disparado) partes.push("NFe/NFCe/CTe: verificação disparada, deve refletir em ~1 min");
//     else if (resultadoSefaz?.motivo) partes.push(`NFe/NFCe/CTe: ${resultadoSefaz.motivo}`);
//     mensagemAtualizar.textContent = partes.join(" · ");
//
//     if (resultadoSefaz?.disparado) {
//       setTimeout(() => { carregarStatus(); carregarNotas(); }, 45_000);
//     }
//   } finally {
//     botaoAtualizar.disabled = false;
//     botaoAtualizar.textContent = "🔄 Atualizar agora";
//   }
// });

// ---------- inicialização ----------

carregarStatus();
carregarNotas();
carregarManuais();
aplicarIntervalo(INTERVALO_ATUALIZACAO_MS);
