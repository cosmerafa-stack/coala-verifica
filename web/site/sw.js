// Service worker do Verificador Coala — só para os alertas push.
// Fica registrado no navegador e mostra a notificação enviada pelo servidor
// (Edge Function "verificar") mesmo com o site fechado. Não faz cache de nada.

self.addEventListener("push", (evento) => {
  let dados = {};
  try {
    dados = evento.data ? evento.data.json() : {};
  } catch {
    dados = { corpo: evento.data ? evento.data.text() : "" };
  }

  const titulo = dados.titulo || "Verificador Coala";
  evento.waitUntil(
    self.registration.showNotification(titulo, {
      body: dados.corpo || "",
      icon: "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f428.png",
      tag: dados.tag || "verificador-coala",
      renotify: true,
      data: { url: dados.url || "/" },
    })
  );
});

// Clicar na notificação abre (ou foca) o site.
self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const url = new URL(evento.notification.data?.url || "/", self.location.origin).href;
  evento.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((janelas) => {
      for (const janela of janelas) {
        if (janela.url.startsWith(self.location.origin) && "focus" in janela) return janela.focus();
      }
      return clients.openWindow(url);
    })
  );
});
