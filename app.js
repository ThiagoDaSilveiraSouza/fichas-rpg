// RPG HUB — jogos como diretórios; toda ficha pertence a um jogo.
// Dados: demo em localStorage; logado, jogos/fichas são planilhas na conta
// Google do usuário (drive.file + spreadsheets). Metadados do hub (vínculo
// ficha→jogo, arquivado, participantes, convites) ficam em overlay local
// e, quando possível, também nas linhas campo/valor da planilha.
const DEMO = new URLSearchParams(location.search).has("demo");
const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets";
const SISTEMA = "dnd55";
const SISTEMAS = ["D&D 5.5", "D&D 5e", "Pathfinder 2e", "Tormenta20", "Call of Cthulhu", "Outro"];
const CLASSES_FALLBACK = ["Bárbaro","Bardo","Bruxo","Clérigo","Druida","Feiticeiro","Guerreiro","Ladino","Mago","Monge","Paladino","Patrulheiro"];
const ATRIBUTOS = [["forca","Força"],["destreza","Destreza"],["constituicao","Constituição"],["inteligencia","Inteligência"],["sabedoria","Sabedoria"],["carisma","Carisma"]];
const PERICIAS = ["Acrobacia","Adestrar Animais","Arcanismo","Atletismo","Atuação","Enganação","Furtividade","História","Intimidação","Intuição","Investigação","Medicina","Natureza","Percepção","Persuasão","Prestidigitação","Religião","Sobrevivência"];
let token = null, tokenClient = null, criando = false, renovacaoTimer = null;
let estado = { jogos: [], fichas: [], convites: [], compartilhados: [] };
let vista = "geral", jogoAberto = null, fichaAberta = null, abaFicha = "ficha", modoLista = false;
const filtros = { busca: "", sistema: "", ordem: "atividade", jogo: "" };
const fichasSelecionadas = new Set();
let rolagemQtd = 1, rolagemMod = 0;
const PASTAS_JOURNAL = ["NPCs", "Locais", "Itens", "Anotações"];
const PERICIA_ATRIBUTO = { "Acrobacia":"destreza","Adestrar Animais":"sabedoria","Arcanismo":"inteligencia","Atletismo":"forca",
  "Atuação":"carisma","Enganação":"carisma","Furtividade":"destreza","História":"inteligencia","Intimidação":"carisma",
  "Intuição":"sabedoria","Investigação":"inteligencia","Medicina":"sabedoria","Natureza":"inteligencia","Percepção":"sabedoria",
  "Persuasão":"carisma","Prestidigitação":"destreza","Religião":"inteligencia","Sobrevivência":"sabedoria" };
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid = p => p + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function status(m) { const el = $("status"); if (el) el.textContent = m; toast(m); }
function toast(m) { const t = $("toast"); if (!t || !m) return; t.textContent = m; t.classList.add("mostrar"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("mostrar"), 3400); }
function loading(texto) { if (texto) $("loading-texto").textContent = texto; $("loading").classList.remove("hidden"); }
function pararLoading() { $("loading").classList.add("hidden"); }
const fmtData = iso => iso ? new Date(iso).toLocaleDateString("pt-BR") : "—";

// ---------- armazenamento base (demo local OU Google do usuário) ----------
const demoStore = {
  get: k => JSON.parse(localStorage.getItem("fichas-demo-" + k) || "[]"),
  set: (k, v) => localStorage.setItem("fichas-demo-" + k, JSON.stringify(v)),
};
const metaStore = {
  get: () => JSON.parse(localStorage.getItem("rpg-hub-meta") || "{}"),
  set: v => localStorage.setItem("rpg-hub-meta", JSON.stringify(v)),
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
    itens.forEach((item, i) => {
      if (!item.id) { item.id = "demo-antiga-" + i + "-" + Date.now(); mudou = true; }
      if (!item.nome) { item.nome = "Sem nome"; mudou = true; }
    });
    if (mudou) demoStore.set(tipo + "s", itens);
    return itens;
  }
  const q = encodeURIComponent(`appProperties has { key='tipo' and value='${tipo}' } and trashed=false`);
  const d = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`);
  return d.files.map(f => ({ id: f.id, nome: f.name.replace(/^(Ficha|Jogo) RPG — /, ""), modificadoEm: f.modifiedTime }));
}
function linhasCatalogo() { return [["sistema","classe"], ...CLASSES_FALLBACK.map(c => [SISTEMA, c])]; }
async function criarPlanilha(tipo, nome, linhas) {
  if (DEMO) { const a = demoStore.get(tipo + "s"); const item = { id: uid("demo"), nome, linhas, catalogo_classes: linhasCatalogo() };
    a.push(item); demoStore.set(tipo + "s", a); return item; }
  const abas = tipo === "ficha" ? [{properties:{title:"ficha"}},{properties:{title:"catalogo_classes"}}] : [{properties:{title:"jogo"}}];
  const sheet = await api("https://sheets.googleapis.com/v4/spreadsheets", { method: "POST",
    body: JSON.stringify({ properties: { title: `${tipo === "ficha" ? "Ficha" : "Jogo"} RPG — ${nome}` }, sheets: abas }) });
  await api(`https://www.googleapis.com/drive/v3/files/${sheet.spreadsheetId}`, { method: "PATCH",
    body: JSON.stringify({ appProperties: { tipo, sistema: SISTEMA } }) });
  const aba = tipo === "ficha" ? "ficha" : "jogo";
  await api(`https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/${aba}!A1:append?valueInputOption=RAW`,
    { method: "POST", body: JSON.stringify({ values: linhas }) });
  if (tipo === "ficha") await api(`https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/catalogo_classes!A1:append?valueInputOption=RAW`,
    { method: "POST", body: JSON.stringify({ values: linhasCatalogo() }) });
  return { id: sheet.spreadsheetId, nome };
}
async function compartilhar(fileId, email, papel) {
  if (DEMO) return { demo: true };
  return api(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?sendNotificationEmail=true`,
    { method: "POST", body: JSON.stringify({ type: "user", role: papel, emailAddress: email }) });
}
async function lerLinhas(id, tipo) {
  if (DEMO) { const f = demoStore.get(tipo + "s").find(x => x.id === id); return { linhas: (f && f.linhas) || [], aba: "demo" }; }
  for (const aba of [tipo, ""]) {
    try {
      const faixa = aba ? `${aba}!A:B` : "A:B";
      const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(faixa)}`);
      if (d.values && d.values.length) return { linhas: d.values, aba };
    } catch (e) { /* planilha antiga pode não ter a aba */ }
  }
  return { linhas: [["campo","valor"]], aba: "" };
}
async function gravarLinhas(id, tipo, linhas, aba) {
  if (DEMO) { const a = demoStore.get(tipo + "s"); const f = a.find(x => x.id === id);
    if (f) { f.linhas = linhas; demoStore.set(tipo + "s", a); } return; }
  const faixa = aba ? `${aba}!A1:B${linhas.length}` : `A1:B${linhas.length}`;
  await api(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent(faixa)}?valueInputOption=RAW`,
    { method: "PUT", body: JSON.stringify({ values: linhas }) });
}
const campo = (linhas, nome) => { const l = (linhas || []).find(x => Array.isArray(x) && x[0] === nome); return l ? l[1] : ""; };
function mesclarLinhas(linhas, valores) {
  const out = linhas && linhas.length ? linhas.map(l => [...l]) : [["campo","valor"]];
  for (const [k, v] of Object.entries(valores)) { const l = out.find(x => x[0] === k); if (l) l[1] = v; else out.push([k, v]); }
  return out;
}

// ---------- estado do hub ----------
function salvarMeta() {
  const meta = { jogos: {}, fichas: {}, convites: estado.convites, compartilhados: estado.compartilhados };
  estado.jogos.forEach(j => meta.jogos[j.id] = { sistema: j.sistema, edicao: j.edicao, descricao: j.descricao, capa: j.capa,
    visibilidade: j.visibilidade, arquivado: !!j.arquivado, participantes: j.participantes || [], atividadeEm: j.atividadeEm,
    journal: j.journal || [], pastasJournal: j.pastasJournal || [] });
  estado.fichas.forEach(f => meta.fichas[f.id] = { jogoId: f.jogoId, raca: f.raca, classe: f.classe, nivel: f.nivel,
    retrato: f.retrato, arquivada: !!f.arquivada, origemId: f.origemId || "", atividadeEm: f.atividadeEm });
  metaStore.set(meta);
}
async function carregarEstado() {
  const [fichasBrutas, jogosBrutos] = await Promise.all([listar("ficha"), listar("jogo")]);
  const meta = metaStore.get();
  estado.jogos = jogosBrutos.map(j => ({ id: j.id, nome: j.nome, sistema: "D&D 5.5", edicao: "", descricao: "", capa: "",
    visibilidade: "privado", arquivado: false, participantes: [], atividadeEm: j.modificadoEm || "", journal: [], pastasJournal: [], ...(meta.jogos || {})[j.id] }));
  estado.fichas = fichasBrutas.map(f => {
    const dados = {};
    (f.linhas || []).forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") dados[l[0]] = l[1]; });
    return { id: f.id, nome: dados.nome_personagem || f.nome, jogoId: dados.jogo_id || "", raca: dados.raca || "",
      classe: dados.classe || "", nivel: parseInt(dados.nivel) || 1, retrato: dados.retrato || "", arquivada: false,
      origemId: dados.origem_id || "", atividadeEm: f.modificadoEm || "", dados, ...(meta.fichas || {})[f.id] };
  });
  estado.convites = meta.convites || [];
  estado.compartilhados = meta.compartilhados || [];
  if (DEMO && !estado.jogos.length && !localStorage.getItem("rpg-hub-semeado")) semearDemo();
  // Regra central: nenhuma ficha sem jogo. Migra órfãs para um jogo próprio.
  const orfas = estado.fichas.filter(f => !estado.jogos.some(j => j.id === f.jogoId));
  if (orfas.length) {
    let destino = estado.jogos.find(j => !j.arquivado);
    if (!destino) destino = await criarJogoRegistro({ nome: "Meus personagens", sistema: "D&D 5.5", descricao: "Jogo criado para reunir fichas antigas." }, true);
    orfas.forEach(f => f.jogoId = destino.id);
    salvarMeta();
  }
  await carregarCatalogo(estado.fichas);
}
function semearDemo() {
  localStorage.setItem("rpg-hub-semeado", "1");
  const jogo = { id: uid("demo-jogo"), nome: "A Maldição de Strahd", sistema: "D&D 5.5", edicao: "2024",
    descricao: "Campanha de terror gótico em Baróvia.", capa: "", visibilidade: "privado", arquivado: false,
    participantes: [{ nome: "Você", email: "", papel: "Proprietário" }], atividadeEm: new Date().toISOString(),
    pastasJournal: [], journal: [
      { id: uid("nota"), pasta: "NPCs", titulo: "Strahd von Zarovich", conteudo: "O senhor de Baróvia. Nunca aparece sem um convite… ou sem um motivo.", em: new Date().toISOString() },
      { id: uid("nota"), pasta: "Locais", titulo: "Vila de Baróvia", conteudo: "Casas vazias, névoa constante e a mansão do burgomestre.", em: new Date().toISOString() } ] };
  const ficha = { id: uid("demo-ficha"), nome: "Endrik", jogoId: jogo.id, raca: "Humano", classe: "Bardo", nivel: 5,
    retrato: "", arquivada: false, origemId: "", atividadeEm: new Date().toISOString(),
    dados: { nome_personagem: "Endrik", classe: "Bardo", raca: "Humano", nivel: 5, jogo_id: jogo.id,
      pv_atual: 32, pv_maximo: 38, classe_armadura: 14, iniciativa: 3, bonus_proficiencia: 3,
      atributo_forca: 10, atributo_destreza: 14, atributo_constituicao: 12, atributo_inteligencia: 13,
      atributo_sabedoria: 11, atributo_carisma: 16, "pericia_Atuação": "sim", "pericia_Persuasão": "sim",
      ataques: "Rapieira +6, dano 1d8+3 perfurante", subclasse: "Colégio do Conhecimento", antecedente: "Artista",
      deslocamento: "9 m", dado_vida: "5d8", pv_temporario: 0, inspiracao: "sim",
      "salvaguarda_destreza": "sim", "salvaguarda_carisma": "sim",
      ataques_json: JSON.stringify([{ nome: "Rapieira", bonus: 6, dano: "1d8+3", tipo: "perfurante" }]),
      itens_json: JSON.stringify([{ nome: "Alaúde", qtd: 1, peso: 1 }, { nome: "Poção de cura", qtd: 2, peso: 0.5 }]),
      espacos_json: JSON.stringify([{ total: 4, usados: 1 }, { total: 3, usados: 0 }, { total: 2, usados: 0 }]),
      atributo_conjuracao: "carisma", cd_magia: 14, bonus_ataque_magia: 6,
      truques: "Zombaria Viciosa\nPrestidigitação", magias_preparadas: "Palavra Curativa\nSugestão",
      moeda_po: 85, talentos: "", historia: "",
      macros: JSON.stringify([{ nome: "Inspiração de bardo", formula: "1d8" }]) } };
  demoStore.set("jogos", [{ id: jogo.id, nome: jogo.nome, linhas: [["campo","valor"],["nome",jogo.nome]] }]);
  demoStore.set("fichas", [{ id: ficha.id, nome: ficha.nome, linhas: Object.entries(ficha.dados).map(([k, v]) => [k, v]) }]);
  estado.jogos = [jogo]; estado.fichas = [ficha];
  estado.convites = [{ id: uid("convite"), jogoNome: "Tomb of Annihilation", sistema: "D&D 5.5", de: "Mestre convidado (demo)", papel: "Jogador" }];
  salvarMeta();
}
const jogoPorId = id => estado.jogos.find(j => j.id === id);
const fichasDoJogo = id => estado.fichas.filter(f => f.jogoId === id && !f.arquivada);
const jogosAtivos = () => estado.jogos.filter(j => !j.arquivado);
const fichasAtivas = () => estado.fichas.filter(f => !f.arquivada && jogoPorId(f.jogoId) && !jogoPorId(f.jogoId).arquivado);

// ---------- catálogo de classes ----------
let classesAtuais = CLASSES_FALLBACK;
function opcoesClasses(sel) { return classesAtuais.map(c => `<option value="${esc(c)}"${c === sel ? " selected" : ""}>${esc(c)}</option>`).join(""); }
async function carregarCatalogo(fichas) {
  classesAtuais = CLASSES_FALLBACK;
  if (DEMO || !fichas.length) return;
  for (const ficha of fichas) {
    try {
      const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${ficha.id}/values/catalogo_classes!A2:B200`);
      const classes = (d.values || []).filter(l => !l[0] || l[0] === SISTEMA).map(l => (l[1] || "").trim()).filter(Boolean);
      if (classes.length) { classesAtuais = [...new Set(classes)]; return; }
    } catch (e) { /* tenta a próxima */ }
  }
}

