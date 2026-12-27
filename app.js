// Fichas RPG — SaaS na conta do usuário. Escopos mínimos: drive.file + spreadsheets
// (o site só enxerga arquivos que ele mesmo criou na conta da pessoa).
const DEMO = new URLSearchParams(location.search).has("demo");
const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets";
const SISTEMA = "dnd55";
// Fallback local; a fonte editável/escalável é a aba catalogo_classes da planilha da ficha.
const CLASSES_FALLBACK = ["Bárbaro","Bardo","Bruxo","Clérigo","Druida","Feiticeiro","Guerreiro","Ladino","Mago","Monge","Paladino","Patrulheiro"];
let token = null, tokenClient = null, criando = false, renovacaoTimer = null, fichaAberta = null, fichasAtuais = [];
const $ = id => document.getElementById(id);
const status = m => $("status").textContent = m;
function loading(texto) { if (texto) $("loading-texto").textContent = texto; $("loading").classList.remove("hidden"); }
function pararLoading() { $("loading").classList.add("hidden"); }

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
async function listar(tipo) {
  if (DEMO) {
    const itens = demoStore.get(tipo + "s");
    let mudou = false;
    itens.forEach((item, i) => { // fichas demo antigas podem não ter id/nome
      if (!item.id) { item.id = "demo-antiga-" + i + "-" + Date.now(); mudou = true; }
      if (!item.nome) { item.nome = "Sem nome"; mudou = true; }
    });
    if (mudou) demoStore.set(tipo + "s", itens);
    return itens;
  }
  const q = encodeURIComponent(`appProperties has { key='tipo' and value='${tipo}' } and trashed=false`);
  const d = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`);
  return d.files.map(f => ({ id: f.id, nome: f.name.replace(/^(Ficha|Jogo) RPG — /, "") }));
}
function linhasCatalogo() {
  return [["sistema","classe"], ...CLASSES_FALLBACK.map(c => [SISTEMA, c])];
}
async function criarPlanilha(tipo, nome, linhas) {
  if (DEMO) { const a = demoStore.get(tipo + "s"); const item = { id: "demo-" + Date.now(), nome, linhas, catalogo_classes: linhasCatalogo() };
    a.push(item); demoStore.set(tipo + "s", a); return item; }
  const abas = tipo === "ficha" ? [{properties:{title:"ficha"}},{properties:{title:"catalogo_classes"}}] : [{properties:{title:"jogo"}}];
  const sheet = await api("https://sheets.googleapis.com/v4/spreadsheets", { method: "POST",
    body: JSON.stringify({ properties: { title: `${tipo === "ficha" ? "Ficha" : "Jogo"} RPG — ${nome}` }, sheets: abas }) });
  await api(`https://www.googleapis.com/drive/v3/files/${sheet.spreadsheetId}`, { method: "PATCH",
    body: JSON.stringify({ appProperties: { tipo, sistema: SISTEMA } }) });
  const aba = tipo === "ficha" ? "ficha" : "jogo";
  await api(`https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/${aba}!A1:append?valueInputOption=RAW`,
    { method: "POST", body: JSON.stringify({ values: linhas }) });
  if (tipo === "ficha") {
    await api(`https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/catalogo_classes!A1:append?valueInputOption=RAW`,
      { method: "POST", body: JSON.stringify({ values: linhasCatalogo() }) });
  }
  return { id: sheet.spreadsheetId, nome };
}
async function compartilhar(fileId, email, papel) {
  if (DEMO) return { demo: true };
  return api(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?sendNotificationEmail=true`,
    { method: "POST", body: JSON.stringify({ type: "user", role: papel, emailAddress: email }) });
}

// ---------- catálogo de classes (planilha manda, fallback local) ----------
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function preencherClasses(classes) {
  const lista = [...new Set(classes.filter(Boolean))];
  for (const id of ["classe", "detalhe-classe"]) {
    const el = $(id); if (!el) continue;
    const atual = el.value;
    el.innerHTML = lista.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    if (lista.includes(atual)) el.value = atual;
  }
}
async function carregarCatalogo(fichas) {
  preencherClasses(CLASSES_FALLBACK);
  if (DEMO || !fichas.length) return;
  for (const ficha of fichas) {
    try {
      const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${ficha.id}/values/catalogo_classes!A2:B200`);
      const classes = (d.values || []).filter(l => !l[0] || l[0] === SISTEMA).map(l => (l[1] || "").trim()).filter(Boolean);
      if (classes.length) { preencherClasses(classes); return; }
    } catch (e) { /* ficha antiga sem catálogo: tenta a próxima, senão fallback */ }
  }
}

