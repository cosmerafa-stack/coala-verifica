// Verificador Coala — inscreve/desinscreve um navegador nos alertas push.
// O site chama com a inscrição gerada pelo navegador (PushManager.subscribe);
// a Edge Function "verificar" depois envia os alertas pra todas as inscrições.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Só os dois endereços reais do site podem chamar a partir do navegador.
const ORIGENS_PERMITIDAS = ["https://verificadorcoala.pages.dev", "https://verificador.rafaelcosme.com"];

// A "verificar" vai fazer POST em cada endpoint inscrito — aceitar qualquer
// URL deixaria alguém usar nosso servidor pra disparar requisições contra
// endereços arbitrários. Só serviços de push dos navegadores.
const HOSTS_PUSH = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

function cabecalhosCors(origem: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origem && ORIGENS_PERMITIDAS.includes(origem) ? origem : ORIGENS_PERMITIDAS[0],
    "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    Vary: "Origin",
  };
}

function endpointValido(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && HOSTS_PUSH.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

function chaveValida(valor: unknown): valor is string {
  return typeof valor === "string" && valor.length > 0 && valor.length <= 200 && /^[A-Za-z0-9_\-=]+$/.test(valor);
}

Deno.serve(async (req) => {
  const cors = cabecalhosCors(req.headers.get("origin"));
  const responder = (status: number, corpo: unknown) =>
    new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json", ...cors } });

  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  let corpo: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  try {
    corpo = await req.json();
  } catch {
    return responder(400, { erro: "JSON inválido" });
  }

  if (!endpointValido(corpo.endpoint)) return responder(400, { erro: "Endpoint de push inválido" });

  if (req.method === "DELETE") {
    const { error } = await supabase.from("push_inscricoes").delete().eq("endpoint", corpo.endpoint);
    return error ? responder(500, { erro: error.message }) : responder(200, { inscrito: false });
  }

  if (req.method !== "POST") return responder(405, { erro: "Método não permitido" });

  const p256dh = corpo.keys?.p256dh;
  const auth = corpo.keys?.auth;
  if (!chaveValida(p256dh) || !chaveValida(auth)) return responder(400, { erro: "Chaves da inscrição inválidas" });

  const { error } = await supabase
    .from("push_inscricoes")
    .upsert({ endpoint: corpo.endpoint, p256dh, auth }, { onConflict: "endpoint" });
  if (error) return responder(500, { erro: error.message });

  // Notificação de boas-vindas: confirma na hora, pro usuário, que o caminho
  // inteiro (chaves, serviço de push do navegador, service worker) funciona.
  let confirmacaoEnviada = false;
  try {
    const { default: webpush } = await import("npm:web-push@3.6.7");
    webpush.setVapidDetails(
      Deno.env.get("VAPID_SUBJECT") ?? "https://verificador.rafaelcosme.com",
      Deno.env.get("VAPID_PUBLIC_KEY")!,
      Deno.env.get("VAPID_PRIVATE_KEY")!,
    );
    await webpush.sendNotification(
      { endpoint: corpo.endpoint, keys: { p256dh, auth } },
      JSON.stringify({
        titulo: "✅ Alertas do Verificador Coala ativados",
        corpo: "Você será avisado aqui quando a NF-e ou a NFC-e da Bahia cair e quando voltar, mesmo com o site fechado.",
        tag: "boas-vindas",
        url: "/",
      }),
      { TTL: 600 },
    );
    confirmacaoEnviada = true;
  } catch (ex) {
    console.error("falha ao enviar boas-vindas:", (ex as Error).message);
  }
  return responder(200, { inscrito: true, confirmacaoEnviada });
});