// ---------- ícones (traço tipo Lucide, inline) ----------
const ICONE = {
  geral: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  jogos: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  compartilhados: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  fichas: '<path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2h4"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/>',
  arquivados: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
  config: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 1.9.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.9v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z"/>',
  usuario: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  dado: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.4" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.4" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.4" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.4" fill="currentColor"/>',
};
const icone = n => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONE[n] || ""}</svg>`;

// ---------- componentes ----------
function capaJogo(j) {
  return j.capa ? `<img class="capa" src="${esc(j.capa)}" alt="">`
    : `<div class="capa capa-vazia">${icone("dado")}<span>${esc(j.sistema || "RPG")}</span></div>`;
}
function retratoFicha(f) {
  return f.retrato ? `<img class="retrato" src="${esc(f.retrato)}" alt="">`
    : `<div class="retrato retrato-vazio">${esc((f.nome || "?").trim().charAt(0).toUpperCase())}</div>`;
}
function cardJogo(j, compartilhado) {
  const qtd = compartilhado ? (j.participantes || 1) : fichasDoJogo(j.id).length;
  return `<article class="hub-card jogo-card" data-abrir-jogo="${esc(j.id)}" tabindex="0" role="button" aria-label="Abrir jogo ${esc(j.nome)}">
    ${capaJogo(j)}
    <div class="hub-card-corpo"><h3>${esc(j.nome)}</h3>
    <p class="muted">${esc(j.sistema || "")}${j.edicao ? " · " + esc(j.edicao) : ""}</p>
    <p class="meta">${compartilhado ? `${qtd} participante(s) · ${esc(j.papel || "Jogador")}` : `${qtd} personagem(ns)`} · ${fmtData(j.atividadeEm)}</p>
    <span class="selo ${compartilhado ? "selo-azul" : ""}">${compartilhado ? "Compartilhado" : esc(j.visibilidade || "privado")}</span>
    ${compartilhado ? "" : `<div class="acoes-card">
      <button type="button" data-editar-jogo="${esc(j.id)}">Editar</button>
      <button type="button" data-arquivar-jogo="${esc(j.id)}">Arquivar</button>
      <button type="button" class="perigo" data-excluir-jogo="${esc(j.id)}">Excluir</button></div>`}
    </div></article>`;
}
function cardFicha(f, comSelecao) {
  const j = jogoPorId(f.jogoId);
  return `<article class="hub-card ficha-card" data-abrir-ficha="${esc(f.id)}" tabindex="0" role="button" aria-label="Abrir ficha de ${esc(f.nome)}">
    ${retratoFicha(f)}
    <div class="hub-card-corpo"><h3>${esc(f.nome)}${f.origemId ? ' <span class="selo" title="Duplicada de outra ficha">cópia</span>' : ""}</h3>
    <p class="muted">${esc([f.raca, f.classe].filter(Boolean).join(" · ") || "—")} · Nível ${f.nivel || 1}</p>
    <p class="meta">📁 ${esc(j ? j.nome : "sem jogo")}</p>
    <div class="acoes-card">
      ${comSelecao ? `<label class="sel-ficha"><input type="checkbox" data-selecionar-ficha="${esc(f.id)}"${fichasSelecionadas.has(f.id) ? " checked" : ""}> selecionar</label>` : ""}
      <button type="button" data-duplicar-ficha="${esc(f.id)}">Duplicar</button>
      <button type="button" data-exportar-ficha="${esc(f.id)}">Exportar</button>
      <button type="button" data-arquivar-ficha="${esc(f.id)}">Arquivar</button>
    </div></div></article>`;
}
const vazio = (titulo, texto, acao) => `<div class="vazio"><div class="vazio-icone">${icone("dado")}</div><h3>${titulo}</h3><p>${texto}</p>${acao || ""}</div>`;
function barraFiltros(comJogo) {
  return `<div class="filtros">
    <input type="search" id="f-busca" placeholder="Buscar por nome…" value="${esc(filtros.busca)}" aria-label="Buscar por nome">
    <select id="f-sistema" aria-label="Filtrar por sistema"><option value="">Todos os sistemas</option>
      ${SISTEMAS.map(s => `<option${filtros.sistema === s ? " selected" : ""}>${s}</option>`).join("")}</select>
    ${comJogo ? `<select id="f-jogo" aria-label="Filtrar por jogo"><option value="">Todos os jogos</option>
      ${jogosAtivos().map(j => `<option value="${esc(j.id)}"${filtros.jogo === j.id ? " selected" : ""}>${esc(j.nome)}</option>`).join("")}</select>` : ""}
    <select id="f-ordem" aria-label="Ordenar">
      <option value="atividade"${filtros.ordem === "atividade" ? " selected" : ""}>Atividade recente</option>
      <option value="nome"${filtros.ordem === "nome" ? " selected" : ""}>Nome (A–Z)</option>
      <option value="nivel"${filtros.ordem === "nivel" ? " selected" : ""}>Nível</option></select></div>`;
}
function aplicarFiltros(itens, ehFicha) {
  let out = itens.filter(i => (!filtros.busca || i.nome.toLowerCase().includes(filtros.busca.toLowerCase()))
    && (!filtros.sistema || (ehFicha ? (jogoPorId(i.jogoId) || {}).sistema : i.sistema) === filtros.sistema)
    && (!ehFicha || !filtros.jogo || i.jogoId === filtros.jogo));
  out.sort((a, b) => filtros.ordem === "nome" ? a.nome.localeCompare(b.nome)
    : filtros.ordem === "nivel" ? (b.nivel || 0) - (a.nivel || 0)
    : String(b.atividadeEm || "").localeCompare(String(a.atividadeEm || "")));
  return out;
}
function ligarFiltros() {
  const b = $("f-busca"); if (b) b.oninput = () => { filtros.busca = b.value; renderConteudo(true); };
  const s = $("f-sistema"); if (s) s.onchange = () => { filtros.sistema = s.value; renderConteudo(); };
  const j = $("f-jogo"); if (j) j.onchange = () => { filtros.jogo = j.value; renderConteudo(); };
  const o = $("f-ordem"); if (o) o.onchange = () => { filtros.ordem = o.value; renderConteudo(); };
}


// ---------- rolador de dados + historico (referencia: mesa virtual) ----------
const historicoStore = {
  get: () => { try { return JSON.parse(localStorage.getItem("rpg-hub-rolagens") || "[]"); } catch (e) { return []; } },
  set: v => localStorage.setItem("rpg-hub-rolagens", JSON.stringify(v.slice(0, 50))),
};
function parseFormula(formula) {
  const m = String(formula || "").trim().match(/^(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?$/i);
  if (!m) return null;
  const qtd = Math.min(100, Math.max(1, parseInt(m[1]) || 1));
  const faces = parseInt(m[2]);
  if (!faces || faces < 2 || faces > 1000) return null;
  const modificador = m[3] ? parseInt(m[3].replace(/\s/g, "")) : 0;
  return { qtd, faces, modificador, texto: `${qtd}d${faces}${modificador ? (modificador > 0 ? "+" + modificador : modificador) : ""}` };
}
function rolarFormula(formula, rotulo, jogoId) {
  const p = parseFormula(formula);
  if (!p) { status(`Fórmula inválida: “${formula}”. Use algo como 1d20+5 ou 2d6.`); return null; }
  const resultados = Array.from({ length: p.qtd }, () => 1 + Math.floor(Math.random() * p.faces));
  const total = resultados.reduce((a, b) => a + b, 0) + p.modificador;
  const entrada = { id: uid("rolagem"), rotulo: rotulo || "Rolagem", formula: p.texto, resultados,
    modificador: p.modificador, total, jogoId: jogoId || "", em: new Date().toISOString(),
    critico: p.faces === 20 && p.qtd === 1 ? (resultados[0] === 20 ? "acerto" : resultados[0] === 1 ? "falha" : "") : "" };
  historicoStore.set([entrada, ...historicoStore.get()]);
  status(`${entrada.rotulo}: ${p.texto} → [${resultados.join(", ")}]${p.modificador ? (p.modificador > 0 ? " +" + p.modificador : " " + p.modificador) : ""} = ${total}${entrada.critico === "acerto" ? " · CRÍTICO!" : entrada.critico === "falha" ? " · falha crítica" : ""}`);
  return entrada;
}
function painelRolador(jogoId) {
  const historico = historicoStore.get().filter(r => !jogoId || r.jogoId === jogoId).slice(0, 10);
  return `<section class="mesa-painel" aria-label="Rolador de dados">
    <div class="hub-topo"><h2 class="hub-h2">🎲 Rolador de dados</h2>
      ${historico.length ? `<button type="button" class="btn btn-mini" data-limpar-rolagens>Limpar histórico</button>` : ""}</div>
    <div class="rolador-linha">
      <label>Qtd.<input id="rolag-qtd" type="number" min="1" max="100" value="${rolagemQtd}"></label>
      ${[4,6,8,10,12,20,100].map(f => `<button type="button" class="btn dado-btn" data-rolar-dado="${f}" data-jogo-rolagem="${esc(jogoId || "")}">d${f}</button>`).join("")}
      <label>Mod.<input id="rolag-mod" type="number" value="${rolagemMod}"></label>
    </div>
    <div class="rolador-linha">
      <input id="rolag-formula" placeholder="Fórmula livre: 2d6+3, 1d20+5…" aria-label="Fórmula de dados">
      <button type="button" class="btn-primario" data-rolar-formula data-jogo-rolagem="${esc(jogoId || "")}">Rolar</button>
    </div>
    ${historico.length ? `<ul class="historico-rolagens">${historico.map(r => `<li class="${r.critico ? "critico-" + r.critico : ""}">
      <span><b>${esc(r.rotulo)}</b> <span class="muted">${esc(r.formula)} → [${r.resultados.join(", ")}]${r.modificador ? (r.modificador > 0 ? " +" + r.modificador : " " + r.modificador) : ""}</span></span>
      <b class="rolagem-total">${r.total}</b></li>`).join("")}</ul>`
      : `<p class="muted">Nenhuma rolagem ainda nesta mesa. Toque num dado para começar.</p>`}
  </section>`;
}

// ---------- tokens dos personagens na mesa ----------
function secaoTokens(j, fichas) {
  if (!fichas.length) return "";
  return `<section aria-label="Tokens dos personagens"><h2 class="hub-h2">Tokens na mesa</h2>
    <div class="tokens">${fichas.map(f => {
      const d = f.dados || {}; const pvMax = parseInt(d.pv_maximo) || 0; const pv = parseInt(d.pv_atual);
      const pct = pvMax && !isNaN(pv) ? Math.max(0, Math.min(100, Math.round(pv / pvMax * 100))) : null;
      return `<button type="button" class="token" data-abrir-ficha="${esc(f.id)}" title="Abrir ficha de ${esc(f.nome)}">
        <span class="token-circulo">${f.retrato ? `<img src="${esc(f.retrato)}" alt="">` : esc((f.nome || "?").trim().charAt(0).toUpperCase())}</span>
        <b>${esc(f.nome)}</b><span class="muted">${esc(f.classe || "")} · Nv ${f.nivel || 1}</span>
        ${pct !== null ? `<span class="pv-barra"><span style="width:${pct}%"></span></span><span class="muted">PV ${pv}/${pvMax}</span>` : ""}
        ${d.classe_armadura ? `<span class="selo">CA ${esc(d.classe_armadura)}</span>` : ""}</button>`;
    }).join("")}</div></section>`;
}

// ---------- journal: pastas e notas dentro do jogo ----------
function secaoJournal(j) {
  const notas = j.journal || [];
  const pastas = [...new Set([...PASTAS_JOURNAL, ...(j.pastasJournal || []), ...notas.map(n => n.pasta)])];
  return `<section aria-label="Journal da campanha">
    <div class="hub-topo"><h2 class="hub-h2">📓 Journal da campanha</h2>
      <div class="hub-acoes"><button type="button" class="btn btn-mini" data-nova-pasta="${esc(j.id)}">+ Nova pasta</button>
      <button type="button" class="btn-primario btn-mini" data-nova-nota="${esc(j.id)}|">+ Nova nota</button></div></div>
    <div class="journal">${pastas.map(pasta => {
      const daPasta = notas.filter(n => n.pasta === pasta);
      return `<details class="journal-pasta" ${daPasta.length ? "open" : ""}>
        <summary>📁 ${esc(pasta)} <span class="muted">(${daPasta.length})</span></summary>
        ${daPasta.length ? `<ul class="journal-notas">${daPasta.map(n => `<li>
          <button type="button" class="journal-nota" data-abrir-nota="${esc(j.id)}|${esc(n.id)}">
            <b>${esc(n.titulo)}</b><span class="muted">${esc(String(n.conteudo || "").slice(0, 90))}</span></button>
          <button type="button" class="btn btn-mini perigo" data-excluir-nota="${esc(j.id)}|${esc(n.id)}" aria-label="Excluir nota ${esc(n.titulo)}">✕</button>
        </li>`).join("")}</ul>` : `<p class="muted journal-vazia">Pasta vazia.</p>`}
        <button type="button" class="btn btn-mini" data-nova-nota="${esc(j.id)}|${esc(pasta)}">+ Nota em ${esc(pasta)}</button>
      </details>`;
    }).join("")}</div></section>`;
}
function modalNota(jogo, nota, pastaFixa) {
  const n = nota || { pasta: pastaFixa || "Anotações", titulo: "", conteudo: "" };
  const pastas = [...new Set([...PASTAS_JOURNAL, ...(jogo.pastasJournal || []), ...(jogo.journal || []).map(x => x.pasta)])];
  abrirModal(nota ? "Editar nota" : "Nova nota do journal", `<div class="campos">
    <label class="campo"><span>Pasta</span><input name="pasta" list="pastas-journal" value="${esc(n.pasta)}" required>
      <datalist id="pastas-journal">${pastas.map(p => `<option value="${esc(p)}">`).join("")}</datalist></label>
    <label class="campo"><span>Título *</span><input name="titulo" required value="${esc(n.titulo)}"></label>
    <label class="campo largo"><span>Conteúdo</span><textarea name="conteudo" rows="7">${esc(n.conteudo || "")}</textarea></label></div>`,
    async dados => {
      jogo.journal = jogo.journal || [];
      if (nota) Object.assign(nota, dados, { em: new Date().toISOString() });
      else jogo.journal.unshift({ id: uid("nota"), ...dados, em: new Date().toISOString() });
      jogo.atividadeEm = new Date().toISOString(); salvarMeta(); renderConteudo();
      status(`Nota “${dados.titulo}” salva em ${dados.pasta}.`);
    }, nota ? "Salvar nota" : "Criar nota");
}
function modalNovaPasta(jogo) {
  abrirModal("Nova pasta do journal", `<div class="campos">
    <label class="campo largo"><span>Nome da pasta *</span><input name="pasta" required placeholder="Ex.: Facções, Mapas, Segredos do mestre"></label></div>`,
    async dados => {
      jogo.pastasJournal = [...new Set([...(jogo.pastasJournal || []), dados.pasta.trim()])];
      salvarMeta(); renderConteudo(); status(`Pasta “${dados.pasta.trim()}” criada no journal.`);
    }, "Criar pasta");
}

// ---------- convite por link ----------
function linkConvite(j) {
  const url = new URL(location.href);
  url.search = "";
  if (DEMO) url.searchParams.set("demo", "1");
  url.searchParams.set("convite", j.id);
  url.searchParams.set("jogo", j.nome);
  return url.href;
}
async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (e) { /* tenta o caminho antigo */ }
  try {
    const ta = document.createElement("textarea"); ta.value = texto; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok;
  } catch (e) { return false; }
}
function modalLinkConvite(jogo) {
  const link = linkConvite(jogo);
  abrirModal(`Link de convite — ${jogo.nome}`, `<div class="campos">
    <label class="campo largo"><span>Link para enviar aos jogadores</span>
    <input id="link-convite" readonly value="${esc(link)}" onclick="this.select()"></label></div>
    <p class="muted">Quem abrir entra, aceita o convite e cria/duplica a própria ficha neste jogo.
    ${DEMO ? "Demo: o convite fica só neste navegador." : "Para a pessoa enxergar os dados compartilhados, o acesso ao Drive continua sendo liberado pelo convite por e-mail."}</p>`,
    async () => { const ok = await copiarTexto(link); status(ok ? "Link de convite copiado." : "Copie o link manualmente: " + link); },
    "Copiar link");
}
function processarConviteLink() {
  const params = new URLSearchParams(location.search);
  const id = params.get("convite"); if (!id) return;
  if (jogoPorId(id)) { status("Esse é o link de convite do seu próprio jogo — envie para os jogadores."); return; }
  if (estado.convites.some(c => c.jogoIdConvite === id) || estado.compartilhados.some(j => j.id === id)) return;
  estado.convites.unshift({ id: uid("convite"), jogoIdConvite: id, jogoNome: params.get("jogo") || "Jogo convidado",
    sistema: "", de: "Link de convite", papel: "Jogador" });
  salvarMeta(); vista = "geral";
  status(`Convite recebido para “${params.get("jogo") || "um jogo"}”. Aceite na visão geral para entrar.`);
}

// ---------- macros rápidas da ficha ----------
const modNum = v => Math.floor(((parseInt(v) || 10) - 10) / 2);
const fmtMod = n => (n >= 0 ? "+" + n : String(n));
function bonusProficiencia(f) {
  const d = f.dados || {};
  return parseInt(d.bonus_proficiencia) || (2 + Math.floor(((f.nivel || 1) - 1) / 4));
}
function macrosDaFicha(f) {
  try { const m = JSON.parse((f.dados || {}).macros || "[]"); return Array.isArray(m) ? m : []; } catch (e) { return []; }
}
function secaoMacros(f) {
  const d = f.dados || {};
  const prof = bonusProficiencia(f);
  const iniciativa = parseInt(d.iniciativa);
  const ini = isNaN(iniciativa) ? modNum(d.atributo_destreza) : iniciativa;
  const bonusTexto = String(d.ataques || "").match(/\+(\d+)/);
  const bonusAtaque = parseInt(d.ataque_bonus) || (bonusTexto ? parseInt(bonusTexto[1])
    : prof + Math.max(modNum(d.atributo_forca), modNum(d.atributo_destreza)));
  const dano = String(d.ataques || "").match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)/i);
  const pericias = PERICIAS.filter(p => d["pericia_" + p] === "sim");
  const botao = (rotulo, formula) => `<button type="button" class="btn btn-mini macro-btn" data-macro-rolar="${esc(formula)}"
    data-macro-rotulo="${esc(f.nome + " · " + rotulo)}" data-jogo-rolagem="${esc(f.jogoId)}">${esc(rotulo)} <span class="muted">${esc(formula)}</span></button>`;
  return `<section class="mesa-painel" aria-label="Macros rápidas">
    <div class="hub-topo"><h2 class="hub-h2">⚡ Macros rápidas</h2>
      <button type="button" class="btn btn-mini" data-nova-macro>+ Nova macro</button></div>
    <div class="macros">
      ${botao("Iniciativa", `1d20${fmtMod(ini)}`)}
      ${botao("Ataque", `1d20${fmtMod(bonusAtaque)}`)}
      ${dano ? botao("Dano", dano[1].replace(/\s/g, "")) : ""}
      ${pericias.map(p => botao(p, `1d20${fmtMod(modNum(d["atributo_" + PERICIA_ATRIBUTO[p]]) + prof)}`)).join("")}
      ${macrosDaFicha(f).map((m, i) => `<span class="macro-custom">${botao(m.nome, m.formula)}
        <button type="button" class="btn btn-mini perigo" data-excluir-macro="${i}" aria-label="Excluir macro ${esc(m.nome)}">✕</button></span>`).join("")}
    </div>
    ${pericias.length ? "" : `<p class="muted">Marque perícias proficientes na aba Ficha e elas viram macros aqui.</p>`}
  </section>`;
}
async function persistirMacros(f) {
  const { linhas, aba } = await lerLinhas(f.id, "ficha");
  await gravarLinhas(f.id, "ficha", mesclarLinhas(linhas, { macros: f.dados.macros || "[]" }), aba);
}
function modalMacro(f) {
  abrirModal("Nova macro", `<div class="campos">
    <label class="campo"><span>Nome *</span><input name="nome" required placeholder="Ex.: Bola de fogo"></label>
    <label class="campo"><span>Fórmula *</span><input name="formula" required placeholder="8d6, 1d20+7, 2d6+3"></label></div>
    <p class="muted">Um clique na macro rola os dados e registra no histórico da mesa.</p>`,
    async dados => {
      const p = parseFormula(dados.formula);
      if (!p) throw new Error("Fórmula inválida. Use algo como 1d20+5 ou 8d6.");
      const macros = [...macrosDaFicha(f), { nome: dados.nome.trim(), formula: p.texto }];
      f.dados.macros = JSON.stringify(macros);
      await persistirMacros(f); renderConteudo(); status(`Macro “${dados.nome.trim()}” criada.`);
    }, "Criar macro");
}
function coletarFormFicha() {
  const form = $("form-ficha"); if (!form || !fichaAberta) return;
  new FormData(form).forEach((v, k) => fichaAberta.dados[k] = v);
  form.querySelectorAll('input[type="checkbox"][name]').forEach(c => fichaAberta.dados[c.name] = c.checked ? "sim" : "");
  const ataques = ataquesLista(fichaAberta.dados);
  form.querySelectorAll("[data-ataque]").forEach(inp => { const [i,k] = inp.dataset.ataque.split(":"); if (ataques[i]) ataques[i][k] = inp.value; });
  if (form.querySelector("[data-ataque]") || abaFicha === "ficha") { fichaAberta.dados.ataques_json = JSON.stringify(ataques);
    fichaAberta.dados.ataques = ataques.map(a => `${a.nome} +${a.bonus||0}, dano ${a.dano||""} ${a.tipo||""}`.trim()).join("; "); }
  const itens = itensLista(fichaAberta.dados);
  form.querySelectorAll("[data-item]").forEach(inp => { const [i,k] = inp.dataset.item.split(":"); if (itens[i]) itens[i][k] = inp.value; });
  if (form.querySelector("[data-item]") || abaFicha === "mochila") fichaAberta.dados.itens_json = JSON.stringify(itens);
  const espacos = espacosLista(fichaAberta.dados);
  form.querySelectorAll("[data-espaco]").forEach(inp => { const [i,k] = inp.dataset.espaco.split(":"); espacos[i][k] = inp.value; });
  if (form.querySelector("[data-espaco]") || abaFicha === "magias") fichaAberta.dados.espacos_json = JSON.stringify(espacos);
}

// ---------- telas ----------
function telaGeral() {
  const jogos = aplicarFiltros(jogosAtivos()).slice(0, 4);
  const fichas = aplicarFiltros(fichasAtivas(), true).slice(0, 4);
  return `<header class="hub-topo"><div><h1>Minha biblioteca</h1><p class="muted">Gerencie seus jogos e personagens. Toda ficha vive dentro de um jogo.</p></div>
    <div class="hub-acoes"><button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button>
    <button type="button" class="btn" data-novo-personagem>+ Criar personagem</button></div></header>
    <section class="indicadores">
      <div class="indicador"><b>${jogosAtivos().length}</b><span>jogos</span></div>
      <div class="indicador"><b>${fichasAtivas().length}</b><span>personagens</span></div>
      <div class="indicador"><b>${estado.compartilhados.length}</b><span>compartilhados comigo</span></div>
      <div class="indicador"><b>${estado.convites.length}</b><span>convites pendentes</span></div></section>
    ${estado.convites.length ? `<section><h2 class="hub-h2">Convites pendentes</h2><div class="lista-convites">
      ${estado.convites.map(c => `<div class="convite"><div><b>${esc(c.jogoNome)}</b><p class="muted">${esc(c.sistema || "")} · convite de ${esc(c.de || "")} · ${esc(c.papel || "Jogador")}</p></div>
        <div><button type="button" class="btn-primario" data-aceitar-convite="${esc(c.id)}">Aceitar</button>
        <button type="button" class="btn" data-recusar-convite="${esc(c.id)}">Recusar</button></div></div>`).join("")}</div></section>` : ""}
    <section><h2 class="hub-h2">Jogos recentes</h2>
      ${jogos.length ? `<div class="grade">${jogos.map(j => cardJogo(j)).join("")}</div>`
        : vazio("Nenhum jogo ainda", "Crie seu primeiro jogo — ele funciona como uma pasta para os personagens.", '<button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button>')}</section>
    <section><h2 class="hub-h2">Personagens recentes</h2>
      ${fichas.length ? `<div class="grade">${fichas.map(f => cardFicha(f)).join("")}</div>`
        : vazio("Nenhum personagem ainda", "Crie um personagem escolhendo o jogo de destino.", '<button type="button" class="btn-primario" data-novo-personagem>+ Criar personagem</button>')}</section>`;
}
function telaJogos() {
  const jogos = aplicarFiltros(jogosAtivos());
  return `<header class="hub-topo"><div><h1>Meus jogos</h1><p class="muted">Cada jogo é um diretório de personagens.</p></div>
    <div class="hub-acoes"><button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button></div></header>
    ${barraFiltros(false)}
    ${jogos.length ? `<div class="grade">${jogos.map(j => cardJogo(j)).join("")}</div>`
      : vazio("Nenhum jogo encontrado", "Ajuste a busca ou crie um novo jogo.", '<button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button>')}`;
}
function telaCompartilhados() {
  return `<header class="hub-topo"><div><h1>Compartilhados comigo</h1><p class="muted">Jogos em que você participa, mas não é o proprietário.</p></div></header>
    ${estado.convites.length ? `<section><h2 class="hub-h2">Convites pendentes</h2><div class="lista-convites">
      ${estado.convites.map(c => `<div class="convite"><div><b>${esc(c.jogoNome)}</b><p class="muted">${esc(c.sistema || "")} · de ${esc(c.de || "")}</p></div>
      <div><button type="button" class="btn-primario" data-aceitar-convite="${esc(c.id)}">Aceitar</button>
      <button type="button" class="btn" data-recusar-convite="${esc(c.id)}">Recusar</button></div></div>`).join("")}</div></section>` : ""}
    ${estado.compartilhados.length ? `<div class="grade">${estado.compartilhados.map(j => cardJogo(j, true)).join("")}</div>`
      : vazio("Nada compartilhado ainda", "Quando um mestre convidar você e você aceitar, o jogo aparece aqui. Sem backend próprio, convites reais chegam pelo compartilhamento do Google Drive.")}`;
}
function telaFichas() {
  const fichas = aplicarFiltros(fichasAtivas(), true);
  return `<header class="hub-topo"><div><h1>Minhas fichas</h1><p class="muted">Visão global dos seus personagens — cada um pertence a um jogo.</p></div>
    <div class="hub-acoes"><button type="button" class="btn" id="importar-btn">Importar JSON</button>
    <button type="button" class="btn-primario" data-novo-personagem>+ Criar personagem</button></div></header>
    ${barraFiltros(true)}
    <div class="selecao-barra"><label><input type="checkbox" id="selecionar-todas"> Selecionar todas</label>
      <button type="button" id="excluir-selecionadas" disabled>Excluir selecionadas</button>
      <span class="muted" id="selecao-contagem"></span></div>
    ${fichas.length ? `<div class="grade">${fichas.map(f => cardFicha(f, true)).join("")}</div>`
      : vazio("Nenhuma ficha encontrada", "Ajuste os filtros ou crie um personagem dentro de um jogo.", '<button type="button" class="btn-primario" data-novo-personagem>+ Criar personagem</button>')}
    <input type="file" id="importar-arquivo" accept="application/json,.json" class="hidden">`;
}
function telaArquivados() {
  const jogos = estado.jogos.filter(j => j.arquivado);
  const fichas = estado.fichas.filter(f => f.arquivada);
  const linha = (nome, tipo, id) => `<div class="convite"><div><b>${esc(nome)}</b><p class="muted">${tipo}</p></div>
    <div><button type="button" class="btn" data-restaurar="${tipo}:${esc(id)}">Restaurar</button>
    <button type="button" class="btn perigo" data-excluir-definitivo="${tipo}:${esc(id)}">Excluir</button></div></div>`;
  return `<header class="hub-topo"><div><h1>Arquivados</h1><p class="muted">Arquivar tira da biblioteca sem apagar. Excluir aqui é definitivo (vai para a lixeira do Google).</p></div></header>
    ${jogos.length || fichas.length ? `<div class="lista-convites">
      ${jogos.map(j => linha(j.nome, "jogo", j.id)).join("")}${fichas.map(f => linha(f.nome, "ficha", f.id)).join("")}</div>`
      : vazio("Nada arquivado", "Jogos e fichas arquivados aparecem aqui para restaurar ou excluir.")}`;
}
function telaJogo(j) {
  const fichas = fichasDoJogo(j.id);
  const participantes = j.participantes && j.participantes.length ? j.participantes : [{ nome: "Você", email: "", papel: "Proprietário" }];
  return `<button type="button" class="btn voltar" data-voltar-jogos>← Meus jogos</button>
  <header class="jogo-cabecalho">${capaJogo(j)}<div>
    <h1>${esc(j.nome)}</h1><p class="muted">${esc(j.descricao || "")}</p>
    <p class="meta">${esc(j.sistema || "")}${j.edicao ? " · " + esc(j.edicao) : ""} · ${esc(j.visibilidade || "privado")} · última atividade ${fmtData(j.atividadeEm)}</p></div>
    <div class="hub-acoes"><button type="button" class="btn-primario" data-novo-personagem="${esc(j.id)}">+ Adicionar personagem</button>
    <button type="button" class="btn" data-convidar="${esc(j.id)}">Convidar jogador</button>
    <button type="button" class="btn" data-link-convite="${esc(j.id)}">🔗 Link de convite</button>
    <button type="button" class="btn" data-editar-jogo="${esc(j.id)}">Editar jogo</button></div></header>
  ${secaoTokens(j, fichas)}
  <section><div class="hub-topo"><h2 class="hub-h2">Personagens (${fichas.length})</h2>
    <button type="button" class="btn" id="alternar-lista">${modoLista ? "Ver em grade" : "Ver em lista"}</button></div>
    ${fichas.length ? `<div class="${modoLista ? "lista-fichas" : "grade"}">${fichas.map(f => cardFicha(f)).join("")}</div>`
      : vazio("Pasta vazia", "Adicione o primeiro personagem deste jogo.", `<button type="button" class="btn-primario" data-novo-personagem="${esc(j.id)}">+ Adicionar personagem</button>`)}</section>
  ${secaoJournal(j)}
  ${painelRolador(j.id)}
  <section><h2 class="hub-h2">Participantes</h2><div class="lista-convites">
    ${participantes.map(p => `<div class="convite"><div><b>${esc(p.nome || p.email)}</b><p class="muted">${esc(p.email || "")}</p></div>
      <span class="selo ${p.papel === "Jogador" ? "selo-azul" : ""}">${esc(p.papel)}</span></div>`).join("")}</div>
    <p class="muted">Convidar compartilha a planilha do jogo no Google Drive da pessoa. Papéis são organizacionais aqui; a permissão real é a do Drive (editar/ler).</p></section>`;
}

// ---------- ficha (réplica da ficha do espaço Muse) ----------
const ABAS = [["ficha","Ficha"],["magias","Magias"],["mochila","Mochila"],["notas","Notas"]];
const COR_CLASSE = {"Bárbaro":"#b3543f","Bardo":"#9b5de5","Bruxo":"#5e548e","Clérigo":"#c69a54","Druida":"#65b987","Feiticeiro":"#e07a5f","Guerreiro":"#8d6e63","Ladino":"#6a9dd8","Mago":"#4a6fa5","Monge":"#7fb5b5","Paladino":"#d4af37","Patrulheiro":"#5a9367"};
const CATALOGO_MAGIAS = [["Luz",0,"Evocação"],["Prestidigitação",0,"Transmutação"],["Mão Mágica",0,"Conjuração"],["Raio de Fogo",0,"Evocação"],["Toque Gélido",0,"Necromancia"],["Orientação",0,"Adivinhação"],["Chama Sagrada",0,"Evocação"],["Zombaria Viciosa",0,"Encantamento"],["Curar Ferimentos",1,"Evocação"],["Mísseis Mágicos",1,"Evocação"],["Escudo Arcano",1,"Abjuração"],["Sono",1,"Encantamento"],["Detectar Magia",1,"Adivinhação"],["Palavra Curativa",1,"Evocação"],["Armadura de Mago",1,"Abjuração"],["Enfeitiçar Pessoa",1,"Encantamento"],["Passo Nebuloso",2,"Conjuração"],["Invisibilidade",2,"Ilusão"],["Arma Espiritual",2,"Evocação"],["Teia",2,"Conjuração"],["Sugestão",2,"Encantamento"],["Bola de Fogo",3,"Evocação"],["Relâmpago",3,"Evocação"],["Contramagia",3,"Abjuração"],["Dissipar Magia",3,"Abjuração"],["Voo",3,"Transmutação"],["Porta Dimensional",4,"Conjuração"],["Polimorfia",4,"Transmutação"],["Muralha de Fogo",4,"Evocação"],["Cone de Frio",5,"Evocação"],["Reviver os Mortos",5,"Necromancia"],["Teletransporte",7,"Conjuração"],["Desejo",9,"Conjuração"]];
const mod = v => { const m = Math.floor(((parseInt(v) || 10) - 10) / 2); return (m >= 0 ? "+" : "") + m; };
const jsonSeguro = (v, padrao) => { try { const x = JSON.parse(v || ""); return x ?? padrao; } catch (e) { return padrao; } };
function campoFicha(d, chave, rotulo, tipo, extra) {
  if (tipo === "textarea") return `<label class="campo largo"><span>${rotulo}</span><textarea name="${chave}" rows="4" ${extra || ""}>${esc(d[chave] || "")}</textarea></label>`;
  return `<label class="campo"><span>${rotulo}</span><input name="${chave}" type="${tipo || "text"}" value="${esc(d[chave] ?? "")}" ${extra || ""}></label>`;
}
function ataquesLista(d) {
  const l = jsonSeguro(d.ataques_json, null);
  if (Array.isArray(l)) return l;
  return d.ataques ? [{ nome: String(d.ataques).split(/[,;]/)[0].trim() || "Ataque", bonus: (String(d.ataques).match(/\+(\d+)/) || [])[1] || "", dano: (String(d.ataques).match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)/i) || [])[1] || "", tipo: "" }] : [];
}
function itensLista(d) { const l = jsonSeguro(d.itens_json, []); return Array.isArray(l) ? l : []; }
function espacosLista(d) { const l = jsonSeguro(d.espacos_json, []); return Array.from({length:9},(_,i)=>({total:(l[i]||{}).total||"",usados:(l[i]||{}).usados||0})); }
function pendenciasFicha(f) {
  const d = f.dados || {}, p = [];
  if (!d.retrato) p.push(["ficha","retrato","Sem retrato do personagem"]);
  if (!d.subclasse && (parseInt(d.nivel)||1) >= 3) p.push(["ficha","subclasse","Subclasse não escolhida (nível 3+)"]);
  if (!d.pv_maximo) p.push(["ficha","pv_maximo","PV máximos não definidos"]);
  if (!d.classe_armadura) p.push(["ficha","classe_armadura","Classe de armadura não definida"]);
  if (!ataquesLista(d).length) p.push(["ficha","","Nenhum ataque cadastrado"]);
  if (!d.antecedente) p.push(["ficha","antecedente","Antecedente em branco"]);
  const conjurador = ["Bardo","Bruxo","Clérigo","Druida","Feiticeiro","Mago","Paladino","Patrulheiro"].includes(d.classe || f.classe);
  if (conjurador && !espacosLista(d).some(e => parseInt(e.total) > 0)) p.push(["magias","","Espaços de magia não definidos"]);
  if (conjurador && !d.magias_preparadas && !d.magias_conhecidas) p.push(["magias","magias_preparadas","Nenhuma magia preparada/conhecida"]);
  if (!d.historia) p.push(["notas","historia","História do personagem em branco"]);
  return p;
}
function painel(titulo, corpo, classe) { return `<section class="ficha-painel ${classe||""}"><h3>${titulo}</h3>${corpo}</section>`; }
function telaFicha(f) {
  const d = f.dados || {};
  const j = jogoPorId(f.jogoId);
  const classe = d.classe || f.classe || "";
  const cor = COR_CLASSE[classe] || "#c69a54";
  const prof = bonusProficiencia(f);
  const pvA = parseInt(d.pv_atual) || 0, pvM = parseInt(d.pv_maximo) || 0;
  const pvPct = pvM ? Math.max(0, Math.min(100, pvA / pvM * 100)) : 0;
  const ataques = ataquesLista(d), itens = itensLista(d), espacos = espacosLista(d);
  const pesoTotal = itens.reduce((s,i)=>s+(parseFloat(i.peso)||0)*(parseInt(i.qtd)||1),0);
  const moedas = ["pc","pp","pe","po","pl"].map(m=>parseInt(d["moeda_"+m])||0);
  const totalPO = moedas[0]/100 + moedas[1]/10 + moedas[2]/2 + moedas[3] + moedas[4]*10;
  const pend = pendenciasFicha(f);
  const abaFichaHtml = `<div class="ficha-grade">
    ${painel("Identidade", `<div class="campos">
      ${campoFicha(d,"nome_personagem","Nome")}${campoFicha(d,"raca","Raça/espécie")}
      <label class="campo"><span>Classe</span><select name="classe">${opcoesClasses(classe)}</select></label>
      ${campoFicha(d,"subclasse","Subclasse")}${campoFicha(d,"nivel","Nível","number",'min="1" max="20"')}
      ${campoFicha(d,"antecedente","Antecedente")}${campoFicha(d,"alinhamento","Alinhamento")}
      ${campoFicha(d,"experiencia","Pontos de experiência","number")}${campoFicha(d,"retrato","Retrato (URL da imagem)")}
      <label class="campo check-campo"><span>Inspiração</span><input type="checkbox" name="inspiracao"${d.inspiracao==="sim"?" checked":""}></label></div>`, "painel-identidade")}
    ${painel("Atributos e salvaguardas", `<div class="atributos">
      ${ATRIBUTOS.map(([k,rotulo])=>{const v=d["atributo_"+k]??10;const salva=d["salvaguarda_"+k]==="sim";
        return `<div class="atributo"><span>${rotulo}</span>
        <input name="atributo_${k}" type="number" min="1" max="30" value="${esc(v)}" data-atributo="${k}" aria-label="${rotulo}">
        <b id="mod-${k}">${mod(v)}</b>
        <label class="salvaguarda"><input type="checkbox" name="salvaguarda_${k}"${salva?" checked":""}> Salvaguarda <b id="salva-${k}">${fmtMod(modNum(v)+(salva?prof:0))}</b></label></div>`;}).join("")}</div>`)}
    ${painel("Perícias", `<div class="pericias-lista">
      ${PERICIAS.map(p=>{const proficiente=d["pericia_"+p]==="sim";const atr=PERICIA_ATRIBUTO[p];
        const total=modNum(d["atributo_"+atr])+(proficiente?prof:0);
        return `<label class="pericia-linha"><input type="checkbox" name="pericia_${esc(p)}"${proficiente?" checked":""}>
        <span>${p} <small>(${atr.slice(0,3).toUpperCase()})</small></span><b data-pericia-total="${esc(p)}">${fmtMod(total)}</b></label>`;}).join("")}
      </div><p class="muted">Percepção passiva: <b id="percepcao-passiva">${10+modNum(d.atributo_sabedoria)+(d["pericia_Perceção"]==="sim"||d["pericia_Perceção"]==="sim"?prof:0)}</b></p>`)}
    ${painel("Combate", `<div class="campos">
      ${campoFicha(d,"classe_armadura","Classe de armadura","number")}${campoFicha(d,"iniciativa","Iniciativa","number")}
      ${campoFicha(d,"deslocamento","Deslocamento")}${campoFicha(d,"bonus_proficiencia","Bônus de proficiência","number")}
      ${campoFicha(d,"pv_atual","PV atuais","number")}${campoFicha(d,"pv_maximo","PV máximos","number")}${campoFicha(d,"pv_temporario","PV temporários","number")}
      ${campoFicha(d,"dado_vida","Dado de vida (ex.: 5d8)")}${campoFicha(d,"dados_vida_usados","Dados de vida usados","number")}
      <label class="campo"><span>Testes contra a morte — sucessos</span><input name="morte_sucessos" type="number" min="0" max="3" value="${esc(d.morte_sucessos??0)}"></label>
      <label class="campo"><span>Testes contra a morte — falhas</span><input name="morte_falhas" type="number" min="0" max="3" value="${esc(d.morte_falhas??0)}"></label>
      ${campoFicha(d,"condicoes","Condições atuais","textarea")}
      ${campoFicha(d,"resistencias","Resistências e imunidades","textarea")}</div>`)}
    ${painel("Ataques", `<div class="lista-estruturada" id="lista-ataques">
      ${ataques.map((a,i)=>`<div class="linha-ataque">
        <input data-ataque="${i}:nome" value="${esc(a.nome||"")}" placeholder="Nome" aria-label="Nome do ataque">
        <input data-ataque="${i}:bonus" value="${esc(a.bonus??"")}" placeholder="+bônus" aria-label="Bônus de ataque">
        <input data-ataque="${i}:dano" value="${esc(a.dano||"")}" placeholder="Dano (1d8+3)" aria-label="Dano">
        <input data-ataque="${i}:tipo" value="${esc(a.tipo||"")}" placeholder="Tipo" aria-label="Tipo de dano">
        <button type="button" class="btn btn-mini" data-macro-rolar="1d20${fmtMod(parseInt(a.bonus)||0)}" data-macro-rotulo="${esc(f.nome+" · "+(a.nome||"Ataque"))}" data-jogo-rolagem="${esc(f.jogoId)}">Atacar</button>
        ${a.dano?`<button type="button" class="btn btn-mini" data-macro-rolar="${esc(String(a.dano).replace(/\s/g,""))}" data-macro-rotulo="${esc(f.nome+" · Dano "+(a.nome||""))}" data-jogo-rolagem="${esc(f.jogoId)}">Dano</button>`:""}
        <button type="button" class="btn btn-mini perigo" data-remover-ataque="${i}" aria-label="Remover ataque">✕</button></div>`).join("") || '<p class="muted">Nenhum ataque ainda.</p>'}
      </div><button type="button" class="btn btn-mini" data-adicionar-ataque>+ Adicionar ataque</button>`)}
    ${painel("Talentos", `<div class="campos">${campoFicha(d,"talentos","Talentos","textarea")}</div>`)}
    ${painel("Características", `<div class="campos">
      ${campoFicha(d,"caracteristicas_raciais","Características raciais","textarea")}
      ${campoFicha(d,"caracteristicas_classe","Características de classe","textarea")}
      ${campoFicha(d,"habilidades_especiais","Habilidades especiais","textarea")}
      ${campoFicha(d,"proficiencias","Outras proficiências (armas, ferramentas, idiomas)","textarea")}</div>`)}
  </div>`;
  const abaMagias = `<div class="ficha-grade">
    ${painel("Conjuração", `<div class="campos">
      <label class="campo"><span>Atributo de conjuração</span><select name="atributo_conjuracao">
        <option value="">—</option>${ATRIBUTOS.map(([k,r])=>`<option value="${k}"${d.atributo_conjuracao===k?" selected":""}>${r}</option>`).join("")}</select></label>
      ${campoFicha(d,"cd_magia","CD das magias","number")}${campoFicha(d,"bonus_ataque_magia","Bônus de ataque mágico","number")}
      </div><p class="muted">CD sugerida: <b>${d.atributo_conjuracao?8+prof+modNum(d["atributo_"+d.atributo_conjuracao]):"—"}</b> · Ataque sugerido: <b>${d.atributo_conjuracao?fmtMod(prof+modNum(d["atributo_"+d.atributo_conjuracao])):"—"}</b></p>`)}
    ${painel("Espaços de magia", `<div class="espacos">
      ${espacos.map((e,i)=>`<div class="espaco-nivel"><b>${i+1}º</b>
        <label>Total <input data-espaco="${i}:total" type="number" min="0" max="9" value="${esc(e.total)}"></label>
        <label>Usados <input data-espaco="${i}:usados" type="number" min="0" max="9" value="${esc(e.usados)}"></label>
        <span class="pips">${Array.from({length:parseInt(e.total)||0},(_,k)=>`<i class="${k<(parseInt(e.usados)||0)?"usado":""}"></i>`).join("")}</span></div>`).join("")}
      </div><button type="button" class="btn btn-mini" data-descanso-longo>Descanso longo (restaura espaços e PV)</button>`)}
    ${painel("Magias", `<div class="campos">
      ${campoFicha(d,"truques","Truques","textarea")}
      ${campoFicha(d,"magias_conhecidas","Magias conhecidas","textarea")}
      ${campoFicha(d,"magias_preparadas","Magias preparadas","textarea")}</div>`)}
    ${painel("Catálogo de magias", `<input type="search" id="busca-magia" placeholder="Buscar magia do catálogo…" aria-label="Buscar magia">
      <div class="catalogo-magias" id="catalogo-magias">${CATALOGO_MAGIAS.map(([nome,nivel,escola])=>
        `<div class="magia-item" data-magia-nome="${esc(nome.toLowerCase())}"><span><b>${nome}</b> <small>${nivel===0?"Truque":nivel+"º nível"} · ${escola}</small></span>
        <button type="button" class="btn btn-mini" data-adicionar-magia="${esc(nome)}">+ Preparar</button></div>`).join("")}</div>
      <p class="muted">Catálogo resumido embutido (nome/nível/escola). O catálogo completo do espaço (489 magias) não veio para o HUB ainda.</p>`)}
  </div>`;
  const abaMochila = `<div class="ficha-grade">
    ${painel("Moedas", `<div class="campos moedas">
      ${[["pc","PC (cobre)"],["pp","PP (prata)"],["pe","PE (electro)"],["po","PO (ouro)"],["pl","PL (platina)"]].map(([m,r])=>campoFicha(d,"moeda_"+m,r,"number")).join("")}
      </div><p class="muted">Total equivalente: <b>${totalPO.toFixed(2).replace(".",",")} PO</b></p>
      <div class="campos">${campoFicha(d,"dinheiro","Dinheiro (anotação livre)")}${campoFicha(d,"peso","Peso carregado (anotação)")}${campoFicha(d,"capacidade_carga","Capacidade de carga")}</div>`)}
    ${painel("Itens", `<div class="lista-estruturada" id="lista-itens">
      ${itens.map((it,i)=>`<div class="linha-item">
        <input data-item="${i}:nome" value="${esc(it.nome||"")}" placeholder="Item" aria-label="Nome do item">
        <input data-item="${i}:qtd" type="number" min="0" value="${esc(it.qtd??1)}" aria-label="Quantidade">
        <input data-item="${i}:peso" type="number" step="0.1" min="0" value="${esc(it.peso??"")}" placeholder="Peso" aria-label="Peso">
        <button type="button" class="btn btn-mini perigo" data-remover-item="${i}" aria-label="Remover item">✕</button></div>`).join("") || '<p class="muted">Mochila vazia.</p>'}
      </div><button type="button" class="btn btn-mini" data-adicionar-item>+ Adicionar item</button>
      <p class="muted">Peso dos itens: <b>${pesoTotal.toFixed(1).replace(".",",")}</b></p>`)}
    ${painel("Equipamento", `<div class="campos">
      ${campoFicha(d,"armas","Armas","textarea")}${campoFicha(d,"armaduras","Armaduras e escudo","textarea")}
      ${campoFicha(d,"equipamentos","Equipamentos","textarea")}${campoFicha(d,"itens","Itens especiais","textarea")}</div>`)}
  </div>`;
  const abaNotas = `<div class="ficha-grade">
    ${painel("História", `<div class="campos">
      ${campoFicha(d,"historia","História do personagem","textarea")}${campoFicha(d,"aparencia","Aparência","textarea")}</div>`)}
    ${painel("Personalidade", `<div class="campos">
      ${campoFicha(d,"personalidade","Traços de personalidade","textarea")}${campoFicha(d,"ideais","Ideais","textarea")}
      ${campoFicha(d,"vinculos","Vínculos","textarea")}${campoFicha(d,"defeitos","Defeitos","textarea")}</div>`)}
    ${painel("Anotações", `<div class="campos">${campoFicha(d,"anotacoes","Anotações pessoais","textarea")}</div>`)}
  </div>`;
  const paineis = { ficha: abaFichaHtml, magias: abaMagias, mochila: abaMochila, notas: abaNotas };
  return `<button type="button" class="btn voltar" data-abrir-jogo="${esc(f.jogoId)}">← ${esc(j ? j.nome : "Jogo")}</button>
  <header class="ficha-hero" style="--cor-classe:${cor}">
    <div class="ficha-hero-retrato">${d.retrato?`<img src="${esc(d.retrato)}" alt="">`:`<span>${esc((f.nome||"?").trim().charAt(0).toUpperCase())}</span>`}</div>
    <div class="ficha-hero-info"><p class="ficha-hero-eyebrow">${esc(classe||"Aventureiro")}${d.subclasse?" · "+esc(d.subclasse):""}</p>
      <h1>${esc(d.nome_personagem||f.nome)}</h1>
      <p>${esc([d.raca||f.raca,classe].filter(Boolean).join(" · "))} · Nível ${d.nivel||f.nivel||1} · ${esc(j?j.sistema:"")}</p>
      <p class="meta">📁 Jogo: <b>${esc(j?j.nome:"—")}</b>${f.origemId?" · cópia de outra ficha":""}${d.antecedente?" · "+esc(d.antecedente):""}</p></div>
    <div class="hub-acoes"><span class="autosave-status" id="autosave-status" aria-live="polite"></span>
    <button type="button" class="btn-primario" id="salvar-ficha">Salvar ficha</button>
    <button type="button" class="btn" data-duplicar-ficha="${esc(f.id)}">Duplicar</button>
    <button type="button" class="btn" data-exportar-ficha="${esc(f.id)}">Exportar JSON</button>
    <button type="button" class="btn" data-arquivar-ficha="${esc(f.id)}">Arquivar</button></div>
  </header>
  <div class="faixa-combate" role="region" aria-label="Faixa de combate">
    <div class="faixa-pv"><span>PV</span><button type="button" class="btn btn-mini" data-pv-delta="-1" aria-label="Perder 1 PV">−</button>
      <b id="faixa-pv">${pvA}/${pvM||"—"}${parseInt(d.pv_temporario)?` (+${d.pv_temporario})`:""}</b>
      <button type="button" class="btn btn-mini" data-pv-delta="1" aria-label="Recuperar 1 PV">+</button>
      <span class="pv-barra faixa-barra"><span style="width:${pvPct}%"></span></span></div>
    <div class="faixa-stat"><span>CA</span><b>${esc(d.classe_armadura||"—")}</b></div>
    <button type="button" class="faixa-stat faixa-rolar" data-macro-rolar="1d20${fmtMod(parseInt(d.iniciativa)||modNum(d.atributo_destreza))}" data-macro-rotulo="${esc(f.nome+" · Iniciativa")}" data-jogo-rolagem="${esc(f.jogoId)}"><span>Iniciativa 🎲</span><b>${fmtMod(parseInt(d.iniciativa)||modNum(d.atributo_destreza))}</b></button>
    <div class="faixa-stat"><span>Deslocamento</span><b>${esc(d.deslocamento||"—")}</b></div>
    <div class="faixa-stat"><span>Proficiência</span><b>${fmtMod(prof)}</b></div>
    <button type="button" class="faixa-stat faixa-rolar ${d.inspiracao==="sim"?"inspirado":""}" data-alternar-inspiracao aria-pressed="${d.inspiracao==="sim"}"><span>Inspiração</span><b>${d.inspiracao==="sim"?"★":"☆"}</b></button>
    <button type="button" class="btn btn-mini" data-descanso-curto>Descanso curto</button>
    <button type="button" class="btn btn-mini" data-descanso-longo>Descanso longo</button>
  </div>
  ${secaoMacros(f)}
  <nav class="abas" role="tablist">${ABAS.map(([id,rotulo])=>
    `<button type="button" role="tab" data-aba="${id}" class="${abaFicha===id?"ativa":""}">${rotulo}</button>`).join("")}</nav>
  <form id="form-ficha" class="painel-aba">${paineis[abaFicha]||paineis.ficha}</form>
  ${painelRolador(f.jogoId)}
  <aside class="doca-pendencias" aria-label="Pendências da ficha">
    <h3>Pendências ${pend.length?`(${pend.length})`:""}</h3>
    ${pend.length?`<ul>${pend.map(([aba,campoP,texto])=>`<li><button type="button" data-pendencia="${aba}:${campoP}">${texto}</button></li>`).join("")}</ul>`
      :'<p class="muted">Nada pendente. Ficha completa ✓</p>'}
  </aside>
  <p class="muted">Autosave ligado: alterações gravam sozinhas ${DEMO?"neste navegador (demo)":"na planilha da ficha, na sua conta Google"}.</p>`;
}
function renderConteudo(manterFocoBusca) {
  const c = $("hub-conteudo"); if (!c) return;
  document.querySelectorAll("[data-vista]").forEach(b => b.classList.toggle("ativa", b.dataset.vista === vista && !jogoAberto && !fichaAberta));
  c.innerHTML = fichaAberta ? telaFicha(fichaAberta)
    : jogoAberto ? telaJogo(jogoAberto)
    : vista === "jogos" ? telaJogos() : vista === "compartilhados" ? telaCompartilhados()
    : vista === "fichas" ? telaFichas() : vista === "arquivados" ? telaArquivados() : telaGeral();
  ligarFiltros();
  if (manterFocoBusca) { const b = $("f-busca"); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }
  const alt = $("alternar-lista"); if (alt) alt.onclick = () => { modoLista = !modoLista; renderConteudo(); };
  const imp = $("importar-btn"); if (imp) imp.onclick = () => $("importar-arquivo").click();
  const arq = $("importar-arquivo"); if (arq) arq.onchange = () => importarArquivo(arq.files[0]);
  const salvar = $("salvar-ficha"); if (salvar) salvar.onclick = salvarFichaAberta;
  ligarAutosave();
  document.querySelectorAll("[data-atributo]").forEach(inp => inp.oninput = () => { $("mod-" + inp.dataset.atributo).textContent = mod(inp.value); });
  atualizarSelecao();
}
function atualizarSelecao() {
  const btn = $("excluir-selecionadas"); if (!btn) return;
  const n = fichasSelecionadas.size;
  btn.disabled = !n || criando;
  btn.textContent = n ? `Excluir selecionadas (${n})` : "Excluir selecionadas";
  $("selecao-contagem").textContent = n ? `${n} selecionada(s)` : "";
  const todas = $("selecionar-todas");
  if (todas) { todas.checked = fichasAtivas().length > 0 && n === fichasAtivas().length;
    todas.onchange = () => { fichasSelecionadas.clear();
      if (todas.checked) fichasAtivas().forEach(f => fichasSelecionadas.add(f.id)); renderConteudo(); }; }
  btn.onclick = excluirSelecionadas;
}
async function recarregar(manter) {
  await carregarEstado();
  if (manter && jogoAberto) jogoAberto = jogoPorId(jogoAberto.id) || null;
  if (manter && fichaAberta) fichaAberta = estado.fichas.find(f => f.id === fichaAberta.id) || null;
  renderConteudo();
}

// ---------- modais ----------
function abrirModal(titulo, corpo, aoEnviar, rotuloEnviar) {
  const fundo = $("hub-modal");
  fundo.innerHTML = `<div class="modal hub-modal-caixa" role="dialog" aria-modal="true">
    <button type="button" class="modal-fechar" data-fechar-modal aria-label="Fechar">✕</button>
    <h2>${titulo}</h2><form id="hub-modal-form">${corpo}
    <div class="hub-acoes" style="justify-content:flex-end;margin-top:16px">
      <button type="button" class="btn" data-fechar-modal>Cancelar</button>
      <button type="submit" class="btn-primario">${rotuloEnviar || "Salvar"}</button></div></form></div>`;
  fundo.classList.remove("hidden");
  fundo.querySelectorAll("[data-fechar-modal]").forEach(b => b.onclick = fecharModal);
  fundo.onclick = e => { if (e.target === fundo) fecharModal(); };
  $("hub-modal-form").onsubmit = async e => { e.preventDefault();
    const dados = Object.fromEntries(new FormData(e.target).entries());
    try { await aoEnviar(dados); fecharModal(); } catch (err) { status(err.message); } };
  const primeiro = fundo.querySelector("input,select,textarea"); if (primeiro) primeiro.focus();
}
function fecharModal() { $("hub-modal").classList.add("hidden"); $("hub-modal").innerHTML = ""; }
const opcoesSistemas = sel => SISTEMAS.map(s => `<option${s === sel ? " selected" : ""}>${s}</option>`).join("");
const opcoesJogos = sel => jogosAtivos().map(j => `<option value="${esc(j.id)}"${j.id === sel ? " selected" : ""}>${esc(j.nome)}</option>`).join("");

function modalJogo(jogo) {
  const j = jogo || {};
  abrirModal(jogo ? "Editar jogo" : "Criar jogo", `<div class="campos">
    <label class="campo largo"><span>Nome do jogo *</span><input name="nome" required value="${esc(j.nome || "")}"></label>
    <label class="campo largo"><span>Descrição</span><textarea name="descricao" rows="3">${esc(j.descricao || "")}</textarea></label>
    <label class="campo"><span>Sistema de RPG</span><select name="sistema">${opcoesSistemas(j.sistema || "D&D 5.5")}</select></label>
    <label class="campo"><span>Edição/versão</span><input name="edicao" value="${esc(j.edicao || "")}" placeholder="Ex.: 2024"></label>
    <label class="campo"><span>Imagem de capa (URL)</span><input name="capa" value="${esc(j.capa || "")}"></label>
    <label class="campo"><span>Visibilidade</span><select name="visibilidade">
      <option value="privado"${j.visibilidade !== "compartilhado" ? " selected" : ""}>Privado</option>
      <option value="compartilhado"${j.visibilidade === "compartilhado" ? " selected" : ""}>Compartilhado</option></select></label></div>`,
    async dados => { if (jogo) await editarJogo(jogo, dados); else await criarJogoRegistro(dados); await recarregar(true); },
    jogo ? "Salvar alterações" : "Criar jogo");
}
async function criarJogoRegistro(dados, silencioso) {
  const item = await criarPlanilha("jogo", dados.nome, [["campo","valor"],["nome",dados.nome],
    ["sistema_rpg", dados.sistema || "D&D 5.5"],["descricao", dados.descricao || ""],["criado_em", new Date().toISOString()]]);
  const jogo = { id: item.id, nome: dados.nome, sistema: dados.sistema || "D&D 5.5", edicao: dados.edicao || "",
    descricao: dados.descricao || "", capa: dados.capa || "", visibilidade: dados.visibilidade || "privado",
    arquivado: false, participantes: [{ nome: "Você", email: "", papel: "Proprietário" }], atividadeEm: new Date().toISOString(), journal: [], pastasJournal: [] };
  estado.jogos.unshift(jogo); salvarMeta();
  if (!silencioso) status(`Jogo “${dados.nome}” criado — a pasta está pronta para personagens.`);
  return jogo;
}
async function editarJogo(jogo, dados) {
  Object.assign(jogo, dados, { atividadeEm: new Date().toISOString() }); salvarMeta();
  if (DEMO) { const a = demoStore.get("jogos"); const item = a.find(x => x.id === jogo.id);
    if (item) { item.nome = dados.nome; demoStore.set("jogos", a); } }
  else { const { linhas, aba } = await lerLinhas(jogo.id, "jogo");
    await gravarLinhas(jogo.id, "jogo", mesclarLinhas(linhas, { nome: dados.nome, sistema_rpg: dados.sistema, descricao: dados.descricao }), aba);
    await api(`https://www.googleapis.com/drive/v3/files/${jogo.id}`, { method: "PATCH", body: JSON.stringify({ name: `Jogo RPG — ${dados.nome}` }) }); }
  status("Jogo atualizado.");
}
function modalPersonagem(jogoIdFixo) {
  if (!jogosAtivos().length) { status("Crie um jogo primeiro: todo personagem precisa de um jogo de destino."); modalJogo(); return; }
  abrirModal("Criar personagem", `<div class="campos">
    <label class="campo largo"><span>Nome do personagem *</span><input name="nome" required></label>
    <label class="campo"><span>Raça/espécie</span><input name="raca"></label>
    <label class="campo"><span>Classe</span><select name="classe">${opcoesClasses()}</select></label>
    <label class="campo"><span>Nível</span><input name="nivel" type="number" min="1" max="20" value="1"></label>
    <label class="campo"><span>Jogo de destino *</span><select name="jogoId" required ${jogoIdFixo ? "disabled" : ""}>${opcoesJogos(jogoIdFixo)}</select>
    ${jogoIdFixo ? `<input type="hidden" name="jogoId" value="${esc(jogoIdFixo)}">` : ""}</label></div>
    <p class="muted">Não existe ficha solta: o personagem nasce dentro do jogo escolhido.</p>`,
    async dados => { await criarFichaRegistro(dados); await recarregar(true); }, "Criar personagem");
}
async function criarFichaRegistro(dados, dadosExtra) {
  if (!dados.jogoId || !jogoPorId(dados.jogoId)) throw new Error("Escolha o jogo de destino do personagem.");
  const valores = { ...(dadosExtra || {}), nome_personagem: dados.nome, sistema: SISTEMA,
    classe: dados.classe || (dadosExtra || {}).classe || "", raca: dados.raca || (dadosExtra || {}).raca || "",
    nivel: Math.min(20, Math.max(1, parseInt(dados.nivel) || parseInt((dadosExtra || {}).nivel) || 1)),
    jogo_id: dados.jogoId, origem_id: dados.origemId || (dadosExtra || {}).origem_id || "",
    criada_em: new Date().toISOString() };
  const item = await criarPlanilha("ficha", dados.nome, [["campo","valor"], ...Object.entries(valores)]);
  const ficha = { id: item.id, nome: dados.nome, jogoId: dados.jogoId, raca: valores.raca, classe: valores.classe,
    nivel: valores.nivel, retrato: valores.retrato || "", arquivada: false, origemId: valores.origem_id,
    atividadeEm: new Date().toISOString(), dados: valores };
  estado.fichas.unshift(ficha);
  const j = jogoPorId(dados.jogoId); if (j) j.atividadeEm = ficha.atividadeEm;
  salvarMeta(); status(`Personagem “${dados.nome}” criado em ${j ? j.nome : "jogo"}.`);
  return ficha;
}
function modalDuplicar(ficha) {
  abrirModal(`Duplicar ${ficha.nome}`, `<div class="campos">
    <label class="campo largo"><span>Nome da cópia</span><input name="nome" value="${esc(ficha.nome)} (cópia)"></label>
    <label class="campo largo"><span>Jogo de destino *</span><select name="jogoId" required>${opcoesJogos(ficha.jogoId)}</select></label></div>
    <p class="muted">A cópia é independente: alterar uma não muda a outra. A origem fica registrada.</p>`,
    async dados => {
      const { linhas } = await lerLinhas(ficha.id, "ficha");
      const extra = {}; linhas.forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") extra[l[0]] = l[1]; });
      delete extra.criada_em;
      await criarFichaRegistro({ nome: dados.nome.trim() || ficha.nome + " (cópia)", jogoId: dados.jogoId,
        classe: ficha.classe, raca: ficha.raca, nivel: ficha.nivel, origemId: ficha.id }, extra);
      await recarregar(true);
    }, "Duplicar ficha");
}
function modalConvidar(jogo) {
  abrirModal(`Convidar para ${jogo.nome}`, `<div class="campos">
    <label class="campo largo"><span>E-mail do jogador *</span><input name="email" type="email" required placeholder="jogador@email.com"></label>
    <label class="campo"><span>Função</span><select name="papel"><option>Jogador</option><option>Mestre</option></select></label></div>
    <label class="campo largo"><span>Ou envie o link de convite</span>
      <input readonly value="${esc(linkConvite(jogo))}" onclick="this.select()"></label>
    <p class="muted">${DEMO ? "Demo: o convite fica registrado só neste navegador."
      : "O convite compartilha a planilha do jogo no Google Drive dessa pessoa (Mestre edita, Jogador lê). Ela entra com a conta dela e cria/duplica a própria ficha — a ficha original continua do dono."}</p>`,
    async dados => {
      await compartilhar(jogo.id, dados.email.trim(), dados.papel === "Mestre" ? "writer" : "reader");
      jogo.participantes = [...(jogo.participantes || []), { nome: "", email: dados.email.trim(), papel: dados.papel }];
      jogo.visibilidade = "compartilhado"; salvarMeta(); renderConteudo();
      status(`Convite enviado para ${dados.email.trim()}.`);
    }, "Enviar convite");
}