// ---------- tela ----------
async function render() {
  const [fichas, jogos] = await Promise.all([listar("ficha"), listar("jogo")]);
  fichasAtuais = fichas;
  $("fichas").innerHTML = fichas.map(f => `<li class="ficha-item"><button type="button" data-ficha="${esc(f.id)}" title="Abrir ficha">📜 ${esc(f.nome)} <span class="abrir">abrir ›</span></button><button type="button" data-excluir-ficha="${esc(f.id)}" title="Excluir ficha" aria-label="Excluir ficha de ${esc(f.nome)}">🗑</button></li>`).join("") || "<li class=muted>Nenhuma ainda.</li>";
  $("jogos").innerHTML = jogos.map(j => `<li>🎲 ${esc(j.nome)}</li>`).join("") || "<li class=muted>Nenhum ainda.</li>";
  await carregarCatalogo(fichas);
}
// Delegação: o card inteiro da ficha abre o detalhe (demo e real), mesmo após re-render.
$("fichas").addEventListener("click", e => {
  const excluir = e.target.closest("[data-excluir-ficha]");
  if (excluir) { excluirFicha(excluir.dataset.excluirFicha); return; }
  const abrir = e.target.closest("[data-ficha]");
  if (abrir) abrirFicha(abrir.dataset.ficha, fichasAtuais);
});
async function mostrarApp() {
  $("modal-login").classList.add("hidden");
  $("gate").classList.add("hidden");
  $("nav-landing").classList.add("hidden");
  const video = document.querySelector(".hero-video"); if (video) video.pause();
  $("app").classList.remove("hidden");
  window.scrollTo({ top: 0 });
  loading("Rolando os dados…");
  try { await render(); } catch (e) { status(e.message); } finally { pararLoading(); }
}

// ---------- detalhe / edição / exclusão da ficha ----------
async function lerFicha(id) {
  if (DEMO) {
    const f = demoStore.get("fichas").find(x => x.id === id);
    if (!f) throw new Error("Ficha não encontrada.");
    return { linhas: f.linhas || [], aba: "demo" };
  }
  for (const aba of ["ficha", ""]) {
    try {
      const faixa = aba ? `${aba}!A:B` : "A:B";
      const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(faixa)}`);
      if (d.values && d.values.length) return { linhas: d.values, aba };
    } catch (e) { /* ficha antiga pode não ter aba ficha */ }
  }
  return { linhas: [["campo","valor"]], aba: "" };
}
function campo(linhas, nome) { const l = (Array.isArray(linhas) ? linhas : []).find(x => Array.isArray(x) && x[0] === nome); return l ? l[1] : ""; }
async function abrirFicha(id, fichas = fichasAtuais) {
  if (criando) return;
  criando = true; loading("Abrindo a ficha…");
  try {
    const { linhas, aba } = await lerFicha(id);
    const nomeLista = (fichas.find(f => f.id === id) || {}).nome || "";
    fichaAberta = { id, linhas, aba };
    $("detalhe-nome").value = campo(linhas, "nome_personagem") || nomeLista;
    const classe = campo(linhas, "classe");
    if (classe && ![...$("detalhe-classe").options].some(o => o.value === classe)) {
      $("detalhe-classe").insertAdjacentHTML("beforeend", `<option value="${esc(classe)}">${esc(classe)}</option>`);
    }
    if (classe) $("detalhe-classe").value = classe;
    $("detalhe-nivel").value = campo(linhas, "nivel") || 1;
    $("detalhe").classList.remove("hidden");
    $("detalhe").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) { status("Não consegui abrir a ficha: " + e.message); }
  finally { criando = false; pararLoading(); }
}
function fecharFicha() { fichaAberta = null; $("detalhe").classList.add("hidden"); }
async function salvarFicha() {
  if (!fichaAberta || criando) return;
  const nome = $("detalhe-nome").value.trim();
  if (!nome) return status("Dê um nome ao personagem.");
  criando = true; loading("Salvando a ficha…");
  const botoes = [$("salvar-ficha"), $("excluir-ficha")]; botoes.forEach(b => b.disabled = true);
  try {
    const valores = { nome_personagem: nome, sistema: SISTEMA, classe: $("detalhe-classe").value,
      nivel: Math.min(20, Math.max(1, parseInt($("detalhe-nivel").value) || 1)) };
    const linhas = fichaAberta.linhas.length ? fichaAberta.linhas.map(l => [...l]) : [["campo","valor"]];
    for (const [k, v] of Object.entries(valores)) {
      const l = linhas.find(x => x[0] === k);
      if (l) l[1] = v; else linhas.push([k, v]);
    }
    if (DEMO) {
      const a = demoStore.get("fichas"); const f = a.find(x => x.id === fichaAberta.id);
      if (f) { f.nome = nome; f.linhas = linhas; demoStore.set("fichas", a); }
    } else {
      const faixa = fichaAberta.aba ? `${fichaAberta.aba}!A1:B${linhas.length}` : `A1:B${linhas.length}`;
      await api(`https://sheets.googleapis.com/v4/spreadsheets/${fichaAberta.id}/values/${encodeURIComponent(faixa)}?valueInputOption=RAW`,
        { method: "PUT", body: JSON.stringify({ values: linhas }) });
      await api(`https://www.googleapis.com/drive/v3/files/${fichaAberta.id}`,
        { method: "PATCH", body: JSON.stringify({ name: `Ficha RPG — ${nome}` }) });
    }
    fichaAberta.linhas = linhas;
    status("Ficha salva."); await render();
  } catch (e) { status("Não consegui salvar: " + e.message); }
  finally { criando = false; botoes.forEach(b => b.disabled = false); pararLoading(); }
}
async function excluirFicha(idAlvo) {
  const id = idAlvo || (fichaAberta && fichaAberta.id);
  if (!id || criando) return;
  const nome = (fichasAtuais.find(f => f.id === id) || {}).nome || $("detalhe-nome").value.trim() || "esta ficha";
  if (!confirm(DEMO ? `Excluir a ficha de ${nome}?` : `Excluir a ficha de ${nome}? Ela vai para a lixeira da sua conta Google.`)) return;
  criando = true; loading("Excluindo a ficha…");
  const botoes = [$("salvar-ficha"), $("excluir-ficha")]; botoes.forEach(b => b.disabled = true);
  try {
    if (DEMO) demoStore.set("fichas", demoStore.get("fichas").filter(x => x.id !== id));
    else await api(`https://www.googleapis.com/drive/v3/files/${id}`,
      { method: "PATCH", body: JSON.stringify({ trashed: true }) });
    if (fichaAberta && fichaAberta.id === id) fecharFicha();
    status("Ficha excluída."); await render();
  } catch (e) { status("Não consegui excluir: " + e.message); }
  finally { criando = false; botoes.forEach(b => b.disabled = false); pararLoading(); }
}
$("salvar-ficha").onclick = salvarFicha;
$("excluir-ficha").onclick = () => excluirFicha();
$("fechar-ficha").onclick = fecharFicha;
async function criar(tipo) {
  if (criando) return;
  const nome = $(tipo === "ficha" ? "nome" : "jogo-nome").value.trim();
  if (!nome) return status(tipo === "ficha" ? "Dê um nome ao personagem." : "Dê um nome ao jogo.");
  criando = true;
  const botoes = [$("criar"), $("criar-jogo")];
  botoes.forEach(b => b.disabled = true);
  loading(tipo === "ficha" ? "Criando sua ficha…" : "Criando seu jogo…");
  try {
    if (tipo === "ficha") {
      await criarPlanilha("ficha", nome, [["campo","valor"],["nome_personagem",nome],["sistema",SISTEMA],["classe",$("classe").value],
        ["nivel",1],["criada_em",new Date().toISOString()]]);
      status("Ficha criada na sua conta."); $("nome").value = "";
    } else {
      await criarPlanilha("jogo", nome, [["campo","valor"],["nome",nome],["sistema",SISTEMA],["criado_em",new Date().toISOString()]]);
      status("Jogo criado; você é o mestre."); $("jogo-nome").value = "";
    }
    await render();
  } catch (e) { status("Não consegui criar: " + e.message); }
  finally { criando = false; botoes.forEach(b => b.disabled = false); pararLoading(); }
}
$("criar").onclick = () => criar("ficha");
$("criar-jogo").onclick = () => criar("jogo");
$("sair").onclick = () => {
  localStorage.removeItem("fichas_google_autorizado");
  if (renovacaoTimer) clearTimeout(renovacaoTimer);
  if (token) google.accounts.oauth2.revoke(token);
  token = null; location.href = location.pathname;
};

