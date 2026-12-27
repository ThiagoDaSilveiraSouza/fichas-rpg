// Fichas RPG — SaaS na conta do usuário. Escopos mínimos: drive.file + spreadsheets
// (o site só enxerga arquivos que ele mesmo criou na conta da pessoa).
const DEMO = new URLSearchParams(location.search).has("demo");
const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets";
let token = null, tokenClient = null;
const $ = id => document.getElementById(id);
const status = m => $("status").textContent = m;

// ---------- armazenamento: demo local OU Google do usuário ----------
const demoStore = {
  get: k => JSON.parse(localStorage.getItem("fichas-demo-" + k) || "[]"),
  set: (k, v) => localStorage.setItem("fichas-demo-" + k, JSON.stringify(v)),
};
async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(url.split("?")[0] + " → " + r.status);
  return r.json();
}
async function listar(tipo) { // tipo: ficha | jogo
  if (DEMO) return demoStore.get(tipo + "s");
  const q = encodeURIComponent(`appProperties has { key='tipo' and value='${tipo}' } and trashed=false`);
  const d = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)`);
  return d.files.map(f => ({ id: f.id, nome: f.name.replace(/^(Ficha|Jogo) RPG — /, "") }));
}
async function criarPlanilha(tipo, nome, linhas) {
  if (DEMO) { const a = demoStore.get(tipo + "s"); const item = { id: "demo-" + Date.now(), nome, linhas };
    a.push(item); demoStore.set(tipo + "s", a); return item; }
  const sheet = await api("https://sheets.googleapis.com/v4/spreadsheets", { method: "POST",
    body: JSON.stringify({ properties: { title: `${tipo === "ficha" ? "Ficha" : "Jogo"} RPG — ${nome}` } }) });
  await api(`https://www.googleapis.com/drive/v3/files/${sheet.spreadsheetId}`, { method: "PATCH",
    body: JSON.stringify({ appProperties: { tipo } }) });
  await api(`https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/A1:append?valueInputOption=RAW`,
    { method: "POST", body: JSON.stringify({ values: linhas }) });
  return { id: sheet.spreadsheetId, nome };
}
// Compartilhar automaticamente (convite do mestre / ficha p/ mestre) — bloco 4 usa isto.
async function compartilhar(fileId, email, papel) { // papel: writer|reader
  if (DEMO) return { demo: true };
  return api(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?sendNotificationEmail=true`,
    { method: "POST", body: JSON.stringify({ type: "user", role: papel, emailAddress: email }) });
}

// ---------- tela ----------
async function render() {
  const [fichas, jogos] = await Promise.all([listar("ficha"), listar("jogo")]);
  $("fichas").innerHTML = fichas.map(f => `<li>📜 ${f.nome}</li>`).join("") || "<li class=muted>Nenhuma ainda.</li>";
  $("jogos").innerHTML = jogos.map(j => `<li>🎲 ${j.nome}</li>`).join("") || "<li class=muted>Nenhum ainda.</li>";
}
function mostrarApp() { $("gate").classList.add("hidden"); $("app").classList.remove("hidden"); render().catch(e => status(e.message)); }

$("criar").onclick = async () => { const nome = $("nome").value.trim(); if (!nome) return status("Dê um nome ao personagem.");
  await criarPlanilha("ficha", nome, [["campo","valor"],["nome_personagem",nome],["classe",$("classe").value.trim()],
    ["nivel",1],["criada_em",new Date().toISOString()]]); status("Ficha criada na sua conta."); render(); };
$("criar-jogo").onclick = async () => { const nome = $("jogo-nome").value.trim(); if (!nome) return status("Dê um nome ao jogo.");
  await criarPlanilha("jogo", nome, [["campo","valor"],["nome",nome],["sistema","dnd55"],["criado_em",new Date().toISOString()]]);
  status("Jogo criado; você é o mestre."); render(); };
$("sair").onclick = () => { if (token) google.accounts.oauth2.revoke(token); token = null; location.href = location.pathname; };

// ---------- login (padrão CRM da Loja: gate antes da interface, token só em memória) ----------
if (DEMO) { mostrarApp(); status("Modo demo: nada sai deste navegador."); }
else if (!window.FICHAS_CONFIG.GOOGLE_CLIENT_ID) {
  $("gate-msg").textContent = "Login Google ainda não configurado (falta o Client ID próprio). Use o modo demo para testar.";
  $("entrar").disabled = true;
} else {
  window.onload = () => { tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: window.FICHAS_CONFIG.GOOGLE_CLIENT_ID, scope: SCOPES,
    callback: r => { if (r.access_token) { token = r.access_token; mostrarApp(); } } }); };
  $("entrar").onclick = () => tokenClient.requestAccessToken();
}