// ---------- ações ficha ----------
async function abrirFicha(id) {
  const ficha = estado.fichas.find(f => f.id === id); if (!ficha) return;
  loading("Abrindo a ficha…");
  try {
    const { linhas } = await lerLinhas(id, "ficha");
    const dados = { ...(ficha.dados || {}) };
    linhas.forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") dados[l[0]] = l[1]; });
    Object.assign(dados, jsonSeguro(dados.ficha_json, {}));
    ficha.dados = dados; fichaAberta = ficha; jogoAberto = null; abaFicha = "ficha";
    renderConteudo(); window.scrollTo({ top: 0 });
  } catch (e) { status("Não consegui abrir a ficha: " + e.message); }
  finally { pararLoading(); }
}
async function salvarFichaAberta() {
  if (!fichaAberta || criando) return;
  // coleta a aba visível e mescla com o restante já carregado
  coletarFormFicha();
  const novos = { ...fichaAberta.dados };
  if (!String(novos.nome_personagem || "").trim()) return status("Dê um nome ao personagem.");
  criando = true; loading("Salvando a ficha…");
  try {
    novos.jogo_id = fichaAberta.jogoId; novos.sistema = SISTEMA;
    novos.ficha_json = JSON.stringify(novos);
    const { linhas, aba } = await lerLinhas(fichaAberta.id, "ficha");
    await gravarLinhas(fichaAberta.id, "ficha", mesclarLinhas(linhas, novos), aba);
    if (!DEMO) await api(`https://www.googleapis.com/drive/v3/files/${fichaAberta.id}`,
      { method: "PATCH", body: JSON.stringify({ name: `Ficha RPG — ${novos.nome_personagem}` }) });
    Object.assign(fichaAberta, { nome: novos.nome_personagem, raca: novos.raca || "", classe: novos.classe || "",
      nivel: parseInt(novos.nivel) || 1, retrato: novos.retrato || "", dados: novos, atividadeEm: new Date().toISOString() });
    salvarMeta(); status("Ficha salva."); renderConteudo();
  } catch (e) { status("Não consegui salvar: " + e.message); }
  finally { criando = false; pararLoading(); }
}

