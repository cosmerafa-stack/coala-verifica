// Configuração pública do Supabase (chave anon — segura para uso no navegador,
// o acesso de escrita é bloqueado por RLS; só leitura é permitida).
const SUPABASE_URL = "https://zzbhqsbfxbuvgjidpuss.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp6Ymhxc2JmeGJ1dmdqaWRwdXNzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMzNTIwOTksImV4cCI6MjA5ODkyODA5OX0.tz-kh1GGO75pumU-FBsoDOXuN1L1cdcpMZqwODrWweI";

// Chave PÚBLICA VAPID dos alertas push (a privada fica só nos segredos do
// Supabase). Pública por definição — o navegador precisa dela pra se inscrever.
const VAPID_PUBLIC_KEY = "BFJxKeO1jgP76rcHXaCQVQeAkGcqLSGHmBncPppqi6tVvbEkH4nSV3dnF9jjbLAcUkKzZfCnehaga2qicKTy5WM";