// ---------- login: padrão CRM da Loja (flag local, token em memória, renovação silenciosa) ----------
function agendarRenovacao() {
  if (renovacaoTimer) clearTimeout(renovacaoTimer);
  renovacaoTimer = setTimeout(() => { if (tokenClient) tokenClient.requestAccessToken({ prompt: "" }); }, 50 * 60 * 1000);
}
if (DEMO) { mostrarApp().then(() => status("Modo demo: nada sai deste navegador.")); }
else if (!window.FICHAS_CONFIG.GOOGLE_CLIENT_ID) {
  $("gate-msg").textContent = "Login Google ainda não configurado (falta o Client ID próprio). Use o modo demo para testar.";
  $("entrar").disabled = true;
} else {
  window.addEventListener("load", () => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: window.FICHAS_CONFIG.GOOGLE_CLIENT_ID, scope: SCOPES,
      callback: r => {
        pararLoading(); $("entrar").disabled = false;
        if (r.access_token) {
          token = r.access_token;
          localStorage.setItem("fichas_google_autorizado", "1");
          agendarRenovacao();
          if ($("app").classList.contains("hidden")) mostrarApp();
        } else if (!token) {
          $("gate-msg").textContent = "Não consegui reconectar automaticamente. Toque em Entrar com Google.";
        }
      },
      error_callback: () => { pararLoading(); $("entrar").disabled = false;
        if (!token) $("gate-msg").textContent = "Login não concluído. Tente de novo."; },
    });
    if (localStorage.getItem("fichas_google_autorizado") === "1") {
      loading("Reconectando sua conta…");
      tokenClient.requestAccessToken({ prompt: "" });
    }
  });
  $("entrar").onclick = () => { $("entrar").disabled = true; loading("Abrindo o login do Google…"); tokenClient.requestAccessToken(); };
}
preencherClasses(CLASSES_FALLBACK);