// ---------- autosave da ficha (local demo / planilha Sheets) ----------
let autosaveTimer = null, autosalvando = false;
function marcarAutosave(texto) { const el = $("autosave-status"); if (el) el.textContent = texto; }
function agendarAutosave() {
  if (!fichaAberta) return;
  marcarAutosave("Alterações pendentes…");
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(autosalvarFicha, 700);
}
async function autosalvarFicha() {
  if (!fichaAberta || autosalvando) { if (fichaAberta) agendarAutosave(); return; }
  coletarFormFicha();
  const f = fichaAberta, novos = { ...f.dados, jogo_id: f.jogoId, sistema: SISTEMA };
  novos.ficha_json = JSON.stringify(novos);
  autosalvando = true; marcarAutosave("Salvando…");
  try {
    const { linhas, aba } = await lerLinhas(f.id, "ficha");
    await gravarLinhas(f.id, "ficha", mesclarLinhas(linhas, novos), aba);
    Object.assign(f, { nome: novos.nome_personagem || f.nome, raca: novos.raca || "", classe: novos.classe || "",
      nivel: parseInt(novos.nivel) || 1, retrato: novos.retrato || "", dados: novos, atividadeEm: new Date().toISOString() });
    salvarMeta();
    marcarAutosave("Salvo às " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
  } catch (e) { marcarAutosave("Autosave falhou: " + e.message); }
  finally { autosalvando = false; }
}
function ligarAutosave() {
  const form = $("form-ficha"); if (!form) return;
  form.addEventListener("input", e => {
    if (e.target.id === "busca-magia") {
      const q = e.target.value.toLowerCase();
      document.querySelectorAll(".magia-item").forEach(m => m.style.display = m.dataset.magiaNome.includes(q) ? "" : "none");
      return;
    }
    coletarFormFicha(); atualizarDerivados(); agendarAutosave();
  });
  form.addEventListener("change", () => { coletarFormFicha(); atualizarDerivados(); agendarAutosave(); });
}
function atualizarDerivados() {
  if (!fichaAberta) return;
  const d = fichaAberta.dados, prof = bonusProficiencia(fichaAberta);
  ATRIBUTOS.forEach(([k]) => {
    const m = $("mod-" + k); if (m) m.textContent = mod(d["atributo_" + k]);
    const s = $("salva-" + k); if (s) s.textContent = fmtMod(modNum(d["atributo_" + k]) + (d["salvaguarda_" + k] === "sim" ? prof : 0));
  });
  document.querySelectorAll("[data-pericia-total]").forEach(el => {
    const p = el.dataset.periciaTotal;
    el.textContent = fmtMod(modNum(d["atributo_" + PERICIA_ATRIBUTO[p]]) + (d["pericia_" + p] === "sim" ? prof : 0));
  });
  const pp = $("percepcao-passiva");
  if (pp) pp.textContent = 10 + modNum(d.atributo_sabedoria) + (d["pericia_Perceção"] === "sim" ? prof : 0);
  const faixa = $("faixa-pv");
  if (faixa) faixa.textContent = `${parseInt(d.pv_atual)||0}/${d.pv_maximo||"—"}${parseInt(d.pv_temporario)?` (+${d.pv_temporario})`:""}`;
}
async function exportarFicha(ficha) {
  try { const { linhas } = await lerLinhas(ficha.id, "ficha");
    const dados = { ...(ficha.dados || {}) };
    linhas.forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") dados[l[0]] = l[1]; });
    ficha.dados = dados;
  } catch (e) { /* exporta com o que já está em memória */ }
  const pacote = { tipo: "ficha-rpg-hub", versao: 1, exportadaEm: new Date().toISOString(),
    jogo: (jogoPorId(ficha.jogoId) || {}).nome || "", sistema: (jogoPorId(ficha.jogoId) || {}).sistema || "D&D 5.5",
    ficha: { nome: ficha.nome, raca: ficha.raca, classe: ficha.classe, nivel: ficha.nivel, dados: ficha.dados || {} } };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(pacote, null, 2)], { type: "application/json" }));
  a.download = `ficha-${ficha.nome.toLowerCase().replace(/\s+/g, "-")}.json`; a.click();
  URL.revokeObjectURL(a.href); status("Ficha exportada em JSON.");
}
async function importarArquivo(arquivo) {
  if (!arquivo) return;
  try {
    const pacote = JSON.parse(await arquivo.text());
    const f = pacote.ficha || pacote;
    if (!f || !(f.nome || (f.dados && f.dados.nome_personagem))) throw new Error("Arquivo inválido: não achei uma ficha nesse JSON.");
    if (!jogosAtivos().length) { status("Crie um jogo primeiro para importar a ficha nele."); modalJogo(); return; }
    abrirModal("Importar ficha", `<p><b>${esc(f.nome || f.dados.nome_personagem)}</b> · ${esc([f.raca, f.classe].filter(Boolean).join(" · "))} · Nível ${f.nivel || 1}</p>
      <p class="muted">Sistema identificado: ${esc(pacote.sistema || "D&D 5.5")}${pacote.jogo ? ` · jogo de origem: ${esc(pacote.jogo)}` : ""}</p>
      <div class="campos"><label class="campo largo"><span>Jogo de destino *</span><select name="jogoId" required>${opcoesJogos()}</select></label></div>`,
      async dados => {
        await criarFichaRegistro({ nome: f.nome || f.dados.nome_personagem, jogoId: dados.jogoId,
          classe: f.classe || "", raca: f.raca || "", nivel: f.nivel || 1 }, f.dados || {});
        await recarregar(true);
      }, "Confirmar importação");
  } catch (e) { status("Não consegui importar: " + e.message); }
}
async function excluirIdsEmLote(ids) {
  if (DEMO) { const fora = new Set(ids);
    demoStore.set("fichas", demoStore.get("fichas").filter(x => !fora.has(x.id))); return ids.length; }
  const boundary = "fichas_rpg_" + Date.now();
  const corpo = ids.map((id, i) =>
    `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <item${i}>\r\n\r\n` +
    `PATCH /drive/v3/files/${encodeURIComponent(id)} HTTP/1.1\r\nContent-Type: application/json\r\n\r\n{"trashed":true}\r\n`
  ).join("") + `--${boundary}--\r\n`;
  const r = await fetch("https://www.googleapis.com/batch/drive/v3", { method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": `multipart/mixed; boundary=${boundary}` }, body: corpo });
  const texto = await r.text();
  if (!r.ok) throw new Error("batch do Drive → " + r.status);
  const ok = (texto.match(/HTTP\/1\.1 2\d\d/g) || []).length;
  if (ok < ids.length) throw new Error(`só ${ok} de ${ids.length} fichas foram para a lixeira`);
  return ok;
}
async function excluirSelecionadas() {
  const ids = [...fichasSelecionadas]; if (!ids.length || criando) return;
  const nomes = ids.map(id => (estado.fichas.find(f => f.id === id) || {}).nome).filter(Boolean);
  if (!confirm(`Excluir ${ids.length} ficha(s) de uma vez?${DEMO ? "" : " Elas vão para a lixeira da sua conta Google."}\n\n${nomes.join(", ")}`)) return;
  criando = true; loading("Excluindo fichas…");
  try { const n = await excluirIdsEmLote(ids); ids.forEach(id => fichasSelecionadas.delete(id));
    status(`${n} ficha(s) excluída(s).`); await recarregar(true);
  } catch (e) { status("Não consegui excluir em lote: " + e.message); }
  finally { criando = false; pararLoading(); }
}
async function excluirRegistro(tipo, id) {
  if (DEMO) demoStore.set(tipo + "s", demoStore.get(tipo + "s").filter(x => x.id !== id));
  else await api(`https://www.googleapis.com/drive/v3/files/${id}`, { method: "PATCH", body: JSON.stringify({ trashed: true }) });
}

// ---------- eventos globais do hub ----------
document.addEventListener("click", async e => {
  const alvo = sel => e.target.closest(sel);
  let el;
  if (el = alvo("[data-rolar-dado]")) {
    rolagemQtd = Math.min(100, Math.max(1, parseInt(($("rolag-qtd") || {}).value) || 1));
    rolagemMod = parseInt(($("rolag-mod") || {}).value) || 0;
    coletarFormFicha();
    rolarFormula(`${rolagemQtd}d${el.dataset.rolarDado}${rolagemMod ? fmtMod(rolagemMod) : ""}`,
      `d${el.dataset.rolarDado}`, el.dataset.jogoRolagem);
    return renderConteudo(); }
  if (el = alvo("[data-rolar-formula]")) {
    coletarFormFicha();
    if (rolarFormula(($("rolag-formula") || {}).value, "Rolagem livre", el.dataset.jogoRolagem)) renderConteudo();
    return; }
  if (el = alvo("[data-macro-rolar]")) {
    coletarFormFicha();
    rolarFormula(el.dataset.macroRolar, el.dataset.macroRotulo, el.dataset.jogoRolagem);
    return renderConteudo(); }
  if (alvo("[data-limpar-rolagens]")) { historicoStore.set([]); status("Histórico de rolagens limpo."); return renderConteudo(); }
  if (alvo("[data-nova-macro]")) { coletarFormFicha(); return modalMacro(fichaAberta); }
  if (el = alvo("[data-excluir-macro]")) {
    coletarFormFicha();
    const macros = macrosDaFicha(fichaAberta); const fora = macros.splice(parseInt(el.dataset.excluirMacro), 1)[0];
    fichaAberta.dados.macros = JSON.stringify(macros);
    try { await persistirMacros(fichaAberta); status(`Macro “${fora ? fora.nome : ""}” excluída.`); }
    catch (err) { status("Não consegui excluir a macro: " + err.message); }
    return renderConteudo(); }
  if (el = alvo("[data-link-convite]")) return modalLinkConvite(jogoPorId(el.dataset.linkConvite));
  if (el = alvo("[data-nova-pasta]")) return modalNovaPasta(jogoPorId(el.dataset.novaPasta));
  if (el = alvo("[data-nova-nota]")) { const [jogoId, pasta] = el.dataset.novaNota.split("|");
    return modalNota(jogoPorId(jogoId), null, pasta); }
  if (el = alvo("[data-abrir-nota]")) { const [jogoId, notaId] = el.dataset.abrirNota.split("|");
    const jogo = jogoPorId(jogoId); return modalNota(jogo, (jogo.journal || []).find(n => n.id === notaId)); }
  if (el = alvo("[data-excluir-nota]")) { const [jogoId, notaId] = el.dataset.excluirNota.split("|");
    const jogo = jogoPorId(jogoId); const nota = (jogo.journal || []).find(n => n.id === notaId);
    if (!confirm(`Excluir a nota “${nota ? nota.titulo : ""}” do journal?`)) return;
    jogo.journal = jogo.journal.filter(n => n.id !== notaId); salvarMeta();
    status("Nota excluída do journal."); return renderConteudo(); }
  if (el = alvo("[data-vista]")) { vista = el.dataset.vista; jogoAberto = null; fichaAberta = null;
    filtros.busca = ""; filtros.sistema = ""; filtros.jogo = "";
    document.body.classList.remove("sidebar-aberta"); renderConteudo(); return; }
  if (alvo("[data-novo-jogo]")) return modalJogo();
  if (el = alvo("[data-novo-personagem]")) return modalPersonagem(el.dataset.novoPersonagem || "");
  if (el = alvo("[data-editar-jogo]")) { e.stopPropagation(); return modalJogo(jogoPorId(el.dataset.editarJogo)); }
  if (el = alvo("[data-convidar]")) return modalConvidar(jogoPorId(el.dataset.convidar));
  if (el = alvo("[data-duplicar-ficha]")) { e.stopPropagation(); return modalDuplicar(estado.fichas.find(f => f.id === el.dataset.duplicarFicha)); }
  if (el = alvo("[data-exportar-ficha]")) { e.stopPropagation(); return exportarFicha(estado.fichas.find(f => f.id === el.dataset.exportarFicha)); }
  if (el = alvo("[data-arquivar-jogo]")) { e.stopPropagation(); const j = jogoPorId(el.dataset.arquivarJogo);
    j.arquivado = true; salvarMeta(); status(`Jogo “${j.nome}” arquivado.`); return renderConteudo(); }
  if (el = alvo("[data-arquivar-ficha]")) { e.stopPropagation(); const f = estado.fichas.find(x => x.id === el.dataset.arquivarFicha);
    f.arquivada = true; salvarMeta(); if (fichaAberta && fichaAberta.id === f.id) fichaAberta = null;
    status(`Ficha de ${f.nome} arquivada.`); return renderConteudo(); }
  if (el = alvo("[data-excluir-jogo]")) { e.stopPropagation(); const j = jogoPorId(el.dataset.excluirJogo);
    const qtd = fichasDoJogo(j.id).length;
    if (!confirm(`Excluir o jogo “${j.nome}”${qtd ? ` e suas ${qtd} ficha(s)` : ""}?${DEMO ? "" : " Vai para a lixeira do Google."} Prefira arquivar se quiser voltar atrás.`)) return;
    loading("Excluindo jogo…");
    try { for (const f of fichasDoJogo(j.id)) await excluirRegistro("ficha", f.id);
      await excluirRegistro("jogo", j.id); jogoAberto = null; status("Jogo excluído."); await recarregar();
    } catch (err) { status("Não consegui excluir: " + err.message); } finally { pararLoading(); } return; }
  if (el = alvo("[data-restaurar]")) { const [tipo, id] = el.dataset.restaurar.split(":");
    const item = tipo === "jogo" ? jogoPorId(id) : estado.fichas.find(f => f.id === id);
    if (tipo === "jogo") item.arquivado = false; else item.arquivada = false;
    salvarMeta(); status("Restaurado para a biblioteca."); return renderConteudo(); }
  if (el = alvo("[data-excluir-definitivo]")) { const [tipo, id] = el.dataset.excluirDefinitivo.split(":");
    const item = tipo === "jogo" ? jogoPorId(id) : estado.fichas.find(f => f.id === id);
    if (!confirm(`Excluir definitivamente “${item.nome}”?${DEMO ? "" : " Vai para a lixeira do Google."}`)) return;
    loading("Excluindo…");
    try { await excluirRegistro(tipo, id); status("Excluído."); await recarregar(); }
    catch (err) { status("Não consegui excluir: " + err.message); } finally { pararLoading(); } return; }
  if (el = alvo("[data-aceitar-convite]")) { const c = estado.convites.find(x => x.id === el.dataset.aceitarConvite);
    estado.convites = estado.convites.filter(x => x.id !== c.id);
        estado.compartilhados.unshift({ id: c.jogoIdConvite || uid("compartilhado"), nome: c.jogoNome, sistema: c.sistema, edicao: "",
      descricao: "", capa: "", visibilidade: "compartilhado", papel: c.papel || "Jogador", participantes: 2, atividadeEm: new Date().toISOString() });
    salvarMeta(); status(`Você entrou em “${c.jogoNome}”. Crie ou duplique sua ficha para esse jogo.`); return renderConteudo(); }
  if (el = alvo("[data-recusar-convite]")) { estado.convites = estado.convites.filter(x => x.id !== el.dataset.recusarConvite);
    salvarMeta(); status("Convite recusado."); return renderConteudo(); }
  if (el = alvo("[data-pv-delta]")) { coletarFormFicha();
    const d = fichaAberta.dados, max = parseInt(d.pv_maximo) || Infinity;
    d.pv_atual = Math.max(0, Math.min(max, (parseInt(d.pv_atual) || 0) + parseInt(el.dataset.pvDelta)));
    agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-alternar-inspiracao]")) { coletarFormFicha();
    fichaAberta.dados.inspiracao = fichaAberta.dados.inspiracao === "sim" ? "" : "sim";
    agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-descanso-curto]")) { coletarFormFicha();
    status("Descanso curto: gaste dados de vida e ajuste os PV na ficha."); agendarAutosave(); return; }
  if (alvo("[data-descanso-longo]")) { coletarFormFicha(); const d = fichaAberta.dados;
    if (d.pv_maximo) d.pv_atual = d.pv_maximo;
    d.pv_temporario = 0; d.morte_sucessos = 0; d.morte_falhas = 0;
    const espacos = espacosLista(d); espacos.forEach(e => e.usados = 0);
    d.espacos_json = JSON.stringify(espacos);
    const totalDados = parseInt(String(d.dado_vida || "").match(/^(\d+)/)?.[1]) || parseInt(d.nivel) || 1;
    d.dados_vida_usados = Math.max(0, (parseInt(d.dados_vida_usados) || 0) - Math.max(1, Math.floor(totalDados / 2)));
    status("Descanso longo: PV e espaços de magia restaurados."); agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-adicionar-ataque]")) { coletarFormFicha();
    const a = ataquesLista(fichaAberta.dados); a.push({ nome: "", bonus: "", dano: "", tipo: "" });
    fichaAberta.dados.ataques_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-remover-ataque]")) { coletarFormFicha();
    const a = ataquesLista(fichaAberta.dados); a.splice(parseInt(el.dataset.removerAtaque), 1);
    fichaAberta.dados.ataques_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-adicionar-item]")) { coletarFormFicha();
    const a = itensLista(fichaAberta.dados); a.push({ nome: "", qtd: 1, peso: "" });
    fichaAberta.dados.itens_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-remover-item]")) { coletarFormFicha();
    const a = itensLista(fichaAberta.dados); a.splice(parseInt(el.dataset.removerItem), 1);
    fichaAberta.dados.itens_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-adicionar-magia]")) { coletarFormFicha(); const d = fichaAberta.dados;
    const nome = el.dataset.adicionarMagia;
    const atuais = String(d.magias_preparadas || "").split("\n").map(s => s.trim()).filter(Boolean);
    if (!atuais.includes(nome)) atuais.push(nome);
    d.magias_preparadas = atuais.join("\n");
    status(`“${nome}” entrou nas magias preparadas.`); agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-pendencia]")) { coletarFormFicha();
    const [aba, campoP] = el.dataset.pendencia.split(":");
    abaFicha = aba; renderConteudo();
    const alvoCampo = campoP && document.querySelector(`[name="${campoP}"]`);
    if (alvoCampo) { alvoCampo.scrollIntoView({ behavior: "smooth", block: "center" }); alvoCampo.focus(); }
    return; }
  if (el = alvo("[data-aba]")) { // preserva o que foi digitado na aba atual
    coletarFormFicha();
    abaFicha = el.dataset.aba; return renderConteudo(); }
  if (alvo("[data-voltar-jogos]")) { jogoAberto = null; vista = "jogos"; return renderConteudo(); }
  if (el = alvo("[data-selecionar-ficha]")) return;
  if (el = alvo("[data-abrir-ficha]")) return abrirFicha(el.dataset.abrirFicha);
  if (el = alvo("[data-abrir-jogo]")) { const j = jogoPorId(el.dataset.abrirJogo);
    if (j) { jogoAberto = j; fichaAberta = null; renderConteudo(); window.scrollTo({ top: 0 }); } return; }
});
document.addEventListener("change", e => {
  const caixa = e.target.closest("[data-selecionar-ficha]"); if (!caixa) return;
  if (caixa.checked) fichasSelecionadas.add(caixa.dataset.selecionarFicha); else fichasSelecionadas.delete(caixa.dataset.selecionarFicha);
  atualizarSelecao();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") fecharModal();
  if (e.key === "Enter" && e.target.matches && e.target.matches("[data-abrir-jogo],[data-abrir-ficha]")) e.target.click();
});

// ---------- entrada / login (padrão existente) ----------
async function mostrarApp() {
  $("modal-login").classList.add("hidden");
  $("gate").classList.add("hidden");
  const nav = $("nav-landing"); if (nav) nav.classList.add("hidden");
  const topo = $("topo-landing"); if (topo) topo.classList.add("hidden");
  const video = document.querySelector(".hero-video"); if (video) video.pause();
  $("app").classList.remove("hidden");
  window.scrollTo({ top: 0 });
  loading("Rolando os dados…");
  try { await carregarEstado(); processarConviteLink(); renderConteudo(); }
  catch (e) { status("Não consegui carregar sua biblioteca: " + e.message); }
  finally { pararLoading(); }
}
$("sair").onclick = () => {
  localStorage.removeItem("fichas_google_autorizado");
  if (renovacaoTimer) clearTimeout(renovacaoTimer);
  if (token && window.google) google.accounts.oauth2.revoke(token);
  token = null; location.href = location.pathname;
};
$("alternar-sidebar").onclick = () => document.body.classList.toggle("sidebar-recolhida");
$("abrir-sidebar").onclick = () => document.body.classList.toggle("sidebar-aberta");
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
        } else if (!token) $("gate-msg").textContent = "Não consegui reconectar automaticamente. Toque em Entrar com Google.";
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
