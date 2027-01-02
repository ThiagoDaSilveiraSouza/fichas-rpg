// RPG HUB — jogos como pastas; fichas dentro de jogos ou soltas como arquivos.
// Dados: demo em localStorage; logado, jogos/fichas são planilhas na conta
// Google do usuário (drive.file + spreadsheets). Metadados do hub (vínculo
// ficha→jogo, arquivado, participantes, convites) ficam em overlay local
// e, quando possível, também nas linhas campo/valor da planilha.
const DEMO = new URLSearchParams(location.search).has("demo");
const SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets";
const SISTEMA = "dnd55";
const SISTEMAS_CATALOGO = [
  { id: "dnd55", nome: "D&D 5.5", sigla: "D&D", descricao: "Dungeons & Dragons, Livro do Jogador 2024" },
];
const SISTEMAS = SISTEMAS_CATALOGO.map(s => s.nome);
// Fonte de cada conteúdo do catálogo: hoje Livro do Jogador; talentos de
// outros livros mantêm a fonte real. A ficha escolhe fontes permitidas.
const FONTE_LIVRO_JOGADOR = "Livro do Jogador";
const FONTES_CONHECIDAS = [FONTE_LIVRO_JOGADOR, "Guia de Xanathar para Todas as Coisas",
  "Caldeirão de Tasha para Tudo", "Meus conteúdos"];
const ESPECIES_CATALOGO = [
  { nome: "Aasimar", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Anão", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Draconato", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Elfo", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Gnomo", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Golias", deslocamento: 10.5, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Humano", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Orc", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Pequenino (Halfling)", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Tiferino (Tiefling)", deslocamento: 9, fonte: FONTE_LIVRO_JOGADOR },
];
const ESPECIES_DND55 = ESPECIES_CATALOGO.map(e => e.nome);
const especieCatalogo = nome => ESPECIES_CATALOGO.find(e => e.nome === nome) ||
  ESPECIES_CATALOGO.find(e => nome && (e.nome.startsWith(nome) || nome.startsWith(e.nome.split(" ")[0])));
const CLASSES_CATALOGO = ["Bárbaro","Bardo","Bruxo","Clérigo","Druida","Feiticeiro","Guerreiro",
  "Ladino","Mago","Monge","Paladino","Patrulheiro"].map(nome => ({ nome, fonte: FONTE_LIVRO_JOGADOR }));
const fonteDaClasse = nome => (CLASSES_CATALOGO.find(c => c.nome === nome) || {}).fonte || FONTE_LIVRO_JOGADOR;
const sistemaPorId = id => SISTEMAS_CATALOGO.find(s => s.id === id) || SISTEMAS_CATALOGO[0];
const sistemaIdDe = v => { const c = SISTEMAS_CATALOGO.find(s => s.id === v || s.nome === v); return c ? c.id : "dnd55"; };
const nomeSistema = v => sistemaPorId(sistemaIdDe(v)).nome;
function fontesPermitidasFicha(f) {
  const cfg = f ? configFicha(f) : null;
  return cfg && Array.isArray(cfg.fontesPermitidas) ? cfg.fontesPermitidas : [...FONTES_CONHECIDAS];
}
const fontePermitida = (f, fonte) => !f || fontesPermitidasFicha(f).includes(fonte || FONTE_LIVRO_JOGADOR);
function opcoesEspecies(sel, f) {
  const permitidas = ESPECIES_CATALOGO.filter(e => fontePermitida(f, e.fonte)).map(e => e.nome);
  const lista = sel && !permitidas.includes(sel) ? [sel, ...permitidas] : permitidas;
  return `<option value="">Selecione a espécie</option>` + lista.map(e =>
    `<option value="${esc(e)}"${e === sel ? " selected" : ""}>${esc(e)}</option>`).join("");
}
const CLASSES_FALLBACK = ["Bárbaro","Bardo","Bruxo","Clérigo","Druida","Feiticeiro","Guerreiro","Ladino","Mago","Monge","Paladino","Patrulheiro"];
const ATRIBUTOS = [["forca","Força"],["destreza","Destreza"],["constituicao","Constituição"],["inteligencia","Inteligência"],["sabedoria","Sabedoria"],["carisma","Carisma"]];
const PERICIAS = ["Acrobacia","Adestrar Animais","Arcanismo","Atletismo","Atuação","Enganação","Furtividade","História","Intimidação","Intuição","Investigação","Medicina","Natureza","Percepção","Persuasão","Prestidigitação","Religião","Sobrevivência"];
let token = null, tokenClient = null, criando = false, renovacaoTimer = null;
let estado = { jogos: [], fichas: [], convites: [], compartilhados: [] };
let vista = "geral", jogoAberto = null, fichaAberta = null, abaFicha = "ficha", modoLista = false;
const filtros = { busca: "", sistema: "", ordem: "recentes", jogo: "" };
// preferencias do explorador (ordenacao + icones/lista) salvas no navegador
function normalizarOrdem(o) {
  return { atividade: "recentes", nome: "nome-az" }[o] ||
    (["recentes","antigos","nome-az","nome-za","sistema","nivel"].includes(o) ? o : "recentes");
}
function salvarPrefsExplorador() {
  try { localStorage.setItem("rpg-hub-prefs-explorador",
    JSON.stringify({ ordem: filtros.ordem, visao: modoLista ? "lista" : "icones" })); } catch (e) {}
}
try {
  const prefs = JSON.parse(localStorage.getItem("rpg-hub-prefs-explorador") || "{}");
  filtros.ordem = normalizarOrdem(prefs.ordem);
  modoLista = prefs.visao === "lista";
} catch (e) {}
let focoExplorador = null; // {tipo,id} item focado pelas setas (padrao Windows)
let areaTransferencia = null; // {modo:"copiar"|"recortar", jogos:[ids], fichas:[ids]}
const pilhaDesfazer = []; // Ctrl+Z: {descricao, desfazer|null} (null = nao desfaz)
const fichasSelecionadas = new Set();
const jogosSelecionados = new Set(); // selecao separada por tipo (jogos x fichas)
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
  estado.jogos.forEach(j => meta.jogos[j.id] = { sistema: nomeSistema(j.sistemaId || j.sistema), sistemaId: sistemaIdDe(j.sistemaId || j.sistema), edicao: j.edicao, descricao: j.descricao, capa: j.capa,
    visibilidade: j.visibilidade, arquivado: !!j.arquivado, participantes: j.participantes || [], atividadeEm: j.atividadeEm,
    journal: j.journal || [], pastasJournal: j.pastasJournal || [],
    cenas: j.cenas || [], cenaAtualId: j.cenaAtualId || "", mesa: j.mesa || {}, tabelas: j.tabelas || [] });
  estado.fichas.forEach(f => meta.fichas[f.id] = { jogoId: f.jogoId || "", sistema: sistemaIdDe(f.sistema), raca: f.raca, classe: f.classe, nivel: f.nivel,
    retrato: f.retrato, arquivada: !!f.arquivada, origemId: f.origemId || "", atividadeEm: f.atividadeEm });
  metaStore.set(meta);
}
async function carregarEstado() {
  const [fichasBrutas, jogosBrutos] = await Promise.all([listar("ficha"), listar("jogo")]);
  const meta = metaStore.get();
  estado.jogos = jogosBrutos.map(j => { const m = (meta.jogos || {})[j.id] || {};
    const sistemaId = sistemaIdDe(m.sistemaId || m.sistema);
    return { id: j.id, nome: j.nome, edicao: "", descricao: "", capa: "",
    visibilidade: "privado", arquivado: false, participantes: [], atividadeEm: j.modificadoEm || "", journal: [], pastasJournal: [], ...m,
    sistemaId, sistema: nomeSistema(sistemaId) }; });
  estado.fichas = fichasBrutas.map(f => {
    const dados = {};
    (f.linhas || []).forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") dados[l[0]] = l[1]; });
    const m = (meta.fichas || {})[f.id] || {};
    return { id: f.id, nome: dados.nome_personagem || f.nome, raca: dados.raca || "",
      classe: dados.classe || "", nivel: parseInt(dados.nivel) || 1, retrato: dados.retrato || "", arquivada: false,
      origemId: dados.origem_id || "", atividadeEm: f.modificadoEm || "", dados, ...m,
      jogoId: m.jogoId !== undefined ? m.jogoId : (dados.jogo_id || ""),
      sistema: sistemaIdDe(m.sistema || dados.sistema) };
  });
  estado.convites = meta.convites || [];
  estado.compartilhados = meta.compartilhados || [];
  if (DEMO && !estado.jogos.length && !localStorage.getItem("rpg-hub-semeado")) semearDemo();
  // Ficha sem jogo é arquivo solto na biblioteca; não migrar órfãs.
  await carregarCatalogo(estado.fichas);
}
function semearDemo() {
  localStorage.setItem("rpg-hub-semeado", "1");
  const jogo = { id: uid("demo-jogo"), nome: "A Maldição de Strahd", sistema: "D&D 5.5", sistemaId: "dnd55", edicao: "2024",
    descricao: "Campanha de terror gótico em Baróvia.", capa: "", visibilidade: "privado", arquivado: false,
    participantes: [{ nome: "Você", email: "", papel: "Proprietário" }], atividadeEm: new Date().toISOString(),
    pastasJournal: [], journal: [
      { id: uid("nota"), pasta: "NPCs", titulo: "Strahd von Zarovich", conteudo: "O senhor de Baróvia. Nunca aparece sem um convite… ou sem um motivo.", em: new Date().toISOString() },
      { id: uid("nota"), pasta: "Locais", titulo: "Vila de Baróvia", conteudo: "Casas vazias, névoa constante e a mansão do burgomestre.", em: new Date().toISOString() } ] };
  const ficha = { id: uid("demo-ficha"), nome: "Endrik", jogoId: jogo.id, sistema: "dnd55", raca: "Humano", classe: "Bardo", nivel: 5,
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
const fichasAtivas = () => estado.fichas.filter(f => !f.arquivada && (!f.jogoId || (jogoPorId(f.jogoId) && !jogoPorId(f.jogoId).arquivado)));

// ---------- catálogo de classes ----------
let classesAtuais = CLASSES_FALLBACK;
function opcoesClasses(sel, f) {
  const permitidas = classesAtuais.filter(c => fontePermitida(f, fonteDaClasse(c)));
  const lista = sel && !permitidas.includes(sel) ? [sel, ...permitidas] : permitidas;
  return lista.map(c => `<option value="${esc(c)}"${c === sel ? " selected" : ""}>${esc(c)}</option>`).join("");
}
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
function iconePasta(j) {
  const sis = sistemaPorId(sistemaIdDe(j.sistemaId || j.sistema));
  const capa = j.capa ? `<img class="exp-pasta-capa" src="${esc(j.capa)}" alt="">` : "";
  return `<span class="exp-icone exp-icone-pasta" aria-hidden="true">
    <svg viewBox="0 0 120 96" role="img" aria-label="Pasta">
      <defs>
        <linearGradient id="pasta-fundo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#8a5a1d"/><stop offset="1" stop-color="#6e4513"/>
        </linearGradient>
        <linearGradient id="pasta-frente" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#e0a83e"/><stop offset=".55" stop-color="#c98f27"/><stop offset="1" stop-color="#a96f16"/>
        </linearGradient>
      </defs>
      <path d="M6 22a6 6 0 0 1 6-6h30l10 12h56a6 6 0 0 1 6 6v8H6z" fill="url(#pasta-fundo)"/>
      <path d="M4 38a6 6 0 0 1 6-6h100a6 6 0 0 1 6 6v42a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8z" fill="url(#pasta-frente)"/>
      <path d="M4 44h112" stroke="rgba(255,235,190,.45)" stroke-width="2"/>
    </svg>
    ${capa}
    <span class="exp-marca-agua">${esc(sis.sigla)}</span>
    <span class="exp-selo" title="Sistema: ${esc(sis.nome)}">${esc(sis.sigla)}</span>
  </span>`;
}
function iconeArquivo(f) {
  const sis = sistemaPorId(sistemaIdDe(f.sistema));
  const dentro = f.retrato
    ? `<img class="exp-arquivo-retrato" src="${esc(f.retrato)}" alt="">`
    : `<span class="exp-arquivo-inicial">${esc((f.nome || "?").trim().charAt(0).toUpperCase())}</span>`;
  return `<span class="exp-icone exp-icone-arquivo" aria-hidden="true">
    <svg viewBox="0 0 84 104" role="img" aria-label="Arquivo">
      <defs>
        <linearGradient id="folha" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#f4ead2"/><stop offset="1" stop-color="#d9c9a3"/>
        </linearGradient>
      </defs>
      <path d="M14 4h38l20 20v70a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6V10a6 6 0 0 1 6-6z" fill="url(#folha)"/>
      <path d="M52 4v18a2 2 0 0 0 2 2h18z" fill="#b7a37c"/>
      <path d="M52 4l20 20H54a2 2 0 0 1-2-2z" fill="#cbb98f"/>
    </svg>
    ${dentro}
    <span class="exp-arquivo-linhas" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="exp-selo exp-selo-arquivo" title="Sistema: ${esc(sis.nome)}">${esc(sis.sigla)}</span>
  </span>`;
}
function menuExplorador(nome, tipo, id) {
  return `<button type="button" class="exp-menu-btn" data-menu-explorador="${tipo}:${esc(id)}" aria-haspopup="menu" aria-label="Ações de ${esc(nome)}">⋯</button>`;
}
function cardJogo(j, compartilhado, comSelecao) {
  const qtd = compartilhado ? (j.participantes || 1) : fichasDoJogo(j.id).length;
  const sis = sistemaPorId(sistemaIdDe(j.sistemaId || j.sistema));
  return `<article class="exp-item exp-pasta${jogosSelecionados.has(j.id) ? " exp-selecionado" : ""}${classeItemWindows("jogo", j.id)}" data-abrir-jogo="${esc(j.id)}" data-ctx-tipo="${compartilhado ? "compartilhado" : "jogo"}" data-ctx-id="${esc(j.id)}"${compartilhado ? "" : ` data-soltar-jogo="${esc(j.id)}"`} tabindex="0" role="button" aria-label="Abrir jogo ${esc(j.nome)}" title="${esc(j.nome)} — botão direito para opções${compartilhado ? "" : ", solte uma ficha aqui para mover"}">
    ${comSelecao && !compartilhado ? `<label class="exp-selecionar" title="Selecionar jogo"><input type="checkbox" data-selecionar-jogo="${esc(j.id)}"${jogosSelecionados.has(j.id) ? " checked" : ""} aria-label="Selecionar jogo ${esc(j.nome)}"></label>` : ""}
    ${compartilhado ? "" : menuExplorador(j.nome, "jogo", j.id)}
    ${iconePasta(j)}
    <div class="exp-nome">${esc(j.nome)}</div>
    <div class="exp-meta">${esc(sis.nome)} · ${compartilhado ? `${qtd} participante(s)` : `${qtd} personagem(ns)`}</div>
    <div class="exp-meta exp-data">${fmtData(j.atividadeEm)}</div>
    ${compartilhado ? `<div class="exp-meta">Compartilhado · ${esc(j.papel || "Jogador")}</div>` : ""}
  </article>`;
}
function cardFicha(f, comSelecao) {
  const j = jogoPorId(f.jogoId);
  return `<article class="exp-item exp-arquivo${fichasSelecionadas.has(f.id) ? " exp-selecionado" : ""}${classeItemWindows("ficha", f.id)}" data-abrir-ficha="${esc(f.id)}" data-ctx-tipo="ficha" data-ctx-id="${esc(f.id)}" draggable="true" tabindex="0" role="button" aria-label="Abrir ficha de ${esc(f.nome)}" title="${esc(f.nome)} — arraste para uma pasta ou use o botão direito">
    ${comSelecao ? `<label class="exp-selecionar" title="Selecionar ficha"><input type="checkbox" data-selecionar-ficha="${esc(f.id)}"${fichasSelecionadas.has(f.id) ? " checked" : ""} aria-label="Selecionar ${esc(f.nome)}"></label>` : ""}
    ${menuExplorador(f.nome, "ficha", f.id)}
    ${iconeArquivo(f)}
    <div class="exp-nome">${esc(f.nome)}${f.origemId ? ' <span class="selo" title="Duplicada de outra ficha">cópia</span>' : ""}</div>
    <div class="exp-meta">${esc([f.raca, f.classe].filter(Boolean).join(" · ") || "—")} · Nível ${f.nivel || 1}</div>
    <div class="exp-meta">${j ? esc(j.nome) : "Sem jogo"}</div>
    <div class="exp-meta exp-sistema">${esc(nomeSistema(f.sistema))}</div>
    <div class="exp-meta exp-data">${fmtData(f.atividadeEm)}</div>
  </article>`;
}
const vazio = (titulo, texto, acao) => `<div class="vazio"><div class="vazio-icone">${icone("dado")}</div><h3>${titulo}</h3><p>${texto}</p>${acao || ""}</div>`;
function barraFiltros(comJogo) {
  return `<div class="filtros">
    <input type="search" id="f-busca" placeholder="Buscar por nome…" value="${esc(filtros.busca)}" aria-label="Buscar por nome">
    <select id="f-sistema" aria-label="Filtrar por sistema"><option value="">Todos os sistemas</option>
      ${SISTEMAS.map(s => `<option${filtros.sistema === s ? " selected" : ""}>${s}</option>`).join("")}</select>
    ${comJogo ? `<select id="f-jogo" aria-label="Filtrar por jogo"><option value="">Todos os jogos</option>
      ${jogosAtivos().map(j => `<option value="${esc(j.id)}"${filtros.jogo === j.id ? " selected" : ""}>${esc(j.nome)}</option>`).join("")}</select>` : ""}
    <select id="f-ordem" aria-label="Ordenar">${opcoesOrdem()}</select>
    ${controlesVisao()}</div>`;
}
function opcoesOrdem() {
  const ops = [["recentes","Mais recentes"],["antigos","Mais antigos"],["nome-az","Nome (A–Z)"],
    ["nome-za","Nome (Z–A)"],["sistema","Sistema"],["nivel","Nível"]];
  return ops.map(([v, r]) => `<option value="${v}"${filtros.ordem === v ? " selected" : ""}>${r}</option>`).join("");
}
function controlesVisao() {
  return `<span class="controles-visao" role="group" aria-label="Modo de exibição">
    <button type="button" data-visao-explorador="icones" aria-pressed="${!modoLista}" title="Ver em ícones">▦ Ícones</button>
    <button type="button" data-visao-explorador="lista" aria-pressed="${modoLista}" title="Ver em lista">☰ Lista</button></span>`;
}
function controlesExplorador() {
  return `<div class="filtros filtros-compactos">
    <select id="f-ordem" aria-label="Ordenar">${opcoesOrdem()}</select>${controlesVisao()}</div>`;
}
const classeGrade = () => "grade grade-explorador" + (modoLista ? " grade-lista" : "");
function classeItemWindows(tipo, id) {
  let c = "";
  if (focoExplorador && focoExplorador.tipo === tipo && focoExplorador.id === id) c += " exp-focado";
  if (areaTransferencia && areaTransferencia.modo === "recortar" &&
      (tipo === "jogo" ? areaTransferencia.jogos : areaTransferencia.fichas).includes(id)) c += " exp-recortado";
  return c;
}
function comparadorOrdem(ehFicha) {
  const sistemaDe = i => nomeSistema(ehFicha ? ((jogoPorId(i.jogoId) || {}).sistemaId || i.sistema) : (i.sistemaId || i.sistema));
  const dataDe = i => String(i.atividadeEm || "");
  switch (filtros.ordem) {
    case "nome-az": return (a, b) => a.nome.localeCompare(b.nome, "pt-BR");
    case "nome-za": return (a, b) => b.nome.localeCompare(a.nome, "pt-BR");
    case "antigos": return (a, b) => dataDe(a).localeCompare(dataDe(b)) || a.nome.localeCompare(b.nome, "pt-BR");
    case "sistema": return (a, b) => sistemaDe(a).localeCompare(sistemaDe(b), "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR");
    case "nivel": return (a, b) => (b.nivel || 0) - (a.nivel || 0) || a.nome.localeCompare(b.nome, "pt-BR");
    default: return (a, b) => dataDe(b).localeCompare(dataDe(a)) || a.nome.localeCompare(b.nome, "pt-BR");
  }
}
function aplicarFiltros(itens, ehFicha) {
  let out = itens.filter(i => (!filtros.busca || i.nome.toLowerCase().includes(filtros.busca.toLowerCase()))
    && (!filtros.sistema || nomeSistema(ehFicha ? ((jogoPorId(i.jogoId) || {}).sistemaId || i.sistema) : (i.sistemaId || i.sistema)) === filtros.sistema)
    && (!ehFicha || !filtros.jogo || i.jogoId === filtros.jogo));
  out.sort(comparadorOrdem(ehFicha));
  return out;
}
function ligarFiltros() {
  const b = $("f-busca"); if (b) b.oninput = () => { filtros.busca = b.value; renderConteudo(true); };
  const s = $("f-sistema"); if (s) s.onchange = () => { filtros.sistema = s.value; renderConteudo(); };
  const j = $("f-jogo"); if (j) j.onchange = () => { filtros.jogo = j.value; renderConteudo(); };
  const o = $("f-ordem"); if (o) o.onchange = () => { filtros.ordem = normalizarOrdem(o.value);
    salvarPrefsExplorador(); renderConteudo(); };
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
  let resultados = Array.from({ length: p.qtd }, () => 1 + Math.floor(Math.random() * p.faces));
  let vantagem = "";
  if (p.qtd === 1 && p.faces === 20 && modoRolagem !== "normal") {
    const outro = 1 + Math.floor(Math.random() * 20);
    vantagem = modoRolagem;
    resultados = [resultados[0], outro];
  }
  const base = vantagem === "vantagem" ? Math.max(...resultados)
    : vantagem === "desvantagem" ? Math.min(...resultados)
    : resultados.reduce((a, b) => a + b, 0);
  const total = base + p.modificador;
  const entrada = { id: uid("rolagem"), rotulo: rotulo || "Rolagem", formula: p.texto, resultados,
    modificador: p.modificador, total, jogoId: jogoId || "", em: new Date().toISOString(),
    vantagem, critico: p.faces === 20 && p.qtd === 1 ? (base === 20 ? "acerto" : base === 1 ? "falha" : "") : "" };
  historicoStore.set([entrada, ...historicoStore.get()]);
  status(`${entrada.rotulo}${vantagem ? " (" + vantagem + ")" : ""}: ${p.texto} → [${resultados.join(", ")}]${p.modificador ? (p.modificador > 0 ? " +" + p.modificador : " " + p.modificador) : ""} = ${total}${entrada.critico === "acerto" ? " · CRÍTICO!" : entrada.critico === "falha" ? " · falha crítica" : ""}`);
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
  const nivel = Math.min(20, Math.max(1, parseInt(d.nivel) || f.nivel || 1));
  const manual = jsonSeguro(d.auto_manual_json, {});
  if (manual.bonus_proficiencia && parseInt(d.bonus_proficiencia)) return parseInt(d.bonus_proficiencia);
  return 2 + Math.floor((nivel - 1) / 4);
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
  const pericias = PERICIAS.filter(p => bonusPericia(d, p, prof) > 0);
  const botao = (rotulo, formula) => `<button type="button" class="btn btn-mini macro-btn" data-macro-rolar="${esc(formula)}"
    data-macro-rotulo="${esc(f.nome + " · " + rotulo)}" data-jogo-rolagem="${esc(f.jogoId)}">${esc(rotulo)} <span class="muted">${esc(formula)}</span></button>`;
  return `<section class="mesa-painel" aria-label="Macros rápidas">
    <div class="hub-topo"><h2 class="hub-h2">⚡ Macros rápidas</h2>
      <button type="button" class="btn btn-mini" data-nova-macro>+ Nova macro</button></div>
    <div class="macros">
      ${botao("Iniciativa", `1d20${fmtMod(ini)}`)}
      ${botao("Ataque", `1d20${fmtMod(bonusAtaque)}`)}
      ${dano ? botao("Dano", dano[1].replace(/\s/g, "")) : ""}
      ${pericias.map(p => botao(p, `1d20${fmtMod(modNum(d["atributo_" + PERICIA_ATRIBUTO[p]]) + bonusPericia(d, p, prof))}`)).join("")}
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
  // circulos de pericia: Prof./Esp./1/2 sao checkboxes somaveis
  // independentes, cada um grava a sua flag
  form.querySelectorAll("[data-pericia-flag]").forEach(c => {
    const [p, tipo] = c.dataset.periciaFlag.split(":");
    definirFlagPericia(fichaAberta.dados, p, tipo, c.checked);
  });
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
  // configuracoes da ficha (aba Configuracoes / seletor de metodo)
  const cfg = configFicha(fichaAberta);
  let cfgMudou = false;
  form.querySelectorAll("[data-cfg]").forEach(inp => {
    const k = inp.dataset.cfg;
    const v = inp.type === "checkbox" ? inp.checked : inp.value;
    if (cfg[k] !== v) { cfg[k] = v; cfgMudou = true; }
    delete fichaAberta.dados["cfg_" + k];
  });
  const caixasFonte = form.querySelectorAll("[data-fonte-permitida]");
  if (caixasFonte.length) {
    const fontes = [...caixasFonte].filter(c => c.checked).map(c => c.dataset.fontePermitida);
    if (JSON.stringify(cfg.fontesPermitidas || FONTES_CONHECIDAS) !== JSON.stringify(fontes)) {
      cfg.fontesPermitidas = fontes; cfgMudou = true;
    }
    caixasFonte.forEach(c => delete fichaAberta.dados[c.name]);
  }
  if (cfgMudou) fichaAberta.dados.config_json = JSON.stringify(cfg);
  const linhasClasse = form.querySelectorAll("[data-classe-linha]");
  if (linhasClasse.length) {
    const classes = [];
    linhasClasse.forEach(linha => {
      const classe = linha.querySelector("[data-classe-nome]").value;
      const nivel = Math.min(20, Math.max(1, parseInt(linha.querySelector("[data-classe-nivel]").value) || 1));
      if (classe) classes.push({ classe, nivel, dado: DADO_VIDA_CLASSE[classe] || 8 });
    });
    if (classes.length) fichaAberta.dados.classes_json = JSON.stringify(classes);
  }
}

// ---------- telas ----------
function telaGeral() {
  const jogos = aplicarFiltros(jogosAtivos());
  const soltas = aplicarFiltros(fichasAtivas().filter(f => !f.jogoId), true);
  const recentes = [...fichasAtivas()]
    .sort((a, b) => String(b.atividadeEm || "").localeCompare(String(a.atividadeEm || ""))).slice(0, 4);
  // pastas antes dos arquivos, cada grupo na ordenacao escolhida
  const itens = [...jogos.map(j => ({ tipo: "jogo", item: j })),
                 ...soltas.map(f => ({ tipo: "ficha", item: f }))];
  return `<header class="hub-topo"><div><h1>Minha biblioteca</h1><p class="muted">Jogos são pastas; fichas sem jogo são arquivos soltos. O selo na pasta mostra o sistema.</p></div>
    <div class="hub-acoes"><button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button>
    <button type="button" class="btn" data-novo-personagem>+ Criar personagem</button></div></header>
    <section class="indicadores">
      <div class="indicador"><b>${jogosAtivos().length}</b><span>jogos (pastas)</span></div>
      <div class="indicador"><b>${fichasAtivas().length}</b><span>personagens</span></div>
      <div class="indicador"><b>${soltas.length}</b><span>fichas sem jogo</span></div>
      <div class="indicador"><b>${estado.convites.length}</b><span>convites pendentes</span></div></section>
    ${estado.convites.length ? `<section><h2 class="hub-h2">Convites pendentes</h2><div class="lista-convites">
      ${estado.convites.map(c => `<div class="convite"><div><b>${esc(c.jogoNome)}</b><p class="muted">${esc(c.sistema || "")} · convite de ${esc(c.de || "")} · ${esc(c.papel || "Jogador")}</p></div>
        <div><button type="button" class="btn-primario" data-aceitar-convite="${esc(c.id)}">Aceitar</button>
        <button type="button" class="btn" data-recusar-convite="${esc(c.id)}">Recusar</button></div></div>`).join("")}</div></section>` : ""}
    <section><h2 class="hub-h2">Pastas e arquivos</h2>
      ${controlesExplorador()}
      ${jogos.length ? `<div class="selecao-barra"><label><input type="checkbox" id="selecionar-todos-jogos"> Selecionar todos os jogos</label>
        <span class="muted" id="selecao-jogos-contagem"></span><span class="dica-caixa-selecao">Ctrl+A seleciona tudo · F2 renomeia · Ctrl+C/X/V copia/recorta/cola · Ctrl+Z desfaz · Delete arquiva · Shift+Delete exclui · setas navegam, Enter abre.</span></div>` : ""}
      <div class="zona-sem-jogo" data-soltar-sem-jogo aria-hidden="true">📄 Solte aqui para deixar a ficha sem jogo</div>
      ${itens.length ? `<div class="${classeGrade()}">${itens.map(x => x.tipo === "jogo" ? cardJogo(x.item, false, true) : cardFicha(x.item)).join("")}</div>`
        : vazio("Biblioteca vazia", "Crie um jogo (pasta) escolhendo o sistema, ou um personagem solto.", '<button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button>')}</section>
    <section><h2 class="hub-h2">Personagens recentes</h2>
      ${recentes.length ? `<div class="${classeGrade()}">${recentes.map(f => cardFicha(f)).join("")}</div>`
        : vazio("Nenhum personagem ainda", "Crie um personagem dentro de um jogo ou como arquivo solto.", '<button type="button" class="btn-primario" data-novo-personagem>+ Criar personagem</button>')}</section>`;
}
function telaJogos() {
  const jogos = aplicarFiltros(jogosAtivos());
  return `<header class="hub-topo"><div><h1>Meus jogos</h1><p class="muted">Cada jogo é um diretório de personagens.</p></div>
    <div class="hub-acoes"><button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button></div></header>
    ${barraFiltros(false)}
    <div class="selecao-barra"><label><input type="checkbox" id="selecionar-todos-jogos"> Selecionar todos os jogos</label>
      <button type="button" id="arquivar-jogos-selecionados" disabled>Arquivar selecionados</button>
      <button type="button" id="excluir-jogos-selecionados" disabled>Excluir selecionados</button>
      <span class="muted" id="selecao-jogos-contagem"></span><span class="dica-caixa-selecao">Ctrl+A seleciona tudo · F2 renomeia · Ctrl+C/X/V copia/recorta/cola · Ctrl+Z desfaz · Delete arquiva · Shift+Delete exclui · setas navegam, Enter abre.</span></div>
    ${jogos.length ? `<div class="${classeGrade()}">${jogos.map(j => cardJogo(j, false, true)).join("")}</div>`
      : vazio("Nenhum jogo encontrado", "Ajuste a busca ou crie um novo jogo.", '<button type="button" class="btn-primario" data-novo-jogo>+ Criar jogo</button>')}`;
}
function telaCompartilhados() {
  return `<header class="hub-topo"><div><h1>Compartilhados comigo</h1><p class="muted">Jogos em que você participa, mas não é o proprietário.</p></div></header>
    ${estado.convites.length ? `<section><h2 class="hub-h2">Convites pendentes</h2><div class="lista-convites">
      ${estado.convites.map(c => `<div class="convite"><div><b>${esc(c.jogoNome)}</b><p class="muted">${esc(c.sistema || "")} · de ${esc(c.de || "")}</p></div>
      <div><button type="button" class="btn-primario" data-aceitar-convite="${esc(c.id)}">Aceitar</button>
      <button type="button" class="btn" data-recusar-convite="${esc(c.id)}">Recusar</button></div></div>`).join("")}</div></section>` : ""}
    ${estado.compartilhados.length ? `<div class="${classeGrade()}">${estado.compartilhados.map(j => cardJogo(j, true)).join("")}</div>`
      : vazio("Nada compartilhado ainda", "Quando um mestre convidar você e você aceitar, o jogo aparece aqui. Sem backend próprio, convites reais chegam pelo compartilhamento do Google Drive.")}`;
}
function telaFichas() {
  const fichas = aplicarFiltros(fichasAtivas(), true);
  return `<header class="hub-topo"><div><h1>Minhas fichas</h1><p class="muted">Visão global dos seus personagens, dentro de jogos ou como arquivos soltos.</p></div>
    <div class="hub-acoes"><button type="button" class="btn" id="importar-btn">Importar JSON</button>
    <button type="button" class="btn-primario" data-novo-personagem>+ Criar personagem</button></div></header>
    ${barraFiltros(true)}
    <div class="selecao-barra"><label><input type="checkbox" id="selecionar-todas"> Selecionar todas</label>
      <button type="button" id="excluir-selecionadas" disabled>Excluir selecionadas</button>
      <span class="muted" id="selecao-contagem"></span><span class="dica-caixa-selecao">Ctrl+A seleciona tudo · F2 renomeia · Ctrl+C/X/V copia/recorta/cola · Ctrl+Z desfaz · Delete arquiva · Shift+Delete exclui · setas navegam, Enter abre.</span></div>
    ${fichas.length ? `<div class="${classeGrade()}">${fichas.map(f => cardFicha(f, true)).join("")}</div>`
      : vazio("Nenhuma ficha encontrada", "Ajuste os filtros ou crie um personagem.", '<button type="button" class="btn-primario" data-novo-personagem>+ Criar personagem</button>')}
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
// ---------- mesa virtual estilo tabletop (ferramentas, cenas, lateral) ----------
// Sem backend: chat, presença, desenhos e posições são locais deste navegador.
let ferramentaMesa = "selecionar", camadaMesa = "tokens", abaLateral = "chat", tokenSelecionado = null, modoRolagem = "normal";
const chatStore = {
  get: jogoId => { try { return JSON.parse(localStorage.getItem("rpg-hub-chat-" + jogoId) || "[]"); } catch (e) { return []; } },
  set: (jogoId, v) => localStorage.setItem("rpg-hub-chat-" + jogoId, JSON.stringify(v.slice(-100))),
};
function garantirMesa(j) {
  if (!Array.isArray(j.cenas) || !j.cenas.length)
    j.cenas = [{ id: uid("cena"), nome: "Cena 1", fundo: "", tokens: {}, desenhos: [], textos: [] }];
  j.cenas.forEach(c => { c.tokens = c.tokens || {}; c.desenhos = c.desenhos || []; c.textos = c.textos || []; });
  if (!j.cenas.some(c => c.id === j.cenaAtualId)) j.cenaAtualId = j.cenas[0].id;
  j.mesa = { zoom: 1, panX: 0, panY: 0, grade: true, quadrado: 70, mostrarMestre: true, ...(j.mesa || {}) };
  j.tabelas = j.tabelas || [];
  return j;
}
const cenaAtual = j => garantirMesa(j).cenas.find(c => c.id === j.cenaAtualId);
function posicaoToken(cena, ficha, i) {
  if (!cena.tokens[ficha.id]) cena.tokens[ficha.id] = { x: 140 + (i % 5) * 130, y: 140 + Math.floor(i / 5) * 150 };
  return cena.tokens[ficha.id];
}
function tokenMesa(f, cena, i) {
  const d = f.dados || {}, pos = posicaoToken(cena, f, i);
  const pvMax = parseInt(d.pv_maximo) || 0, pv = parseInt(d.pv_atual);
  const pct = pvMax && !isNaN(pv) ? Math.max(0, Math.min(100, Math.round(pv / pvMax * 100))) : null;
  return `<div class="token-mesa ${tokenSelecionado === f.id ? "selecionado" : ""}" data-token="${esc(f.id)}"
    style="left:${pos.x}px;top:${pos.y}px" title="${esc(f.nome)} — arraste para mover, clique duas vezes para abrir a ficha">
    <div class="token-mesa-circulo">${f.retrato ? `<img src="${esc(f.retrato)}" alt="" draggable="false">` : esc((f.nome || "?").trim().charAt(0).toUpperCase())}</div>
    <div class="token-mesa-nome">${esc(f.nome)}</div>
    ${pct !== null ? `<span class="pv-barra token-pv"><span style="width:${pct}%"></span></span>` : ""}
    <div class="token-mesa-selos">${d.classe_armadura ? `<span>CA ${esc(d.classe_armadura)}</span>` : ""}${pct !== null ? `<span>PV ${pv}/${pvMax}</span>` : ""}</div>
  </div>`;
}
function desenhosSvg(cena, j) {
  const visivel = item => item.camada !== "mestre" || j.mesa.mostrarMestre;
  const linhas = cena.desenhos.filter(visivel).map(d =>
    `<polyline points="${d.pontos.map(p => p.join(",")).join(" ")}" fill="none" stroke="${d.camada === "mestre" ? "#d76b6b" : "#c69a54"}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`).join("");
  const textos = cena.textos.filter(visivel).map(t =>
    `<text x="${t.x}" y="${t.y}" class="mesa-texto ${t.camada === "mestre" ? "mesa-texto-mestre" : ""}">${esc(t.texto)}</text>`).join("");
  return `<svg class="mesa-svg" width="2400" height="1600" viewBox="0 0 2400 1600">${linhas}${textos}<g id="mesa-rascunho"></g></svg>`;
}
const FERRAMENTAS = [["selecionar", "➤", "Selecionar"], ["mover", "✋", "Mover mesa"],
  ["regua", "📏", "Régua"], ["desenhar", "✏️", "Desenhar"], ["texto", "T", "Texto"]];
function barraFerramentas(j) {
  return `<aside class="mesa-ferramentas" aria-label="Ferramentas da mesa">
    ${FERRAMENTAS.map(([id, ic, rotulo]) => `<button type="button" class="ferramenta ${ferramentaMesa === id ? "ativa" : ""}"
      data-ferramenta="${id}" title="${rotulo}" aria-label="${rotulo}"><span>${ic}</span><small>${rotulo}</small></button>`).join("")}
    <div class="ferramenta-sep"></div>
    <button type="button" class="ferramenta" data-macro-rolar="1d20" data-macro-rotulo="Dado rápido" data-jogo-rolagem="${esc(j.id)}" title="Rolar 1d20" aria-label="Rolar 1d20"><span>🎲</span><small>d20</small></button>
    <button type="button" class="ferramenta" data-zoom="1" title="Aproximar" aria-label="Aproximar"><span>+</span><small>Zoom</small></button>
    <button type="button" class="ferramenta" data-zoom="-1" title="Afastar" aria-label="Afastar"><span>−</span><small>Zoom</small></button>
    <div class="ferramenta-sep"></div>
    <span class="ferramenta-rotulo">Camada</span>
    ${[["mapa", "🗺️", "Camada do mapa"], ["tokens", "♟️", "Camada dos tokens"], ["mestre", "👁️", "Camada do mestre (só você vê aqui)"]]
      .map(([id, ic, rotulo]) => `<button type="button" class="ferramenta ${camadaMesa === id ? "ativa" : ""}"
        data-camada="${id}" title="${rotulo}" aria-label="${rotulo}"><span>${ic}</span><small>${rotulo.replace("Camada do ","").replace("Camada dos ","").replace(" (só você vê aqui)","")}</small></button>`).join("")}
  </aside>`;
}
function barraPaginas(j) {
  return `<div class="mesa-paginas">
    <button type="button" class="btn btn-mini" data-voltar-jogos>← Biblioteca</button>
    <b class="mesa-jogo-nome">${esc(j.nome)}</b>
    <nav class="mesa-cenas" aria-label="Páginas / cenas">
      ${j.cenas.map(c => `<span class="mesa-cena ${c.id === j.cenaAtualId ? "ativa" : ""}">
        <button type="button" data-trocar-cena="${esc(c.id)}">${esc(c.nome)}</button>
        ${j.cenas.length > 1 ? `<button type="button" class="mesa-cena-x" data-excluir-cena="${esc(c.id)}" aria-label="Excluir cena ${esc(c.nome)}">✕</button>` : ""}
      </span>`).join("")}
      <button type="button" class="btn btn-mini" data-nova-cena>+ Cena</button>
    </nav>
    <div class="hub-acoes mesa-acoes">
      <button type="button" class="btn-primario btn-mini" data-novo-personagem="${esc(j.id)}">+ Personagem</button>
      <button type="button" class="btn btn-mini" data-convidar="${esc(j.id)}">Convidar</button>
      <button type="button" class="btn btn-mini" data-link-convite="${esc(j.id)}">🔗 Convite</button>
    </div></div>`;
}
function avataresMesa(j, fichas) {
  const participantes = j.participantes && j.participantes.length ? j.participantes : [{ nome: "Você", papel: "Proprietário" }];
  return `<div class="mesa-avatares" aria-label="Participantes">
    ${participantes.map(p => `<div class="avatar-jogador" title="${esc(p.nome || p.email || "")} · ${esc(p.papel || "")}">
      <span class="avatar-circulo">${esc((p.nome || p.email || "?").trim().charAt(0).toUpperCase())}</span>
      <small>${esc(p.nome || p.email || "")}</small><small class="muted">${esc(p.papel || "")}</small></div>`).join("")}
    ${fichas.map(f => `<button type="button" class="avatar-jogador" data-abrir-ficha="${esc(f.id)}" data-ctx-tipo="ficha" data-ctx-id="${esc(f.id)}" title="Abrir ficha de ${esc(f.nome)}">
      <span class="avatar-circulo avatar-personagem">${f.retrato ? `<img src="${esc(f.retrato)}" alt="">` : esc((f.nome || "?").trim().charAt(0).toUpperCase())}</span>
      <small>${esc(f.nome)}</small><small class="muted">${esc(f.classe || "")} · Nv ${f.nivel || 1}</small></button>`).join("")}
  </div>`;
}
function seletorModoRolagem() {
  return `<div class="modo-rolagem" role="group" aria-label="Modo da rolagem">
    ${[["normal","Normal"],["vantagem","Vantagem"],["desvantagem","Desvantagem"]].map(([id,rotulo]) =>
      `<button type="button" data-modo-rolagem="${id}" class="${modoRolagem===id?"ativa":""}">${rotulo}</button>`).join("")}
  </div>`;
}
function abaChat(j) {
  const mensagens = chatStore.get(j.id).map(m => ({ tipo: "msg", em: m.em, autor: m.autor, texto: m.texto }));
  const rolagens = historicoStore.get().filter(r => r.jogoId === j.id)
    .map(r => ({ tipo: "rolagem", em: r.em, r }));
  const itens = [...mensagens, ...rolagens].sort((a, b) => String(a.em).localeCompare(String(b.em))).slice(-40);
  return `<div class="chat-lista" id="chat-lista">
    ${itens.length ? itens.map(it => it.tipo === "msg"
      ? `<div class="chat-msg"><b>${esc(it.autor)}</b><p>${esc(it.texto)}</p></div>`
      : `<div class="chat-rolagem ${it.r.critico ? "critico-" + it.r.critico : ""}">
          <span><b>${esc(it.r.rotulo)}</b> <span class="muted">${esc(it.r.formula)} → [${it.r.resultados.join(", ")}]${it.r.modificador ? (it.r.modificador > 0 ? " +" + it.r.modificador : " " + it.r.modificador) : ""}</span></span>
          <b class="rolagem-total">${it.r.total}</b></div>`).join("")
      : `<p class="muted">Nada por aqui ainda. Role um dado ou escreva a primeira mensagem.</p>`}
  </div>
  <form id="chat-form" class="chat-form">
    <input id="chat-texto" placeholder="Mensagem… ou /r 1d20+5" aria-label="Mensagem do chat" autocomplete="off">
    <button type="submit" class="btn-primario btn-mini">Enviar</button>
  </form>
  ${seletorModoRolagem()}
  <div class="chat-dados">${[4, 6, 8, 10, 12, 20, 100].map(f =>
    `<button type="button" class="btn dado-btn" data-rolar-dado="${f}" data-jogo-rolagem="${esc(j.id)}">d${f}</button>`).join("")}</div>
  <p class="muted chat-aviso">Chat local desta sessão, neste navegador — sem backend, as mensagens e rolagens não chegam aos outros jogadores em tempo real.</p>`;
}
function abaJournal(j, fichas) {
  return `<section aria-label="Fichas do jogo"><h3 class="lateral-h3">Personagens</h3>
    ${fichas.length ? `<div class="lateral-fichas">${fichas.map(f => `
      <button type="button" class="lateral-ficha" data-abrir-ficha="${esc(f.id)}" data-ctx-tipo="ficha" data-ctx-id="${esc(f.id)}">
        <span class="lateral-arquivo-icone" aria-hidden="true"><svg viewBox="0 0 84 104"><path d="M14 4h38l20 20v70a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6V10a6 6 0 0 1 6-6z" fill="#e8dcbc"/><path d="M52 4l20 20H54a2 2 0 0 1-2-2z" fill="#b7a37c"/></svg>${f.retrato ? `<img src="${esc(f.retrato)}" alt="">` : `<b>${esc((f.nome || "?").trim().charAt(0).toUpperCase())}</b>`}</span>
        <span><b>${esc(f.nome)}</b><small class="muted">${esc([f.raca, f.classe].filter(Boolean).join(" · "))} · Nível ${f.nivel || 1}</small></span>
      </button>`).join("")}</div>`
      : `<p class="muted">Nenhum personagem ainda.</p>
         <button type="button" class="btn-primario btn-mini" data-novo-personagem="${esc(j.id)}">+ Adicionar personagem</button>`}
    <button type="button" class="btn btn-mini" data-novo-personagem="${esc(j.id)}">+ Novo personagem</button>
    </section>${secaoJournal(j)}`;
}
function abaCompendio() {
  return `<input type="search" id="busca-compendio" placeholder="Buscar magia…" aria-label="Buscar no compêndio">
  <div class="catalogo-magias lateral-catalogo" id="catalogo-compendio">
    ${CATALOGO_MAGIAS.map(m => `<div class="magia-item" data-magia-nome="${esc(m.nome.toLowerCase())}">
      <span><b>${m.nome}</b> <small>${m.nivel === 0 ? "Truque" : m.nivel + "º nível"} · ${m.escola}</small><span class="selo-fonte">${esc(m.fonte)}</span></span></div>`).join("")}
  </div>
  <h3 class="lateral-h3">Classes</h3>
  <div class="macros">${classesAtuais.map(c => `<span class="selo">${esc(c)}</span>`).join("")}</div>
  <p class="muted">Catálogo resumido embutido (nome/nível/escola). Para preparar uma magia, abra a ficha na aba Magias.</p>`;
}
function abaColecoes(j, fichas) {
  const macrosFichas = fichas.map(f => {
    const ms = macrosDaFicha(f);
    return ms.length ? `<h3 class="lateral-h3">Macros de ${esc(f.nome)}</h3><div class="macros">
      ${ms.map(m => `<button type="button" class="btn btn-mini macro-btn" data-macro-rolar="${esc(m.formula)}"
        data-macro-rotulo="${esc(f.nome + " · " + m.nome)}" data-jogo-rolagem="${esc(j.id)}">${esc(m.nome)} <span class="muted">${esc(m.formula)}</span></button>`).join("")}
      </div>` : "";
  }).join("");
  return `${macrosFichas || `<p class="muted">Nenhuma macro ainda. Crie macros dentro da ficha do personagem (seção Macros rápidas).</p>`}
  <div class="hub-topo"><h3 class="lateral-h3">Tabelas roláveis</h3>
    <button type="button" class="btn btn-mini" data-nova-tabela>+ Nova tabela</button></div>
  ${j.tabelas.length ? j.tabelas.map((t, i) => `<div class="tabela-rolavel">
      <div><b>${esc(t.nome)}</b><p class="muted">${t.itens.length} item(ns): ${esc(t.itens.slice(0, 3).join(", "))}${t.itens.length > 3 ? "…" : ""}</p></div>
      <div class="hub-acoes"><button type="button" class="btn-primario btn-mini" data-rolar-tabela="${i}">🎲 Rolar</button>
      <button type="button" class="btn btn-mini perigo" data-excluir-tabela="${i}" aria-label="Excluir tabela ${esc(t.nome)}">✕</button></div>
    </div>`).join("")
    : `<p class="muted">Crie uma tabela (encontros, tesouros, nomes…) e role um item aleatório com um clique.</p>`}`;
}
function abaConfig(j) {
  const cena = cenaAtual(j);
  const participantes = j.participantes && j.participantes.length ? j.participantes : [{ nome: "Você", email: "", papel: "Proprietário" }];
  return `<h3 class="lateral-h3">Cena atual: ${esc(cena.nome)}</h3>
  <div class="campos">
    <label class="campo largo"><span>Imagem de fundo / mapa (URL)</span>
      <input id="cfg-fundo" value="${esc(cena.fundo || "")}" placeholder="https://…/mapa.jpg"></label>
    <label class="campo"><span>Tamanho do quadrado (px)</span>
      <input id="cfg-quadrado" type="number" min="30" max="160" value="${j.mesa.quadrado}"></label>
    <label class="campo check-campo"><span>Mostrar grade</span>
      <input id="cfg-grade" type="checkbox"${j.mesa.grade ? " checked" : ""}></label>
    <label class="campo check-campo"><span>Mostrar camada do mestre</span>
      <input id="cfg-mestre" type="checkbox"${j.mesa.mostrarMestre ? " checked" : ""}></label>
  </div>
  <div class="hub-acoes" style="margin:12px 0">
    <button type="button" class="btn-primario btn-mini" data-salvar-config-mesa>Aplicar na mesa</button>
    <button type="button" class="btn btn-mini" data-limpar-desenhos>Limpar desenhos/textos da cena</button>
    <button type="button" class="btn btn-mini" data-renomear-cena>Renomear cena</button>
  </div>
  <h3 class="lateral-h3">Jogo</h3>
  <p class="muted">${esc(j.descricao || "")}</p>
  <p class="meta">${esc(j.sistema || "")}${j.edicao ? " · " + esc(j.edicao) : ""} · ${esc(j.visibilidade || "privado")} · última atividade ${fmtData(j.atividadeEm)}</p>
  <div class="hub-acoes">
    <button type="button" class="btn btn-mini" data-editar-jogo="${esc(j.id)}">Editar jogo</button>
    <button type="button" class="btn btn-mini" data-convidar="${esc(j.id)}">Convidar jogador</button>
    <button type="button" class="btn btn-mini" data-link-convite="${esc(j.id)}">🔗 Link de convite</button>
  </div>
  <h3 class="lateral-h3">Participantes</h3>
  <div class="lista-convites">${participantes.map(p => `<div class="convite"><div><b>${esc(p.nome || p.email)}</b>
    <p class="muted">${esc(p.email || "")}</p></div>
    <span class="selo ${p.papel === "Jogador" ? "selo-azul" : ""}">${esc(p.papel)}</span></div>`).join("")}</div>
  <h3 class="lateral-h3">Atalhos</h3>
  <p class="muted"><b>/</b> abre o chat (digite <b>/r 1d20+5</b> para rolar) · <b>1–5</b> trocam a ferramenta ·
  clique no token ajusta PV/CA · clique duas vezes abre a ficha · roda do mouse dá zoom.</p>
  <p class="muted">Convidar compartilha a planilha do jogo no Google Drive da pessoa. Papéis são organizacionais aqui; a permissão real é a do Drive (editar/ler). Mesa, chat e presença são locais deste navegador, sem tempo real entre pessoas.</p>`;
}
const ABAS_LATERAIS = [["chat", "💬 Chat"], ["journal", "📓 Journal"], ["compendio", "📚 Compêndio"],
  ["colecoes", "⚡ Coleções"], ["config", "⚙️ Config"]];
function lateralMesa(j, fichas) {
  const conteudo = abaLateral === "journal" ? abaJournal(j, fichas)
    : abaLateral === "compendio" ? abaCompendio()
    : abaLateral === "colecoes" ? abaColecoes(j, fichas)
    : abaLateral === "config" ? abaConfig(j) : abaChat(j);
  return `<aside class="mesa-lateral" aria-label="Painel lateral da mesa">
    <nav class="lateral-abas" role="tablist">${ABAS_LATERAIS.map(([id, rotulo]) =>
      `<button type="button" role="tab" data-aba-lateral="${id}" class="${abaLateral === id ? "ativa" : ""}">${rotulo}</button>`).join("")}</nav>
    <div class="lateral-conteudo">${conteudo}</div>
  </aside>`;
}
function telaJogo(j) {
  garantirMesa(j);
  const fichas = fichasDoJogo(j.id);
  const cena = cenaAtual(j);
  const q = j.mesa.quadrado;
  return `<div class="mesa-shell">
    ${barraFerramentas(j)}
    <section class="mesa-centro">
      ${barraPaginas(j)}
      <div class="mesa-viewport ferramenta-${ferramentaMesa}" id="mesa-viewport">
        <div class="mesa-mundo" id="mesa-mundo" style="transform:translate(${j.mesa.panX}px,${j.mesa.panY}px) scale(${j.mesa.zoom})">
          ${cena.fundo ? `<img class="mesa-fundo" src="${esc(cena.fundo)}" alt="" draggable="false">` : ""}
          ${j.mesa.grade ? `<div class="mesa-grade" style="background-size:${q}px ${q}px"></div>` : ""}
          ${desenhosSvg(cena, j)}
          ${fichas.map((f, i) => tokenMesa(f, cena, i)).join("")}
          ${fichas.length ? "" : `<div class="mesa-vazia">Mesa pronta. Falta o primeiro personagem.<br>
          <button type="button" class="btn-primario" data-novo-personagem="${esc(j.id)}">+ Criar personagem</button></div>`}
        </div>
        ${barraRapidaToken(j, fichas)}
        <div class="mesa-regua-info hidden" id="mesa-regua-info"></div>
        <div class="mesa-zoom-info">${Math.round(j.mesa.zoom * 100)}%</div>
      </div>
      ${avataresMesa(j, fichas)}
    </section>
    ${lateralMesa(j, fichas)}
  </div>`;
}
function barraRapidaToken(j, fichas) {
  const f = fichas.find(x => x.id === tokenSelecionado);
  if (!f) return `<div class="token-rapida token-rapida-dica">Clique num token para ajustar PV/CA e rolar iniciativa sem sair da mesa. Clique duas vezes abre a ficha.</div>`;
  const d = f.dados || {};
  return `<div class="token-rapida" role="region" aria-label="Ajuste rápido de ${esc(f.nome)}">
    <b>${esc(f.nome)}</b>
    <span class="rapida-grupo">PV
      <button type="button" class="btn btn-mini" data-token-pv="-1" aria-label="Perder 1 PV">−</button>
      <input id="token-pv" type="number" value="${esc(d.pv_atual ?? "")}" aria-label="PV atuais">
      <span class="muted">/ ${esc(d.pv_maximo || "—")}</span>
      <button type="button" class="btn btn-mini" data-token-pv="1" aria-label="Recuperar 1 PV">+</button></span>
    <span class="rapida-grupo">CA <input id="token-ca" type="number" value="${esc(d.classe_armadura ?? "")}" aria-label="Classe de armadura"></span>
    <button type="button" class="btn btn-mini" data-macro-rolar="1d20${fmtMod(parseInt(d.iniciativa)||modNum(d.atributo_destreza))}"
      data-macro-rotulo="${esc(f.nome+" · Iniciativa")}" data-jogo-rolagem="${esc(j.id)}">🎲 Iniciativa</button>
    ${seletorModoRolagem()}
    <button type="button" class="btn-primario btn-mini" data-abrir-ficha="${esc(f.id)}">Abrir ficha</button>
  </div>`;
}
async function ajustarTokenRapido(campo, valor) {
  const f = estado.fichas.find(x => x.id === tokenSelecionado); if (!f) return;
  f.dados = f.dados || {}; f.dados[campo] = valor;
  try {
    const { linhas, aba } = await lerLinhas(f.id, "ficha");
    await gravarLinhas(f.id, "ficha", mesclarLinhas(linhas, { [campo]: valor }), aba);
    status(`${f.nome}: ${campo === "pv_atual" ? "PV" : "CA"} = ${valor} (salvo).`);
  } catch (e) { status("Não consegui salvar: " + e.message); }
  renderConteudo();
}
function ligarMesa() {
  const vp = $("mesa-viewport"); if (!vp || !jogoAberto) return;
  const j = jogoAberto, cena = cenaAtual(j), mundo = $("mesa-mundo");
  const chatLista = $("chat-lista"); if (chatLista) chatLista.scrollTop = chatLista.scrollHeight;
  const chatForm = $("chat-form");
  if (chatForm) chatForm.onsubmit = e => {
    e.preventDefault();
    const texto = $("chat-texto").value.trim(); if (!texto) return;
    const rolagem = texto.match(/^\/r(?:oll)?\s+(.+)$/i);
    if (rolagem) { rolarFormula(rolagem[1], "Chat", j.id); }
    else chatStore.set(j.id, [...chatStore.get(j.id), { autor: "Você", texto, em: new Date().toISOString() }]);
    abaLateral = "chat"; renderConteudo();
  };
  const tokenPv = $("token-pv"), tokenCa = $("token-ca");
  if (tokenPv) tokenPv.onchange = () => ajustarTokenRapido("pv_atual", tokenPv.value);
  if (tokenCa) tokenCa.onchange = () => ajustarTokenRapido("classe_armadura", tokenCa.value);
  const buscaComp = $("busca-compendio");
  if (buscaComp) buscaComp.oninput = () => {
    const q = buscaComp.value.toLowerCase();
    document.querySelectorAll("#catalogo-compendio .magia-item").forEach(m =>
      m.style.display = m.dataset.magiaNome.includes(q) ? "" : "none");
  };
  const paraMundo = e => {
    const r = vp.getBoundingClientRect();
    return { x: (e.clientX - r.left - j.mesa.panX) / j.mesa.zoom, y: (e.clientY - r.top - j.mesa.panY) / j.mesa.zoom };
  };
  let arrasto = null;
  vp.addEventListener("pointerdown", e => {
    const tokenEl = e.target.closest("[data-token]");
    const p = paraMundo(e);
    if (ferramentaMesa === "texto") {
      const texto = prompt("Texto para colocar na mesa:");
      if (texto && texto.trim()) {
        cena.textos.push({ x: Math.round(p.x), y: Math.round(p.y), texto: texto.trim(), camada: camadaMesa });
        salvarMeta(); renderConteudo();
      }
      return;
    }
    if (tokenEl && ferramentaMesa === "selecionar") {
      const id = tokenEl.dataset.token;
      tokenSelecionado = id;
      arrasto = { tipo: "token", id, dx: p.x - cena.tokens[id].x, dy: p.y - cena.tokens[id].y, moveu: false };
      document.querySelectorAll(".token-mesa").forEach(t => t.classList.toggle("selecionado", t.dataset.token === id));
    } else if (ferramentaMesa === "desenhar") {
      arrasto = { tipo: "desenho", pontos: [[Math.round(p.x), Math.round(p.y)]] };
    } else if (ferramentaMesa === "regua") {
      arrasto = { tipo: "regua", inicio: p };
    } else {
      arrasto = { tipo: "pan", x: e.clientX - j.mesa.panX, y: e.clientY - j.mesa.panY };
    }
    vp.setPointerCapture(e.pointerId);
  });
  vp.addEventListener("pointermove", e => {
    if (!arrasto) return;
    const p = paraMundo(e), rascunho = $("mesa-rascunho");
    if (arrasto.tipo === "token") {
      const pos = cena.tokens[arrasto.id];
      pos.x = Math.round(p.x - arrasto.dx); pos.y = Math.round(p.y - arrasto.dy); arrasto.moveu = true;
      const el = vp.querySelector(`[data-token="${CSS.escape(arrasto.id)}"]`);
      if (el) { el.style.left = pos.x + "px"; el.style.top = pos.y + "px"; }
    } else if (arrasto.tipo === "pan") {
      j.mesa.panX = e.clientX - arrasto.x; j.mesa.panY = e.clientY - arrasto.y;
      mundo.style.transform = `translate(${j.mesa.panX}px,${j.mesa.panY}px) scale(${j.mesa.zoom})`;
    } else if (arrasto.tipo === "desenho") {
      arrasto.pontos.push([Math.round(p.x), Math.round(p.y)]);
      if (rascunho) rascunho.innerHTML = `<polyline points="${arrasto.pontos.map(pt => pt.join(",")).join(" ")}"
        fill="none" stroke="${camadaMesa === "mestre" ? "#d76b6b" : "#c69a54"}" stroke-width="3" stroke-linecap="round"/>`;
    } else if (arrasto.tipo === "regua") {
      const dx = p.x - arrasto.inicio.x, dy = p.y - arrasto.inicio.y;
      const quadrados = Math.hypot(dx, dy) / j.mesa.quadrado;
      if (rascunho) rascunho.innerHTML = `<line x1="${arrasto.inicio.x}" y1="${arrasto.inicio.y}" x2="${p.x}" y2="${p.y}"
        stroke="#65b987" stroke-width="3" stroke-dasharray="8 6"/><circle cx="${p.x}" cy="${p.y}" r="6" fill="#65b987"/>`;
      const info = $("mesa-regua-info");
      if (info) { info.classList.remove("hidden");
        info.textContent = `${quadrados.toFixed(1).replace(".", ",")} quadrados · ${(quadrados * 1.5).toFixed(1).replace(".", ",")} m`; }
    }
  });
  const soltar = () => {
    if (!arrasto) return;
    if (arrasto.tipo === "desenho" && arrasto.pontos.length > 1) {
      cena.desenhos.push({ pontos: arrasto.pontos, camada: camadaMesa });
      salvarMeta(); renderConteudo();
    } else if (arrasto.tipo === "regua") {
      const info = $("mesa-regua-info"); if (info) info.classList.add("hidden");
      renderConteudo();
    } else if (arrasto.tipo === "token") { salvarMeta(); renderConteudo(); }
    else if (arrasto.tipo === "pan") salvarMeta();
    arrasto = null;
  };
  vp.addEventListener("pointerup", soltar);
  vp.addEventListener("pointercancel", soltar);
  vp.addEventListener("dblclick", e => {
    const tokenEl = e.target.closest("[data-token]");
    if (tokenEl) abrirFicha(tokenEl.dataset.token);
  });
  vp.addEventListener("wheel", e => {
    e.preventDefault();
    j.mesa.zoom = Math.max(0.3, Math.min(2.5, j.mesa.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    mundo.style.transform = `translate(${j.mesa.panX}px,${j.mesa.panY}px) scale(${j.mesa.zoom})`;
    const info = vp.querySelector(".mesa-zoom-info");
    if (info) info.textContent = Math.round(j.mesa.zoom * 100) + "%";
    salvarMeta();
  }, { passive: false });
}
function modalNovaCena(j) {
  abrirModal("Nova cena / página", `<div class="campos">
    <label class="campo largo"><span>Nome da cena *</span><input name="nome" required placeholder="Ex.: Taverna, Floresta, Castelo Ravenloft"></label>
    <label class="campo largo"><span>Imagem de fundo / mapa (URL, opcional)</span><input name="fundo" placeholder="https://…/mapa.jpg"></label></div>`,
    async dados => {
      const cena = { id: uid("cena"), nome: dados.nome.trim(), fundo: dados.fundo.trim(), tokens: {}, desenhos: [], textos: [] };
      j.cenas.push(cena); j.cenaAtualId = cena.id; salvarMeta(); renderConteudo();
      status(`Cena “${cena.nome}” criada e aberta.`);
    }, "Criar cena");
}
function modalNovaTabela(j) {
  abrirModal("Nova tabela rolável", `<div class="campos">
    <label class="campo largo"><span>Nome da tabela *</span><input name="nome" required placeholder="Ex.: Encontros na floresta"></label>
    <label class="campo largo"><span>Itens (um por linha) *</span><textarea name="itens" rows="7" required
      placeholder="Lobos famintos&#10;Viajante perdido&#10;Ruína antiga"></textarea></label></div>`,
    async dados => {
      const itens = dados.itens.split("\n").map(s => s.trim()).filter(Boolean);
      if (!itens.length) throw new Error("Coloque pelo menos um item, um por linha.");
      j.tabelas.push({ nome: dados.nome.trim(), itens }); salvarMeta(); renderConteudo();
      status(`Tabela “${dados.nome.trim()}” criada com ${itens.length} item(ns).`);
    }, "Criar tabela");
}

// ---------- ficha (réplica da ficha do espaço Muse) ----------
const ABAS = [["ficha","Ficha"],["magias","Magias"],["mochila","Mochila"],["notas","Notas"],["log","Log"],["config","Configurações"]];
const iconeSvg = caminho => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${caminho}</svg>`;
const ICONE_ABA = {
  ficha: iconeSvg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>'),
  magias: iconeSvg('<path d="m12 3 1.9 4.6L18.5 9l-4.6 1.4L12 15l-1.9-4.6L5.5 9l4.6-1.4z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>'),
  mochila: iconeSvg('<path d="M6 8a6 6 0 0 1 12 0v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M9 8V6a3 3 0 0 1 6 0v2M9 14h6v4H9z"/>'),
  notas: iconeSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  log: iconeSvg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  config: iconeSvg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>'),
};
const COR_CLASSE = {"Bárbaro":"#b3543f","Bardo":"#c9862b","Bruxo":"#4f7a5e","Clérigo":"#c69a54","Druida":"#65b987","Feiticeiro":"#e07a5f","Guerreiro":"#8d6e63","Ladino":"#6a9dd8","Mago":"#4a6fa5","Monge":"#7fb5b5","Paladino":"#d4af37","Patrulheiro":"#5a9367"};
const MAGIAS_SEM_NIVEL_SUPERIOR = ["Escudo Arcano","Armadura de Mago","Detectar Magia","Passo Nebuloso","Teia","Porta Dimensional","Teletransporte","Desejo"];
const CATALOGO_MAGIAS = [["Luz",0,"Evocação"],["Prestidigitação",0,"Transmutação"],["Mão Mágica",0,"Conjuração"],["Raio de Fogo",0,"Evocação"],["Toque Gélido",0,"Necromancia"],["Orientação",0,"Adivinhação"],["Chama Sagrada",0,"Evocação"],["Zombaria Viciosa",0,"Encantamento"],["Curar Ferimentos",1,"Evocação"],["Mísseis Mágicos",1,"Evocação"],["Escudo Arcano",1,"Abjuração"],["Sono",1,"Encantamento"],["Detectar Magia",1,"Adivinhação"],["Palavra Curativa",1,"Evocação"],["Armadura de Mago",1,"Abjuração"],["Enfeitiçar Pessoa",1,"Encantamento"],["Passo Nebuloso",2,"Conjuração"],["Invisibilidade",2,"Ilusão"],["Arma Espiritual",2,"Evocação"],["Teia",2,"Conjuração"],["Sugestão",2,"Encantamento"],["Bola de Fogo",3,"Evocação"],["Relâmpago",3,"Evocação"],["Contramagia",3,"Abjuração"],["Dissipar Magia",3,"Abjuração"],["Voo",3,"Transmutação"],["Porta Dimensional",4,"Conjuração"],["Polimorfia",4,"Transmutação"],["Muralha de Fogo",4,"Evocação"],["Cone de Frio",5,"Evocação"],["Reviver os Mortos",5,"Necromancia"],["Teletransporte",7,"Conjuração"],["Desejo",9,"Conjuração"]].map(([nome,nivel,escola]) => ({ nome, nivel, escola, fonte: FONTE_LIVRO_JOGADOR,
  permiteNivelSuperior: nivel >= 1 && !MAGIAS_SEM_NIVEL_SUPERIOR.includes(nome) }));
const mod = v => { const m = Math.floor(((parseInt(v) || 10) - 10) / 2); return (m >= 0 ? "+" : "") + m; };
const jsonSeguro = (v, padrao) => { try { const x = JSON.parse(v || ""); return x ?? padrao; } catch (e) { return padrao; } };
let camposFaltandoAtual = new Set();
const seloFalta = chave => camposFaltandoAtual.has(chave) ? `<span class="selo-falta">falta</span>` : "";
const classeFalta = chave => camposFaltandoAtual.has(chave) ? " campo-faltando" : "";
function campoFicha(d, chave, rotulo, tipo, extra) {
  if (tipo === "textarea") return `<label class="campo largo${classeFalta(chave)}"><span>${rotulo}${seloFalta(chave)}</span><textarea name="${chave}" rows="4" ${extra || ""}>${esc(d[chave] || "")}</textarea></label>`;
  return `<label class="campo${classeFalta(chave)}"><span>${rotulo}${seloFalta(chave)}</span><input name="${chave}" type="${tipo || "text"}" value="${esc(d[chave] ?? "")}" ${extra || ""}></label>`;
}
function ataquesLista(d) {
  const l = jsonSeguro(d.ataques_json, null);
  if (Array.isArray(l)) return l;
  return d.ataques ? [{ nome: String(d.ataques).split(/[,;]/)[0].trim() || "Ataque", bonus: (String(d.ataques).match(/\+(\d+)/) || [])[1] || "", dano: (String(d.ataques).match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)/i) || [])[1] || "", tipo: "" }] : [];
}
function itensLista(d) { const l = jsonSeguro(d.itens_json, []); return Array.isArray(l) ? l : []; }
function espacosLista(d) { const l = jsonSeguro(d.espacos_json, []); return Array.from({length:9},(_,i)=>({total:(l[i]||{}).total||"",usados:(l[i]||{}).usados||0})); }
const DADO_VIDA_CLASSE = {"Bárbaro":12,"Bardo":8,"Bruxo":8,"Clérigo":8,"Druida":8,"Feiticeiro":6,"Guerreiro":10,"Ladino":8,"Mago":6,"Monge":8,"Paladino":10,"Patrulheiro":10};
const CONJURADORES = ["Bardo","Bruxo","Clérigo","Druida","Feiticeiro","Mago","Paladino","Patrulheiro"];
function itensGuiaFicha(f) {
  const d = f.dados || {}, classe = d.classe || f.classe || "";
  const nivel = parseInt(d.nivel) || f.nivel || 1;
  const conjurador = CONJURADORES.includes(classe);
  const atributosOk = ATRIBUTOS.every(([k]) => d["atributo_" + k] !== undefined && d["atributo_" + k] !== "" && parseInt(d["atributo_" + k]) > 0);
  const talentos = talentosFicha(f);
  const periciasEsperadas = (LIMITE_PERICIAS_CLASSE[classe] || 0) +
    talentos.reduce((soma, t) => soma + Math.max(0, parseInt(t.pericias) || 0), 0);
  const espEsperadas = especializacoesEsperadas(f);
  const especializacoesMarcadas = PERICIAS.filter(p => flagsPericia(d, p).esp).length;
  const meioMarcadas = PERICIAS.filter(p => flagsPericia(d, p).meio);
  const espSemProf = PERICIAS.filter(p => flagsPericia(d, p).esp && !flagsPericia(d, p).prof);
  const especie = especieCatalogo(d.raca || f.raca || "");
  const itens = [
    ["ficha","nome_personagem","Nome do personagem", !!String(d.nome_personagem || f.nome || "").trim(), "falta",
      "Toca no campo Nome, em Identidade."],
    ["ficha","classe","Classe", !!classe, "falta",
      classe ? `${classe} · dado de vida d${DADO_VIDA_CLASSE[classe] || "?"} · fonte: ${fonteDaClasse(classe)}`
        : "Escolhe a classe: ela define dado de vida, perícias e magia."],
    ["ficha","raca","Espécie", !!(d.raca || f.raca), "falta",
      especie ? `${especie.nome} · deslocamento ${String(especie.deslocamento).replace(".", ",")} m · fonte: ${especie.fonte}`
        : "Escolhe a espécie: define o deslocamento."],
    ["ficha","nivel","Nível", nivel >= 1, "falta", `Nível ${nivel}.`],
    ["ficha","","Atributos distribuídos", atributosOk, "falta",
      atributosOk ? ATRIBUTOS.map(([k, r]) => `${r.slice(0,3).toUpperCase()} ${d["atributo_" + k]}`).join(" · ")
        : "Preenche os seis valores (conjunto padrão: 15, 14, 13, 12, 10, 8) ou usa rolagem/compra de pontos no bloco Atributos."],
    ["ficha","","Perícias proficientes", PERICIAS.some(p => d["pericia_" + p] === "sim"), "falta",
      periciasEsperadas ? `A classe ${classe} escolhe ${LIMITE_PERICIAS_CLASSE[classe] || 0}${talentos.some(t => t.pericias > 0) ? " e talentos concedem mais" : ""}; marcadas: ${periciasProficientes(d).length} de ${periciasEsperadas} esperadas (antecedente pode conceder extras).`
        : "Marca as perícias proficientes no bloco Perícias."],
    ["ficha","pv_maximo","PV máximos definidos", parseInt(d.pv_maximo) > 0, "falta",
      "PV de nível 1: dado de vida máximo da classe + Constituição."],
    ["ficha","classe_armadura","Classe de armadura definida", parseInt(d.classe_armadura) > 0, "falta",
      "Sem armadura: 10 + Destreza. O app preenche sozinho e você pode ajustar."],
    ["ficha","antecedente","Antecedente", !!d.antecedente, "falta",
      "Anota o antecedente em Identidade (ele costuma dar perícias, ferramenta e talento de origem)."],
    ["ficha","","Talento de origem", talentos.length > 0, "confere",
      talentos.length ? talentos.map(t => t.nome).join(", ")
        : "Escolhe um talento no bloco Talentos (dá para buscar e filtrar por categoria e fonte)."],
    ["ficha","","Pelo menos um ataque cadastrado", ataquesLista(d).some(a => String(a.nome || "").trim()), "confere",
      "Adiciona a arma principal para rolar acerto e dano com um toque."],
    ["mochila","","Equipamento ou item na mochila",
      itensLista(d).some(i => String(i.nome || "").trim()) || !!d.equipamentos || !!d.armas, "confere",
      "Mochila vazia: anota o equipamento inicial ou compra na lojinha da aba Mochila."],
  ];
  if (espEsperadas.total > 0 || especializacoesMarcadas > 0) itens.splice(6, 0,
    ["ficha","","Especialização (bônus dobrado)",
     especializacoesMarcadas === espEsperadas.total && !espSemProf.length, "confere",
     `${espEsperadas.fontes.length ? "Direito: " + espEsperadas.fontes.join("; ") + ". " : "Nenhuma classe/talento concede especialização nesta ficha. "}Marcadas: ${especializacoesMarcadas} de ${espEsperadas.total}.${espSemProf.length ? " Esp. sem Prof. em " + espSemProf.join(", ") + ": especialização exige proficiência." : ""} Marca Prof. e Esp. na perícia.`]);
  if (meioMarcadas.length && !versatilidadeBardo(f)) itens.push(
    ["ficha","","½ Prof. marcado sem Versatilidade do Bardo", false, "confere",
     `½ Prof. está marcado em ${meioMarcadas.join(", ")}, mas metade do bônus vem do Faz-Tudo/Versatilidade do Bardo (nível 2). Confira a marcação; os círculos marcados somam.`]);
  if (versatilidadeBardo(f)) itens.push(
    ["ficha","","Versatilidade do Bardo (½ Prof.)", true, "confere",
     "Bardo nível 2+: marca ½ Prof. nas perícias sem proficiência para somar metade do bônus (arredondado para baixo)."]);
  if (nivel >= 3) itens.push(["ficha","subclasse","Subclasse escolhida (nível 3+)", !!d.subclasse, "falta",
    `Nível ${nivel}: já passou da hora de escolher a subclasse${classe ? " de " + classe : ""}.`]);
  if (conjurador) {
    itens.push(["magias","","Espaços de magia definidos", espacosLista(d).some(e => parseInt(e.total) > 0), "falta",
      "Passar de nível preenche a tabela da classe; ou anota manualmente na aba Magias."]);
    itens.push(["magias","","Magias preparadas/conhecidas",
      !!(d.magias_preparadas || d.magias_conhecidas || d.truques), "falta",
      "Classe conjuradora sem magia: adiciona do catálogo na aba Magias."]);
  }
  itens.push(["notas","historia","História do personagem", !!d.historia, "confere",
    "Conta de onde o personagem veio, na aba Notas."]);
  pendenciasConfig(f).forEach(p => itens.push([p.aba, p.campo, "⚠ " + p.texto, false, "falta", "Ajuste conforme as Configurações da ficha."]));
  return itens.map(([aba,campoP,texto,ok,severidade,detalhe]) => ({ aba, campo: campoP, texto, ok, severidade, detalhe }));
}
function pendenciasFicha(f) { return itensGuiaFicha(f).filter(i => !i.ok).map(i => [i.aba, i.campo, i.texto]); }
const guiaRecolhido = new Set();
function guiaHtml(f) {
  const itens = itensGuiaFicha(f), feitos = itens.filter(i => i.ok), pend = itens.filter(i => !i.ok);
  const essenciais = itens.filter(i => i.severidade === "falta");
  const pct = essenciais.length ? Math.round(essenciais.filter(i => i.ok).length / essenciais.length * 100) : 100;
  const recolhido = guiaRecolhido.has(f.id) || !pend.length;
  const agora = pend.find(i => i.severidade === "falta") || pend[0];
  const li = (i, idx) => `<li class="${i.ok ? "passo-feito" : i === agora ? "passo-agora" : ""}">
    <button type="button" data-pendencia="${i.aba}:${i.campo}">
      <span class="passo-num">${i.ok ? "✓" : idx + 1}</span>
      <span>${esc(i.texto)}${i.detalhe ? `<span class="guia-detalhe">${esc(i.detalhe)}</span>` : ""}</span>
    </button></li>`;
  const prefsGuia = guiaPrefs();
  if (prefsGuia.fechado) return `<button type="button" class="guia-reabrir" data-guia-flutuante="abrir" title="Abrir o guia de criação">🧭 Guia · ${pct}%</button>`;
  return `<aside class="doca-pendencias guia-flutuante" id="guia-criacao" aria-label="Guia de criação da ficha">
    <div class="guia-topo guia-cabecalho" title="Arraste para mover o guia"><h3>⠿ Guia de criação · ${pct}%</h3>
      <span class="muted">${feitos.length} de ${itens.length} itens${pend.length ? ` · faltam ${pend.length}` : ""}</span>
      <button type="button" class="btn btn-mini" data-guia-alternar>${recolhido ? "Mostrar passos" : "Recolher guia"}</button>
      <button type="button" class="btn btn-mini" data-guia-flutuante="fechar" aria-label="Fechar o guia">✕</button></div>
    <div class="guia-alca guia-alca-altura" data-guia-redimensionar="altura" title="Arraste para ajustar a altura" aria-hidden="true"></div>
    <div class="guia-alca guia-alca-largura" data-guia-redimensionar="largura" title="Arraste para ajustar a largura" aria-hidden="true"></div>
    <div class="guia-alca guia-alca-canto" data-guia-redimensionar="largura altura" title="Arraste para ajustar o tamanho" aria-hidden="true"></div>
    <div class="guia-progresso" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
    ${!pend.length ? '<p class="muted">Ficha completa ✓ O guia volta se algo ficar pendente.</p>'
      : recolhido ? ""
      : `${agora ? `<div class="guia-proximo"><button type="button" class="btn-primario" data-pendencia="${agora.aba}:${agora.campo}">Próximo passo: ${esc(agora.texto)} →</button></div>` : ""}
         <p class="muted">Passos para finalizar a ficha (campo com borda dourada tracejada e selo “falta” é o que ainda falta preencher; clique num passo para ir ao campo):</p>
         <ul class="guia-trilha">${itens.map(li).join("")}</ul>`}
  </aside>`;
}
function atualizarDestaquesFaltando() {
  if (!fichaAberta) return;
  const pend = itensGuiaFicha(fichaAberta).filter(i => !i.ok);
  camposFaltandoAtual = new Set(pend.map(i => i.campo).filter(Boolean));
  document.querySelectorAll("#form-ficha [name]").forEach(el => {
    const falta = camposFaltandoAtual.has(el.name);
    el.classList.toggle("campo-faltando", falta);
    const rotulo = el.closest(".campo");
    if (rotulo) {
      rotulo.classList.toggle("campo-faltando", falta);
      const selo = rotulo.querySelector(".selo-falta");
      if (falta && !selo) {
        const span = rotulo.querySelector("span");
        if (span) span.insertAdjacentHTML("beforeend", `<span class="selo-falta">falta</span>`);
      } else if (!falta && selo) selo.remove();
    }
  });
  document.querySelectorAll("[data-atributo]").forEach(inp => {
    const cartao = inp.closest(".atributo-cartao");
    if (cartao) cartao.classList.toggle("campo-faltando", inp.value === "" || !(parseInt(inp.value) > 0));
  });
  const listaPericias = document.querySelector(".pericias-lista");
  if (listaPericias) listaPericias.classList.toggle("campo-faltando",
    !PERICIAS.some(p => (fichaAberta.dados || {})["pericia_" + p] === "sim"));
}
function atualizarGuia() {
  const el = $("guia-criacao");
  if (el && fichaAberta) { const tmp = document.createElement("div"); tmp.innerHTML = guiaHtml(fichaAberta); el.replaceWith(tmp.firstElementChild); ligarGuiaFlutuante(); }
  else if (!el && fichaAberta && guiaPrefs().fechado) { /* botao reabrir ja na tela */ }
  atualizarDestaquesFaltando();
}
function painel(titulo, corpo, classe) { return `<section class="ficha-painel ${classe||""}"><h3>${titulo}</h3>${corpo}</section>`; }
function telaFicha(f) {
  aplicarCombateAutomatico(f);
  camposFaltandoAtual = new Set(itensGuiaFicha(f).filter(i => !i.ok).map(i => i.campo).filter(Boolean));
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
  const abaFichaHtml = `<div class="ficha-colunas">
    <div class="ficha-coluna ficha-coluna-atributos">
    ${painel("Atributos", `<div class="atributos-lista">
      ${ATRIBUTOS.map(([k,rotulo])=>{const bruto=d["atributo_"+k];const v=(bruto===""||bruto===undefined||isNaN(parseInt(bruto)))?"":parseInt(bruto);const salva=d["salvaguarda_"+k]==="sim";
        return `<div class="atributo-cartao${v===""||!(parseInt(v)>0)?" campo-faltando":""}">
        <span class="atributo-nome">${rotulo}</span>
        <button type="button" class="atributo-mod" id="mod-${k}" data-macro-rolar="1d20${fmtMod(modNum(v))}"
          data-macro-rotulo="${esc(f.nome+" · "+rotulo)}" data-jogo-rolagem="${esc(f.jogoId)}"
          title="Rolar teste de ${rotulo}">${mod(v||10)}</button>
        <input name="atributo_${k}" type="number" min="1" max="30" value="${esc(v)}" data-atributo="${k}" aria-label="Valor de ${rotulo}">
        <span class="salvaguarda"><label title="Proficiente na salvaguarda de ${rotulo}"><input type="checkbox" name="salvaguarda_${k}"${salva?" checked":""}></label>
          <span>Resistência</span><button type="button" class="pericia-total" id="salva-${k}"
            data-macro-rolar="1d20${fmtMod(modNum(v)+(salva?prof:0))}" data-macro-rotulo="${esc(f.nome+" · Resistência "+rotulo)}"
            data-jogo-rolagem="${esc(f.jogoId)}" title="Rolar resistência de ${rotulo}">${fmtMod(modNum(v)+(salva?prof:0))}</button></span></div>`;}).join("")}</div>
      <div class="ficha-resumo-linha"><span>Bônus de proficiência</span><b>${fmtMod(prof)}</b></div>
      <div class="ficha-resumo-linha"><span>Percepção passiva</span><b id="percepcao-passiva">${esc(d.percepcao_passiva ?? (10+modNum(d.atributo_sabedoria)+bonusPericia(d,"Percepção",prof)))}</b></div>
      ${metodoAtributosHtml(f)}`)}
    </div>
    <div class="ficha-coluna">
    ${painel("Perícias", `<div class="pericias-lista${PERICIAS.some(p=>flagsPericia(d,p).prof)?"":" campo-faltando"}">
      ${PERICIAS.map(p=>{const fl=flagsPericia(d,p);const atr=PERICIA_ATRIBUTO[p];
        const total=modNum(d["atributo_"+atr])+bonusPericia(d,p,prof);
        const circulo=(tipo,rotulo,titulo)=>`<label class="pericia-circulo" title="${titulo} em ${p}"><span class="pericia-circulo-rotulo">${rotulo}</span><input type="checkbox" data-pericia-flag="${esc(p)}:${tipo}" aria-label="${titulo} em ${p}"${fl[tipo]?" checked":""}></label>`;
        return `<div class="pericia-linha">
        ${circulo("prof","Prof.","Proficiente")}${circulo("esp","Esp.","Especialização (bônus dobrado)")}${circulo("meio","½ Prof.","Metade do bônus (Versatilidade do Bardo)")}
        <span class="pericia-nome">${p} <small>(${atr.slice(0,3).toUpperCase()})</small></span>
        <button type="button" class="pericia-total" data-pericia-total="${esc(p)}" data-macro-rolar="1d20${fmtMod(total)}"
          data-macro-rotulo="${esc(f.nome+" · "+p)}" data-jogo-rolagem="${esc(f.jogoId)}" title="Rolar ${p}">${fmtMod(total)}</button></div>`;}).join("")}
      </div><p class="muted">Círculos somáveis, cada um por si: <b>Prof.</b> soma a proficiência, <b>Esp.</b> soma de novo (dobrado, exige Prof.), <b>½ Prof.</b> soma metade arredondada para baixo (Versatilidade do Bardo nível 2); os três marcados somam todos. Toque no número para rolar.</p>${avisoPericiasHtml(f)}`)}
    ${painel("Talentos", talentosHtml(f))}
    </div>
    <div class="ficha-coluna">
    ${painel("Identidade", `<div class="campos">
      ${campoFicha(d,"nome_personagem","Nome")}<label class="campo${classeFalta("raca")}"><span>Espécie${seloFalta("raca")}</span><select name="raca">${opcoesEspecies(d.raca || f.raca || "", f)}</select></label>
      <label class="campo${classeFalta("classe")}"><span>Classe${seloFalta("classe")}</span><select name="classe">${opcoesClasses(classe, f)}</select></label>
      ${campoFicha(d,"subclasse","Subclasse")}${campoFicha(d,"nivel","Nível","number",'min="1" max="20"')}
      <label class="campo${classeFalta("antecedente")}"><span>Antecedente${seloFalta("antecedente")}</span>
        <span class="antecedente-linha"><input name="antecedente" value="${esc(d.antecedente || "")}" placeholder="Escolha no catálogo">
        <button type="button" class="btn btn-mini" data-escolher-antecedente>Catálogo</button></span>
        ${d.antecedente_fonte ? `<small class="muted">Fonte: ${esc(d.antecedente_fonte)}</small>` : ""}</label>${campoFicha(d,"alinhamento","Alinhamento")}
      ${campoFicha(d,"experiencia","Pontos de experiência","number")}${campoFicha(d,"retrato","Retrato (URL da imagem)")}
      <label class="campo check-campo"><span>Inspiração</span><input type="checkbox" name="inspiracao"${d.inspiracao==="sim"?" checked":""}></label></div>`)}
    ${painel("Combate", `<div class="campos">
      ${campoFicha(d,"classe_armadura","Classe de armadura","number")}${campoFicha(d,"iniciativa","Iniciativa","number")}
      ${campoFicha(d,"deslocamento","Deslocamento")}${campoFicha(d,"bonus_proficiencia","Bônus de proficiência","number")}
      ${campoFicha(d,"percepcao_passiva","Percepção passiva","number")}
      ${campoFicha(d,"pv_atual","PV atuais","number")}${campoFicha(d,"pv_maximo","PV máximos","number")}${campoFicha(d,"pv_temporario","PV temporários","number")}
      ${campoFicha(d,"dado_vida","Dado de vida (ex.: 5d8)")}${campoFicha(d,"dados_vida_usados","Dados de vida usados","number")}
      <label class="campo"><span>Testes contra a morte — sucessos</span><input name="morte_sucessos" type="number" min="0" max="3" value="${esc(d.morte_sucessos??0)}"></label>
      <label class="campo"><span>Testes contra a morte — falhas</span><input name="morte_falhas" type="number" min="0" max="3" value="${esc(d.morte_falhas??0)}"></label>
      ${campoFicha(d,"condicoes","Condições atuais","textarea")}
      ${campoFicha(d,"resistencias","Resistências e imunidades","textarea")}</div>
      <p class="muted" id="ca-conta">${d.ca_conta ? "Conta da CA: <b>" + esc(d.ca_conta) + "</b>. " : ""}CA, iniciativa, deslocamento, proficiência, percepção passiva, dado de vida e magia preenchem sozinhos e acompanham o pré-requisito. Valor ajustado pelos botões vira manual e manda; apagar volta ao automático.</p>`)}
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
    ${painel("Características", `<div class="campos">
      ${campoFicha(d,"caracteristicas_raciais","Características raciais","textarea")}
      ${campoFicha(d,"caracteristicas_classe","Características de classe","textarea")}
      ${campoFicha(d,"habilidades_especiais","Habilidades especiais","textarea")}
      ${campoFicha(d,"proficiencias","Outras proficiências (armas, ferramentas, idiomas)","textarea")}</div>`)}
    </div>
  </div>`;
  const autoMagia = espacosAutomaticos(f);
  const pactoAtual = jsonSeguro(d.espacos_pacto_json, {});
  const abaMagias = `<div class="ficha-grade">
    ${painel("Conjuração", `<div class="campos">
      <label class="campo"><span>Atributo de conjuração</span><select name="atributo_conjuracao">
        <option value="">—</option>${ATRIBUTOS.map(([k,r])=>`<option value="${k}"${d.atributo_conjuracao===k?" selected":""}>${r}</option>`).join("")}</select></label>
      ${campoFicha(d,"cd_magia","CD das magias","number")}${campoFicha(d,"bonus_ataque_magia","Bônus de ataque mágico","number")}
      </div><button type="button" class="btn btn-mini" data-macro-rolar="1d20${fmtMod(parseInt(d.bonus_ataque_magia)||(d.atributo_conjuracao?prof+modNum(d["atributo_"+d.atributo_conjuracao]):0))}"
        data-macro-rotulo="${esc(f.nome+" · Ataque mágico")}" data-jogo-rolagem="${esc(f.jogoId)}">🎲 Rolar ataque mágico</button>
      <p class="muted">Atributo, CD e ataque preenchem sozinhos pela classe. CD sugerida: <b>${d.atributo_conjuracao?8+prof+modNum(d["atributo_"+d.atributo_conjuracao]):"—"}</b> · Ataque sugerido: <b>${d.atributo_conjuracao?fmtMod(prof+modNum(d["atributo_"+d.atributo_conjuracao])):"—"}</b></p>
      ${autoMagia && autoMagia.porClasse.length > 1 ? `<div class="magias-por-classe">${autoMagia.porClasse.map(c =>
        `<p class="muted"><b>${esc(c.classe)} ${c.nivel}</b> (${c.tipo === "pacto" ? "Magia de Pacto" : c.tipo === "meio" ? "meio conjurador" : "conjurador completo"}): atributo ${(ATRIBUTOS.find(([k]) => k === c.atributo) || [c.atributo, c.atributo])[1]}, CD ${c.cd ?? "—"}, ataque ${c.ataque === null ? "—" : fmtMod(c.ataque)}</p>`).join("")}</div>` : ""}`)}
    ${painel("Espaços de magia", (() => {
      const niveisVisiveis = espacos.map((e,i)=>i).filter(i =>
        (parseInt(espacos[i].total)||0) > 0 || (autoMagia && (autoMagia.espacos[i]||0) > 0));
      const linhas = niveisVisiveis.map(i => { const e = espacos[i]; return `<tr>
        <th scope="row"><span class="espaco-nivel-titulo">${i+1}º nível</span>
          <button type="button" class="btn btn-mini" data-conjurar-nivel="${i+1}">Conjurar</button></th>
        <td><input data-espaco="${i}:total" type="number" min="0" max="9" value="${esc(e.total)}" aria-label="Total de espaços de ${i+1}º nível"></td>
        <td><input data-espaco="${i}:usados" type="number" min="0" max="9" value="${esc(e.usados)}" aria-label="Espaços usados de ${i+1}º nível"></td>
        <td><span class="pips">${Array.from({length:parseInt(e.total)||0},(_,k)=>`<i class="${k<(parseInt(e.usados)||0)?"usado":""}"></i>`).join("")}</span></td></tr>`; }).join("");
      return `${niveisVisiveis.length ? `<table class="tabela-espacos"><thead><tr><th>Nível</th><th>Total</th><th>Usado</th><th aria-label="Marcadores"></th></tr></thead><tbody>${linhas}</tbody></table>`
        : `<p class="muted">Sem espaços de magia para a classe e o nível atuais.</p>`}
      ${autoMagia ? `<p class="muted">Automático: ${esc(autoMagia.conta)}. Ajustar o total pelos botões vira manual e o app não sobrescreve.</p>` : ""}
      ${pactoAtual && pactoAtual.qtd ? `<p class="muted"><b>Magia de Pacto (Bruxo ${pactoAtual.nivel}):</b> ${pactoAtual.qtd} espaço(s) de ${pactoAtual.circulo}º círculo, recuperados em descanso curto — separados da tabela acima.
        <button type="button" class="btn btn-mini" data-conjurar-pacto>Conjurar (pacto)</button></p>` : ""}
      <button type="button" class="btn btn-mini" data-descanso-longo>Descanso longo (restaura espaços e PV)</button>`; })())}
    ${painel("Magias do personagem", magiasHtml(f))}
  </div>`;
  const abaMochila = `<div class="ficha-grade">
    ${painel("Moedas", `<div class="campos moedas">
      ${[["pc","PC (cobre)"],["pp","PP (prata)"],["pe","PE (electro)"],["po","PO (ouro)"],["pl","PL (platina)"]].map(([m,r])=>campoFicha(d,"moeda_"+m,r,"number")).join("")}
      </div><p class="muted">Total equivalente: <b>${totalPO.toFixed(2).replace(".",",")} PO</b></p>
      <div class="campos">${campoFicha(d,"dinheiro","Dinheiro (anotação livre)")}${campoFicha(d,"peso","Peso carregado (anotação)")}${campoFicha(d,"capacidade_carga","Capacidade de carga")}</div>`)}
    ${painel("Itens", `<div class="lista-estruturada" id="lista-itens">
      ${itens.map((it,i)=>`<div class="linha-item linha-item-completa">
        <input data-item="${i}:nome" value="${esc(it.nome||"")}" placeholder="Item" aria-label="Nome do item">
        <input data-item="${i}:qtd" type="number" min="0" value="${esc(it.qtd??1)}" aria-label="Quantidade" title="Quantidade">
        <input data-item="${i}:peso" type="number" step="0.1" min="0" value="${esc(it.peso??"")}" placeholder="Peso" aria-label="Peso">
        <button type="button" class="btn btn-mini perigo" data-remover-item="${i}" aria-label="Remover item">✕</button>
        <input data-item="${i}:observacao" value="${esc(it.observacao||"")}" placeholder="Observação" aria-label="Observação do item">
        <input data-item="${i}:origem" value="${esc(it.origem||"")}" placeholder="Origem (onde conseguiu)" aria-label="Origem do item">
        <select data-item="${i}:pago" aria-label="Foi pago?"><option value=""${!it.pago?" selected":""}>Pago?</option><option value="sim"${it.pago==="sim"?" selected":""}>Pago</option><option value="nao"${it.pago==="nao"?" selected":""}>Não pago</option></select>
        <input data-item="${i}:valor_pago" type="number" step="0.01" min="0" value="${esc(it.valor_pago??"")}" placeholder="Valor pago (PO)" aria-label="Valor pago em PO">
        <input data-item="${i}:data_aquisicao" type="date" value="${esc(it.data_aquisicao||"")}" aria-label="Data de aquisição" title="Data de aquisição">
        <input data-item="${i}:fonte" value="${esc(it.fonte||"")}" placeholder="Fonte (ex.: Livro do Jogador)" aria-label="Fonte do item"></div>`).join("") || '<p class="muted">Mochila vazia.</p>'}
      </div><div class="hub-acoes"><button type="button" class="btn" data-adicionar-item>+ Adicionar item</button></div>
      <p class="muted">Adicionar abre o catálogo com a lojinha (comprar do saldo, kits prontos) e a criação de item novo.</p>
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
    ${painel("Anotações", anotacoesHtml(f))}
  </div>`;
  const paineis = { ficha: abaFichaHtml, magias: abaMagias, mochila: abaMochila, notas: abaNotas,
    log: abaLogHtml(f), config: abaConfigHtml(f) };
  return `${j ? `<button type="button" class="btn voltar" data-abrir-jogo="${esc(f.jogoId)}">← ${esc(j.nome)}</button>` : `<button type="button" class="btn voltar" data-voltar-biblioteca>← Biblioteca</button>`}
  <header class="ficha-hero" style="--cor-classe:${cor}">
    <button type="button" class="ficha-hero-retrato" data-editar-retrato title="Clique para adicionar ou trocar a imagem do personagem" aria-label="Editar retrato do personagem">${d.retrato?`<img src="${esc(d.retrato)}" alt="">`:`<span>${esc((f.nome||"?").trim().charAt(0).toUpperCase())}</span>`}<span class="retrato-editar">✎ imagem</span></button>
    <div class="ficha-hero-info"><p class="ficha-hero-eyebrow">${esc(classe||"Aventureiro")}${d.subclasse?" · "+esc(d.subclasse):""}</p>
      <h1>${esc(d.nome_personagem||f.nome)}</h1>
      <p>${esc([d.raca||f.raca,classe].filter(Boolean).join(" · "))} · Nível ${d.nivel||f.nivel||1} · ${esc(nomeSistema(f.sistema))}</p>
      <p class="meta">${j ? "📁 Jogo: <b>" + esc(j.nome) + "</b>" : "🗎 Ficha sem jogo"} · ${esc(nomeSistema(f.sistema))}${f.origemId?" · cópia de outra ficha":""}${d.antecedente?" · "+esc(d.antecedente):""}</p></div>
    <div class="hub-acoes"><span class="autosave-status" id="autosave-status" aria-live="polite">Salva automaticamente ao digitar</span>
    <button type="button" class="btn" id="salvar-ficha">Salvar agora</button>
    <button type="button" class="btn" data-passar-nivel ${(parseInt(d.nivel)||f.nivel||1)>=20?"disabled":""}>⬆ Passar de nível</button>
    <button type="button" class="btn" data-duplicar-ficha="${esc(f.id)}">Duplicar</button>
    <button type="button" class="btn" data-exportar-ficha="${esc(f.id)}">Exportar JSON</button>
    <button type="button" class="btn" data-arquivar-ficha="${esc(f.id)}">Arquivar</button></div>
  </header>
  <div class="faixa-combate" role="region" aria-label="Faixa de combate">
    <div class="faixa-pv"><span>PV</span><button type="button" class="btn btn-mini" data-pv-delta="-1" aria-label="Perder 1 PV">−</button>
      <b id="faixa-pv">${pvA}/${pvM||"—"}${parseInt(d.pv_temporario)?` (+${d.pv_temporario})`:""}</b>
      <button type="button" class="btn btn-mini" data-pv-delta="1" aria-label="Recuperar 1 PV">+</button>
      <span class="pv-barra faixa-barra"><span style="width:${pvPct}%"></span></span></div>
    <div class="faixa-stat"><span>CA</span><b id="faixa-ca">${esc(d.classe_armadura||"—")}</b></div>
    <button type="button" class="faixa-stat faixa-rolar" id="faixa-iniciativa" data-macro-rolar="1d20${fmtMod(d.iniciativa===""||d.iniciativa===undefined?modNum(d.atributo_destreza):parseInt(d.iniciativa)||0)}" data-macro-rotulo="${esc(f.nome+" · Iniciativa")}" data-jogo-rolagem="${esc(f.jogoId)}"><span>Iniciativa 🎲</span><b>${fmtMod(d.iniciativa===""||d.iniciativa===undefined?modNum(d.atributo_destreza):parseInt(d.iniciativa)||0)}</b></button>
    <div class="faixa-stat"><span>Deslocamento</span><b id="faixa-deslocamento">${esc(d.deslocamento||"—")}</b></div>
    <div class="faixa-stat"><span>Proficiência</span><b id="faixa-proficiencia">${fmtMod(prof)}</b></div>
    <button type="button" class="faixa-stat faixa-rolar ${d.inspiracao==="sim"?"inspirado":""}" data-alternar-inspiracao aria-pressed="${d.inspiracao==="sim"}"><span>Inspiração</span><b>${d.inspiracao==="sim"?"★":"☆"}</b></button>
    ${seletorModoRolagem()}
    <button type="button" class="btn btn-mini" data-abrir-rolador>🎲 Dados</button>
    <button type="button" class="btn btn-mini" data-descanso-curto>Descanso curto</button>
    <button type="button" class="btn btn-mini" data-descanso-longo>Descanso longo</button>
  </div>
  ${secaoMacros(f)}
  <div class="ficha-com-lateral">
  <nav class="ficha-lateral ficha-nav-topo" role="tablist" aria-label="Seções da ficha">${ABAS.map(([id,rotulo])=>
    `<button type="button" role="tab" data-aba="${id}" class="${abaFicha===id?"ativa":""}" aria-selected="${abaFicha===id}">${ICONE_ABA[id] || ""}<span>${rotulo}</span></button>`).join("")}</nav>
  <form id="form-ficha" class="painel-aba">${paineis[abaFicha]||paineis.ficha}</form>
  </div>
  ${guiaHtml(f)}
  <p class="muted">Autosave ligado: alterações gravam sozinhas ${DEMO?"neste navegador (demo)":"na planilha da ficha, na sua conta Google"}.</p>`;
}
function melhorarInputsNumero(raiz) {
  (raiz || document).querySelectorAll('input[type="number"]').forEach(inp => {
    if (inp.closest(".numero-passo") || inp.disabled) return;
    // numero nao e digitavel: so botoes mais/menos (input readonly por
    // baixo para pegar o dado; setas do teclado ajustam sem digitar).
    // Corrige tambem a string estranha que aparecia no campo do atributo:
    // valor nao numerico vira vazio em vez de texto dentro do input.
    if (inp.value !== "" && isNaN(parseFloat(inp.value))) inp.value = "";
    inp.readOnly = true;
    inp.setAttribute("aria-readonly", "true");
    inp.addEventListener("keydown", e => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const envolucro = inp.closest(".numero-passo");
      const btn = envolucro && envolucro.querySelector(
        `[data-passo-numero="${e.key === "ArrowUp" ? "1" : "-1"}"]`);
      if (btn) btn.click();
    });
    const envolucro = document.createElement("span");
    envolucro.className = "numero-passo";
    inp.parentNode.insertBefore(envolucro, inp);
    const menos = document.createElement("button");
    menos.type = "button"; menos.className = "passo-btn"; menos.textContent = "−";
    menos.dataset.passoNumero = "-1"; menos.setAttribute("aria-label", "Diminuir");
    menos.title = "Diminuir";
    const mais = document.createElement("button");
    mais.type = "button"; mais.className = "passo-btn"; mais.textContent = "+";
    mais.dataset.passoNumero = "1"; mais.setAttribute("aria-label", "Aumentar");
    mais.title = "Aumentar";
    envolucro.appendChild(menos); envolucro.appendChild(inp); envolucro.appendChild(mais);
  });
}
function renderConteudo(manterFocoBusca) {
  const c = $("hub-conteudo"); if (!c) return;
  document.querySelectorAll("[data-vista]").forEach(b => b.classList.toggle("ativa", b.dataset.vista === vista && !jogoAberto && !fichaAberta));
  c.innerHTML = fichaAberta ? telaFicha(fichaAberta)
    : jogoAberto ? telaJogo(jogoAberto)
    : vista === "jogos" ? telaJogos() : vista === "compartilhados" ? telaCompartilhados()
    : vista === "fichas" ? telaFichas() : vista === "arquivados" ? telaArquivados() : telaGeral();
  $("app").classList.toggle("mesa-aberta", !!jogoAberto && !fichaAberta);
  ligarFiltros(); ligarMesa();
  if (manterFocoBusca) { const b = $("f-busca"); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }
  const alt = $("alternar-lista"); if (alt) alt.onclick = () => { modoLista = !modoLista; renderConteudo(); };
  const imp = $("importar-btn"); if (imp) imp.onclick = () => $("importar-arquivo").click();
  const arq = $("importar-arquivo"); if (arq) arq.onchange = () => importarArquivo(arq.files[0]);
  const salvar = $("salvar-ficha"); if (salvar) salvar.onclick = salvarFichaAberta;
  ligarAutosave();
  melhorarInputsNumero(c);
  ligarGuiaFlutuante();
  [["filtro-anotacoes-modo","modo"],["filtro-anotacoes-data","data"],
   ["filtro-anotacoes-de","de"],["filtro-anotacoes-ate","ate"]].forEach(([id,chave]) => {
    const el = $(id); if (el) el.onchange = () => { filtroAnotacoes[chave] = el.value; renderConteudo(); };
  });
  document.querySelectorAll("[data-atributo]").forEach(inp => inp.oninput = () => { $("mod-" + inp.dataset.atributo).textContent = mod(inp.value); });
  atualizarSelecao();
  sincronizarRota();
}
function atualizarSelecao() {
  // poda selecoes de itens que nao existem mais (excluidos/arquivados)
  const idsJogos = new Set(jogosAtivos().map(j => j.id));
  [...jogosSelecionados].forEach(id => { if (!idsJogos.has(id)) jogosSelecionados.delete(id); });
  const nj = jogosSelecionados.size;
  const btnArqJ = $("arquivar-jogos-selecionados"), btnExcJ = $("excluir-jogos-selecionados");
  if (btnArqJ) { btnArqJ.disabled = !nj || criando;
    btnArqJ.textContent = nj ? `Arquivar selecionados (${nj})` : "Arquivar selecionados";
    btnArqJ.onclick = arquivarJogosSelecionados; }
  if (btnExcJ) { btnExcJ.disabled = !nj || criando;
    btnExcJ.textContent = nj ? `Excluir selecionados (${nj})` : "Excluir selecionados";
    btnExcJ.onclick = excluirJogosSelecionados; }
  const contJ = $("selecao-jogos-contagem");
  if (contJ) contJ.textContent = nj ? `${nj} jogo(s) selecionado(s)` : "";
  const todosJ = $("selecionar-todos-jogos");
  if (todosJ) { const visiveis = aplicarFiltros(jogosAtivos());
    todosJ.checked = visiveis.length > 0 && visiveis.every(j => jogosSelecionados.has(j.id));
    todosJ.onchange = () => { if (todosJ.checked) visiveis.forEach(j => jogosSelecionados.add(j.id));
      else visiveis.forEach(j => jogosSelecionados.delete(j.id)); renderConteudo(); }; }
  const btn = $("excluir-selecionadas");
  const n = fichasSelecionadas.size;
  if (btn) {
    btn.disabled = !n || criando;
    btn.textContent = n ? `Excluir selecionadas (${n})` : "Excluir selecionadas";
    const cont = $("selecao-contagem"); if (cont) cont.textContent = n ? `${n} selecionada(s)` : "";
    btn.onclick = excluirSelecionadas;
  }
  atualizarBarraSelecao();
  const todas = $("selecionar-todas");
  if (todas) { todas.checked = fichasAtivas().length > 0 && n === fichasAtivas().length;
    todas.onchange = () => { fichasSelecionadas.clear();
      if (todas.checked) fichasAtivas().forEach(f => fichasSelecionadas.add(f.id)); renderConteudo(); }; }
}
function atualizarBarraSelecao() {
  let barra = $("barra-selecao");
  const n = fichasSelecionadas.size, nj = jogosSelecionados.size;
  if ((!n && !nj) || fichaAberta) { if (barra) barra.remove(); return; }
  if (!barra) { barra = document.createElement("div"); barra.id = "barra-selecao"; document.body.appendChild(barra); }
  // selecao separada por tipo: jogos e fichas tem acoes proprias, rotuladas
  barra.innerHTML = `
    ${nj ? `<span class="barra-grupo"><b>📁 ${nj} jogo(s)</b>
      <button type="button" data-acao-selecao-jogos="arquivar">Arquivar</button>
      <button type="button" class="perigo" data-acao-selecao-jogos="excluir">Excluir</button>
      <button type="button" data-acao-selecao-jogos="limpar" aria-label="Limpar seleção de jogos">✕</button></span>` : ""}
    ${n && nj ? `<span class="barra-separador" aria-hidden="true"></span>` : ""}
    ${n ? `<span class="barra-grupo"><b>📄 ${n} ficha(s)</b>
      <button type="button" data-acao-selecao="mover">📁 Mover</button>
      <button type="button" data-acao-selecao="arquivar">Arquivar</button>
      <button type="button" class="perigo" data-acao-selecao="excluir">Excluir</button>
      <button type="button" data-acao-selecao="limpar" aria-label="Limpar seleção de fichas">✕</button></span>` : ""}`;
}
async function recarregar(manter) {
  await carregarEstado();
  if (manter && jogoAberto) jogoAberto = jogoPorId(jogoAberto.id) || null;
  if (manter && fichaAberta) fichaAberta = estado.fichas.find(f => f.id === fichaAberta.id) || null;
  renderConteudo();
}

// ---------- modais ----------
// Anti-duplicado: uma confirmacao = uma criacao. Enter repetido, clique
// duplo ou Enter segurado nao criam varios iguais (bug relatado pelo Thiago).
let modalEnviando = false;
function rotuloCarregando(rotulo) {
  const r = String(rotulo || "Salvar");
  if (/^Criar/i.test(r)) return "Criando...";
  if (/^Duplicar/i.test(r)) return "Duplicando...";
  if (/^Mover/i.test(r)) return "Movendo...";
  if (/^Enviar/i.test(r)) return "Enviando...";
  if (/^Salvar/i.test(r)) return "Salvando...";
  if (/^Arquivar/i.test(r)) return "Arquivando...";
  if (/^Desarquivar/i.test(r)) return "Desarquivando...";
  if (/^Excluir/i.test(r)) return "Excluindo...";
  return "Aguarde...";
}
function abrirModal(titulo, corpo, aoEnviar, rotuloEnviar, opcoes) {
  if (modalEnviando) return; // nao troca o modal no meio de uma criacao
  opcoes = opcoes || {};
  const fundo = $("hub-modal");
  fundo.innerHTML = `<div class="modal hub-modal-caixa" role="dialog" aria-modal="true">
    <button type="button" class="modal-fechar" data-fechar-modal aria-label="Fechar">✕</button>
    <h2>${titulo}</h2><form id="hub-modal-form">${corpo}
    <div class="hub-acoes" style="justify-content:flex-end;margin-top:16px">
      <button type="button" class="btn" data-fechar-modal data-cancelar-modal>Cancelar</button>
      <button type="submit" class="btn-primario${opcoes.classeEnviar ? " " + opcoes.classeEnviar : ""}">${rotuloEnviar || "Salvar"}</button></div></form></div>`;
  fundo.classList.remove("hidden");
  melhorarInputsNumero(fundo);
  fundo.querySelectorAll("[data-fechar-modal]").forEach(b => b.onclick = fecharModal);
  fundo.onclick = e => { if (e.target === fundo) fecharModal(); };
  const form = $("hub-modal-form");
  form.addEventListener("keydown", e => {
    if (modalEnviando && e.key === "Enter") { e.preventDefault(); return; }
    // Confirmacao: Enter confirma (padrao Windows), exceto digitando em
    // campo multilinha/select ou com o Cancelar focado (ai Enter cancela).
    if (opcoes.confirmacao && e.key === "Enter" && !e.isComposing &&
        !/TEXTAREA|SELECT/.test((e.target || {}).tagName || "") &&
        !(e.target.closest && e.target.closest("[data-cancelar-modal],[data-fechar-modal]"))) {
      e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    }
  });
  form.onsubmit = async e => { e.preventDefault();
    if (modalEnviando) return; // Enter repetido/clique duplo: ignora
    modalEnviando = true;
    const dados = Object.fromEntries(new FormData(form).entries());
    const enviar = form.querySelector("button[type='submit']");
    const rotuloOriginal = enviar ? enviar.innerHTML : "";
    const controles = [...fundo.querySelectorAll("input,select,textarea,button")];
    const jaDesabilitados = new Set(controles.filter(c => c.disabled));
    controles.forEach(c => { c.disabled = true; });
    if (enviar) { enviar.classList.add("btn-carregando"); enviar.setAttribute("aria-busy", "true");
      enviar.innerHTML = `<span class="spinner-modal" aria-hidden="true"></span>${rotuloCarregando(rotuloEnviar)}`; }
    form.setAttribute("aria-busy", "true");
    try { await aoEnviar(dados); modalEnviando = false; fecharModal(); }
    catch (err) {
      modalEnviando = false;
      controles.forEach(c => { c.disabled = jaDesabilitados.has(c); });
      if (enviar) { enviar.classList.remove("btn-carregando"); enviar.removeAttribute("aria-busy");
        enviar.innerHTML = rotuloOriginal; }
      form.removeAttribute("aria-busy");
      status(err.message);
    } };
  // Foco inicial: campo do formulario; em confirmacao, Cancelar no excluir
  // permanente (seguro, padrao Windows) e o botao da acao no arquivar.
  if (opcoes.focoCancelar) { const c = fundo.querySelector("[data-cancelar-modal]"); if (c) c.focus(); }
  else { const primeiro = fundo.querySelector("input,select,textarea");
    if (primeiro) primeiro.focus();
    else if (opcoes.confirmacao) { const enviar = fundo.querySelector("button[type='submit']"); if (enviar) enviar.focus(); } }
}
function fecharModal() {
  if (modalEnviando) return; // nao fecha (nem por Esc/clique fora) criando
  $("hub-modal").classList.add("hidden"); $("hub-modal").innerHTML = "";
}
const opcoesSistemas = sel => SISTEMAS_CATALOGO.map(s => `<option value="${s.id}"${s.id === sistemaIdDe(sel) ? " selected" : ""}>${s.nome}</option>`).join("");
function campoSistemaEtapa(sel) {
  return `<fieldset class="etapa-sistema"><legend>1. Sistema</legend>
    ${SISTEMAS_CATALOGO.map(sis => `<label class="sistema-opcao">
      <input type="radio" name="sistemaId" value="${sis.id}"${sis.id === sistemaIdDe(sel) ? " checked" : ""}>
      <span class="selo-sistema selo-sistema-grande">${esc(sis.sigla)}</span>
      <span><b>${esc(sis.nome)}</b><small>${esc(sis.descricao)}</small></span></label>`).join("")}
  </fieldset>`;
}
function ligarEtapasModal() {
  const form = $("hub-modal-form"); if (!form) return;
  const etapa1 = form.querySelector("[data-etapa='1']"), etapa2 = form.querySelector("[data-etapa='2']");
  const continuar = form.querySelector("[data-continuar-etapa]"), voltar = form.querySelector("[data-voltar-etapa]");
  const enviar = form.querySelector("button[type='submit']");
  if (!etapa1 || !etapa2 || !continuar) return;
  etapa2.classList.add("hidden"); if (enviar) enviar.classList.add("hidden");
  continuar.onclick = () => { etapa1.classList.add("hidden"); etapa2.classList.remove("hidden");
    if (enviar) enviar.classList.remove("hidden");
    const primeiro = etapa2.querySelector("input,select,textarea"); if (primeiro) primeiro.focus(); };
  if (voltar) voltar.onclick = () => { etapa2.classList.add("hidden"); etapa1.classList.remove("hidden");
    if (enviar) enviar.classList.add("hidden"); };
}
const opcoesJogos = (sel, comSolta) => (comSolta ? `<option value=""${!sel ? " selected" : ""}>Sem jogo (arquivo solto)</option>` : "") + jogosAtivos().map(j => `<option value="${esc(j.id)}"${j.id === sel ? " selected" : ""}>${esc(j.nome)} · ${esc(nomeSistema(j.sistemaId || j.sistema))}</option>`).join("");

function modalJogo(jogo) {
  const j = jogo || {};
  const camposJogo = `<div class="campos">
    <label class="campo largo"><span>Nome do jogo *</span><input name="nome" required value="${esc(j.nome || "")}"></label>
    <label class="campo largo"><span>Descrição</span><textarea name="descricao" rows="3">${esc(j.descricao || "")}</textarea></label>
    <label class="campo"><span>Edição/versão</span><input name="edicao" value="${esc(j.edicao || "")}" placeholder="Ex.: 2024"></label>
    <label class="campo"><span>Imagem de capa (URL)</span><input name="capa" value="${esc(j.capa || "")}"></label>
    <label class="campo"><span>Visibilidade</span><select name="visibilidade">
      <option value="privado"${j.visibilidade !== "compartilhado" ? " selected" : ""}>Privado</option>
      <option value="compartilhado"${j.visibilidade === "compartilhado" ? " selected" : ""}>Compartilhado</option></select></label></div>`;
  abrirModal(jogo ? "Editar jogo" : "Criar jogo", jogo
    ? `<label class="campo"><span>Sistema de RPG</span><select name="sistemaId">${opcoesSistemas(j.sistemaId || j.sistema)}</select></label>${camposJogo}`
    : `<div data-etapa="1">${campoSistemaEtapa("dnd55")}
        <div class="hub-acoes etapa-acoes"><button type="button" class="btn-primario" data-continuar-etapa>Continuar</button></div></div>
       <div data-etapa="2"><h3 class="etapa-titulo">2. Jogo</h3>${camposJogo}
        <div class="hub-acoes etapa-acoes"><button type="button" class="btn" data-voltar-etapa>← Voltar ao sistema</button></div></div>`,
    async dados => { dados.sistemaId = sistemaIdDe(dados.sistemaId); dados.sistema = nomeSistema(dados.sistemaId);
      if (jogo) await editarJogo(jogo, dados); else await criarJogoRegistro(dados); await recarregar(true); },
    jogo ? "Salvar alterações" : "Criar jogo");
  if (!jogo) ligarEtapasModal();
}
async function criarJogoRegistro(dados, silencioso) {
  const item = await criarPlanilha("jogo", dados.nome, [["campo","valor"],["nome",dados.nome],
    ["sistema_rpg", nomeSistema(dados.sistemaId || dados.sistema)],["sistema_id", sistemaIdDe(dados.sistemaId || dados.sistema)],["descricao", dados.descricao || ""],["criado_em", new Date().toISOString()]]);
  const jogo = { id: item.id, nome: dados.nome, sistemaId: sistemaIdDe(dados.sistemaId || dados.sistema), sistema: nomeSistema(dados.sistemaId || dados.sistema), edicao: dados.edicao || "",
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
    await gravarLinhas(jogo.id, "jogo", mesclarLinhas(linhas, { nome: dados.nome, sistema_rpg: nomeSistema(dados.sistemaId || dados.sistema), sistema_id: sistemaIdDe(dados.sistemaId || dados.sistema), descricao: dados.descricao }), aba);
    await api(`https://www.googleapis.com/drive/v3/files/${jogo.id}`, { method: "PATCH", body: JSON.stringify({ name: `Jogo RPG — ${dados.nome}` }) }); }
  status("Jogo atualizado.");
}
function modalPersonagem(jogoIdFixo) {
  const jogoFixo = jogoIdFixo ? jogoPorId(jogoIdFixo) : null;
  const campos = `<div class="campos">
    <label class="campo largo"><span>Nome do personagem *</span><input name="nome" required></label>
    <label class="campo"><span>Espécie</span><select name="raca" required>${opcoesEspecies("")}</select></label>
    <label class="campo"><span>Classe</span><select name="classe" required><option value="">Selecione a classe</option>${opcoesClasses()}</select></label>
    <label class="campo"><span>Nível</span><input name="nivel" type="number" min="1" max="20" value="1"></label>
    <label class="campo"><span>Método de atributos</span><select name="metodo_atributos">
      <option value="livre">Livre (preencher na ficha)</option><option value="rolagem">Rolagem 4d6 (descarta o menor)</option>
      <option value="compra">Compra de pontos (27)</option></select></label>
    <label class="campo"><span>PV inicial</span><select name="pv_inicial">
      <option value="manual">Manual</option><option value="calculado">Calculado (dado máximo + Constituição)</option></select></label>
    <label class="campo"><span>Equipamento inicial</span><select name="equipamento_inicial">
      <option value="livre">Decidir depois</option><option value="kit">Kit pronto</option>
      <option value="ouro">Ouro inicial (comprar na lojinha)</option></select></label>
    ${jogoFixo ? `<input type="hidden" name="jogoId" value="${esc(jogoFixo.id)}">
      <p class="muted campo largo">Sistema herdado do jogo: <b>${esc(nomeSistema(jogoFixo.sistemaId || jogoFixo.sistema))}</b> · 📁 ${esc(jogoFixo.nome)}</p>`
      : `<label class="campo"><span>Jogo de destino</span><select name="jogoId">${opcoesJogos("", true)}</select></label>`}
  </div>`;
  abrirModal("Criar personagem", jogoFixo
    ? `<h3 class="etapa-titulo">Personagem · ${esc(nomeSistema(jogoFixo.sistemaId || jogoFixo.sistema))}</h3>${campos}`
    : `<div data-etapa="1">${campoSistemaEtapa("dnd55")}
        <div class="hub-acoes etapa-acoes"><button type="button" class="btn-primario" data-continuar-etapa>Continuar</button></div></div>
       <div data-etapa="2"><h3 class="etapa-titulo">2. Personagem</h3>${campos}
        <p class="muted">Sem jogo, a ficha fica como arquivo solto na biblioteca e pode ser movida depois.</p>
        <div class="hub-acoes etapa-acoes"><button type="button" class="btn" data-voltar-etapa>← Voltar ao sistema</button></div></div>`,
    async dados => { const nova = await criarFichaRegistro(dados); await recarregar(true); await abrirFicha(nova.id); }, "Criar personagem");
  if (!jogoFixo) ligarEtapasModal();
}
async function criarFichaRegistro(dados, dadosExtra, silencioso) {
  dados = { ...dados, nome: String(dados.nome || "").trim() };
  if (!dados.nome) throw new Error("Dê um nome ao personagem.");
  const jogo = dados.jogoId ? jogoPorId(dados.jogoId) : null;
  if (dados.jogoId && !jogo) throw new Error("Jogo de destino não encontrado.");
  const sistemaId = sistemaIdDe(jogo ? (jogo.sistemaId || jogo.sistema) : (dados.sistemaId || (dadosExtra || {}).sistema));
  const valores = { ...(dadosExtra || {}), nome_personagem: dados.nome, sistema: sistemaId,
    classe: dados.classe || (dadosExtra || {}).classe || "", raca: dados.raca || (dadosExtra || {}).raca || "",
    nivel: Math.min(20, Math.max(1, parseInt(dados.nivel) || parseInt((dadosExtra || {}).nivel) || 1)),
    jogo_id: jogo ? jogo.id : "", origem_id: dados.origemId || (dadosExtra || {}).origem_id || "",
    criada_em: new Date().toISOString() };
  delete valores.ficha_json;
  const cfgNova = { ...CONFIG_PADRAO,
    metodoAtributos: dados.metodo_atributos || (dadosExtra || {}).metodoAtributos || "livre",
    pvInicial: dados.pv_inicial || "manual",
    equipamentoInicial: dados.equipamento_inicial || "livre" };
  if (!(dadosExtra || {}).config_json) valores.config_json = JSON.stringify(cfgNova);
  valores.classes_json = valores.classes_json || JSON.stringify(
    valores.classe ? [{ classe: valores.classe, nivel: valores.nivel, dado: DADO_VIDA_CLASSE[valores.classe] || 8 }] : []);
  const logNovo = [{ em: new Date().toISOString(), tipo: "criacao",
    texto: `Ficha criada (${valores.classe || "sem classe"}, nível ${valores.nivel}; atributos: ${cfgNova.metodoAtributos}; PV inicial: ${cfgNova.pvInicial}; equipamento: ${cfgNova.equipamentoInicial}).` }];
  if (cfgNova.equipamentoInicial === "kit" && !valores.itens_json) {
    const kit = KITS_INICIAIS[0];
    valores.itens_json = JSON.stringify(kit.itens.map(nome => ({ nome, qtd: 1, peso: "", observacao: "",
      origem: `Kit inicial: ${kit.nome}`, pago: "nao", valor_pago: "", fonte: kit.fonte || FONTE_LIVRO_JOGADOR, data_aquisicao: new Date().toISOString().slice(0,10) })));
    logNovo.unshift({ em: new Date().toISOString(), tipo: "equipamento", texto: `Kit inicial recebido: ${kit.nome} (${kit.itens.length} itens, sem pagamento).` });
  }
  if (cfgNova.equipamentoInicial === "ouro" && !valores.moeda_po) {
    const ouro = OURO_INICIAL_CLASSE[valores.classe] || 50;
    valores.moeda_po = ouro;
    logNovo.unshift({ em: new Date().toISOString(), tipo: "equipamento", texto: `Ouro inicial recebido: ${ouro} PO para comprar equipamento na lojinha.` });
  }
  if (!valores.log_json) valores.log_json = JSON.stringify(logNovo);
  (RESISTENCIAS_CLASSE[valores.classe] || []).forEach(k => {
    if (valores["salvaguarda_" + k] === undefined) valores["salvaguarda_" + k] = "sim"; });
  if (valores.classe && !valores.resistencias_auto_classe) valores.resistencias_auto_classe = valores.classe;
  if (!valores.dado_vida && DADO_VIDA_CLASSE[valores.classe]) valores.dado_vida = valores.nivel + "d" + DADO_VIDA_CLASSE[valores.classe];
  if (!valores.bonus_proficiencia) valores.bonus_proficiencia = 2 + Math.floor((valores.nivel - 1) / 4);
  const item = await criarPlanilha("ficha", dados.nome, [["campo","valor"], ...Object.entries(valores)]);
  const ficha = { id: item.id, nome: dados.nome, jogoId: jogo ? jogo.id : "", sistema: sistemaId, raca: valores.raca, classe: valores.classe,
    nivel: valores.nivel, retrato: valores.retrato || "", arquivada: false, origemId: valores.origem_id,
    atividadeEm: new Date().toISOString(), dados: valores };
  estado.fichas.unshift(ficha);
  if (jogo) jogo.atividadeEm = ficha.atividadeEm;
  salvarMeta();
  if (!silencioso) status(jogo ? `Personagem “${dados.nome}” criado em ${jogo.nome}.` : `Personagem “${dados.nome}” criado como ficha sem jogo.`);
  return ficha;
}
async function moverFichaPara(ficha, destinoId, comDesfazer, registrar = true) {
  const anterior = ficha.jogoId || "";
  destinoId = destinoId || "";
  if (anterior === destinoId) {
    const atual = jogoPorId(destinoId);
    status(atual ? `“${ficha.nome}” já está em ${atual.nome}.` : `“${ficha.nome}” já está sem jogo.`);
    return false;
  }
  ficha.jogoId = destinoId;
  ficha.dados = { ...(ficha.dados || {}), jogo_id: destinoId, sistema: sistemaIdDe(ficha.sistema) };
  ficha.atividadeEm = new Date().toISOString();
  const destino = jogoPorId(destinoId);
  if (destino) destino.atividadeEm = ficha.atividadeEm;
  salvarMeta();
  try { const { linhas, aba } = await lerLinhas(ficha.id, "ficha");
    await gravarLinhas(ficha.id, "ficha", mesclarLinhas(linhas, { jogo_id: destinoId, sistema: sistemaIdDe(ficha.sistema) }), aba);
  } catch (e) { /* overlay local ja guarda o vinculo */ }
  renderConteudo();
  const msg = destino ? `“${ficha.nome}” movida para ${destino.nome}.` : `“${ficha.nome}” agora é ficha sem jogo.`;
  if (registrar) registrarDesfazer(`mover “${ficha.nome}”`,
    () => moverFichaPara(ficha, anterior, false, false));
  if (comDesfazer) mostrarToastDesfazer(msg, () => desfazerUltimaAcao());
  else status(msg);
  return true;
}
function mostrarToastDesfazer(msg, desfazer) {
  const t = $("toast"); if (!t) { status(msg); return; }
  const st = $("status"); if (st) st.textContent = msg;
  t.innerHTML = "";
  const span = document.createElement("span"); span.textContent = msg + " ";
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "toast-desfazer"; btn.textContent = "Desfazer";
  btn.onclick = () => { t.classList.remove("mostrar", "com-acao"); desfazer(); };
  t.append(span, btn);
  t.classList.add("mostrar", "com-acao");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("mostrar", "com-acao"), 6000);
}
function modalMoverFicha(ficha) {
  abrirModal(`Mover ${ficha.nome}`, `<div class="campos">
    <label class="campo largo"><span>Destino</span><select name="jogoId">${opcoesJogos(ficha.jogoId || "", true)}</select></label></div>
    <p class="muted">Mover só muda a pasta da ficha; o sistema continua ${esc(nomeSistema(ficha.sistema))}.</p>`,
    async dados => { await moverFichaPara(ficha, dados.jogoId || "", true); }, "Mover ficha");
}
function modalDuplicar(ficha) {
  abrirModal(`Duplicar ${ficha.nome}`, `<div class="campos">
    <label class="campo largo"><span>Nome da cópia</span><input name="nome" value="${esc(ficha.nome)} (cópia)"></label>
    <label class="campo largo"><span>Jogo de destino</span><select name="jogoId">${opcoesJogos(ficha.jogoId || "", true)}</select></label></div>
    <p class="muted">A cópia é independente: alterar uma não muda a outra. A origem fica registrada.</p>`,
    async dados => {
      const copia = await duplicarFichaRegistro(ficha, dados.jogoId,
        dados.nome.trim() || ficha.nome + " (cópia)");
      registrarDesfazer(`duplicar “${ficha.nome}”`, () => removerRegistrosSilencioso([], [copia]));
      await recarregar(true);
      status(`Ficha duplicada como “${copia.nome}”.`);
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
async function abrirFicha(id, aba) {
  const ficha = estado.fichas.find(f => f.id === id); if (!ficha) return;
  loading("Abrindo a ficha…");
  try {
    const { linhas } = await lerLinhas(id, "ficha");
    const dados = { ...(ficha.dados || {}) };
    linhas.forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") dados[l[0]] = l[1]; });
    Object.assign(dados, jsonSeguro(dados.ficha_json, {}));
    ficha.dados = dados; fichaAberta = ficha; jogoAberto = null; abaFicha = ABAS.some(([a]) => a === aba) ? aba : "ficha";
    renderConteudo(); window.scrollTo({ top: 0 });
  } catch (e) { status("Não consegui abrir a ficha: " + e.message); }
  finally { pararLoading(); }
}
function aplicarLimitesFicha(d) {
  d.nivel = Math.min(20, Math.max(1, parseInt(d.nivel) || 1));
  ATRIBUTOS.forEach(([k]) => { if (d["atributo_" + k] !== undefined && d["atributo_" + k] !== "")
    d["atributo_" + k] = Math.min(30, Math.max(1, parseInt(d["atributo_" + k]) || 10)); });
  if (parseInt(d.pv_maximo) > 0) d.pv_atual = Math.max(0, Math.min(parseInt(d.pv_maximo), parseInt(d.pv_atual) || 0));
  const espacos = espacosLista(d);
  espacos.forEach(e => { e.total = Math.max(0, parseInt(e.total) || 0); e.usados = Math.max(0, Math.min(e.total, parseInt(e.usados) || 0)); });
  if (d.espacos_json) d.espacos_json = JSON.stringify(espacos);
  return d;
}
function fichaJsonSeguro(novos) { const copia = { ...novos }; delete copia.ficha_json; delete copia.retrato; return JSON.stringify(copia); }
async function salvarFichaAberta() {
  if (!fichaAberta || criando) return;
  // coleta a aba visível e mescla com o restante já carregado
  coletarFormFicha();
  const novos = { ...fichaAberta.dados };
  if (!String(novos.nome_personagem || "").trim()) return status("Dê um nome ao personagem.");
  criando = true; loading("Salvando a ficha…");
  try {
    novos.jogo_id = fichaAberta.jogoId || ""; novos.sistema = sistemaIdDe(fichaAberta.sistema);
    aplicarLimitesFicha(novos); novos.ficha_json = fichaJsonSeguro(novos);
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
  const f = fichaAberta, novos = { ...f.dados, jogo_id: f.jogoId || "", sistema: sistemaIdDe(f.sistema) };
  aplicarLimitesFicha(novos); novos.ficha_json = fichaJsonSeguro(novos);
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
    if (e.target.id === "busca-talento" || e.target.id === "filtro-categoria-talento") {
      filtrarCatalogoTalentos(); return;
    }
    if (e.target.dataset && e.target.dataset.cfg) return; // config trata no change (log + re-render)
    coletarFormFicha();
    if (CAMPOS_AUTOMATICOS.includes(e.target.name)) marcarCampoManual(fichaAberta, e.target.name, e.target.value);
    aplicarCombateAutomatico(fichaAberta);
    atualizarDerivados(); atualizarGuia(); agendarAutosave();
  });
  form.addEventListener("change", e => {
    if (fichaAberta && e.target.name && e.target.name.startsWith("salvaguarda_")) {
      const manuais = jsonSeguro(fichaAberta.dados.resistencias_manuais_json, {});
      manuais[e.target.name.slice("salvaguarda_".length)] = true;
      fichaAberta.dados.resistencias_manuais_json = JSON.stringify(manuais);
    }
    const cfgAntes = fichaAberta ? JSON.stringify(configFicha(fichaAberta)) : "";
    coletarFormFicha();
    if (fichaAberta && e.target.dataset && (e.target.dataset.cfg || e.target.dataset.fontePermitida)) {
      const cfgDepois = configFicha(fichaAberta);
      if (JSON.stringify(cfgDepois) !== cfgAntes) {
        registrarLog(fichaAberta, "configuracao",
          `Configuração alterada: atributos=${cfgDepois.metodoAtributos}, limite de perícias=${cfgDepois.limitePericias ? "ligado" : "desligado"}, PV inicial=${cfgDepois.pvInicial}, equipamento=${cfgDepois.equipamentoInicial}, descanso curto=${cfgDepois.descansoCurtoModo}, fontes permitidas=${fontesPermitidasFicha(fichaAberta).join(", ") || "nenhuma"}.`);
        const pend = pendenciasConfig(fichaAberta);
        if (pend.length) status("Configuração salva. Corrigir: " + pend.map(p => p.texto).join(" "));
        renderConteudo(); agendarAutosave(); return;
      }
    }
    // manual so no input: o change apos o preenchimento automatico nao
    // pode congelar o campo como se o usuario tivesse digitado
    aplicarCombateAutomatico(fichaAberta);
    atualizarDerivados(); atualizarGuia(); agendarAutosave();
  });
}
function atualizarDerivados() {
  if (!fichaAberta) return;
  const d = fichaAberta.dados, prof = bonusProficiencia(fichaAberta);
  ATRIBUTOS.forEach(([k]) => {
    const m = $("mod-" + k); if (m) m.textContent = mod(d["atributo_" + k]);
    const s = $("salva-" + k); if (s) s.textContent = fmtMod(modNum(d["atributo_" + k]) + (d["salvaguarda_" + k] === "sim" ? prof : 0));
    const caixaSalva = document.querySelector(`#form-ficha [name="salvaguarda_${k}"]`);
    if (caixaSalva) caixaSalva.checked = d["salvaguarda_" + k] === "sim";
  });
  document.querySelectorAll("[data-pericia-total]").forEach(el => {
    const p = el.dataset.periciaTotal;
    const total = modNum(d["atributo_" + PERICIA_ATRIBUTO[p]]) + bonusPericia(d, p, prof);
    el.textContent = fmtMod(total);
    el.dataset.macroRolar = "1d20" + fmtMod(total);
  });
  const pp = $("percepcao-passiva");
  if (pp) pp.textContent = d.percepcao_passiva ?? (10 + modNum(d.atributo_sabedoria) +
    bonusPericia(d, "Percepção", prof));
  // campos automaticos acompanham o pre-requisito sem roubar o foco
  [...CAMPOS_AUTOMATICOS, "pv_maximo", "pv_atual"].forEach(campo => {
    const inp = document.querySelector(`#form-ficha [name="${campo}"]`);
    if (inp && (document.activeElement !== inp || inp.value === "") && String(inp.value) !== String(d[campo] ?? "")) inp.value = d[campo] ?? "";
  });
  const faixaCa = $("faixa-ca"); if (faixaCa) faixaCa.textContent = d.classe_armadura || "—";
  const faixaIni = $("faixa-iniciativa");
  if (faixaIni) { const ini = d.iniciativa === "" || d.iniciativa === undefined ? modNum(d.atributo_destreza) : parseInt(d.iniciativa) || 0;
    faixaIni.querySelector("b").textContent = fmtMod(ini); faixaIni.dataset.macroRolar = "1d20" + fmtMod(ini); }
  const faixaDesl = $("faixa-deslocamento"); if (faixaDesl) faixaDesl.textContent = d.deslocamento || "—";
  const faixaProf = $("faixa-proficiencia"); if (faixaProf) faixaProf.textContent = fmtMod(prof);
  const saldo = $("compra-saldo");
  if (saldo) { const gasto = custoCompra(d); saldo.textContent = `Pontos gastos: ${gasto} de 27 · restantes: ${27 - gasto}`; }
  const pendEl = $("config-pendencias");
  if (pendEl) pendEl.innerHTML = pendenciasConfigHtml(fichaAberta);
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
      <div class="campos"><label class="campo largo"><span>Jogo de destino</span><select name="jogoId">${opcoesJogos("", true)}</select></label></div>`,
      async dados => {
        await criarFichaRegistro({ nome: f.nome || f.dados.nome_personagem, jogoId: dados.jogoId,
          classe: f.classe || "", raca: f.raca || "", nivel: f.nivel || 1 }, f.dados || {});
        await recarregar(true);
      }, "Confirmar importação");
  } catch (e) { status("Não consegui importar: " + e.message); }
}
async function excluirIdsEmLote(ids) {
  if (DEMO) { const fora = new Set(ids);
    demoStore.set("fichas", demoStore.get("fichas").filter(x => !fora.has(x.id)));
    demoStore.set("jogos", demoStore.get("jogos").filter(x => !fora.has(x.id))); return ids.length; }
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
  if (ok < ids.length) throw new Error(`só ${ok} de ${ids.length} itens foram para a lixeira`);
  return ok;
}
// ---------- arquivar/excluir com confirmacao (Delete / Shift+Delete) ----------
// Delete arquiva os selecionados; Shift+Delete exclui permanente. A mesma
// confirmacao vale para menu (botao direito/⋯/toque longo), barra de selecao
// e lote, fichas e jogos. Modal proprio do app, nao confirm() nativo.
const fichasDoJogoTodas = id => estado.fichas.filter(f => f.jogoId === id);
function resumoItens(jogos, fichas) {
  const partes = [];
  if (jogos.length) partes.push(`${jogos.length} jogo(s)`);
  if (fichas.length) partes.push(`${fichas.length} ficha(s)`);
  return partes.join(" e ");
}
function confirmarArquivarExcluir(acao, jogos, fichas) {
  jogos = (jogos || []).filter(Boolean); fichas = (fichas || []).filter(Boolean);
  if (!jogos.length && !fichas.length) return;
  if (modalEnviando || !$("hub-modal").classList.contains("hidden")) return; // um modal por vez
  fecharMenuContexto();
  const excluir = acao === "excluir";
  const fichasDosJogos = jogos.flatMap(j => fichasDoJogoTodas(j.id))
    .filter(f => !fichas.some(x => x.id === f.id));
  const itens = [...jogos.map(j => `📁 ${j.nome}`), ...fichas.map(f => `📄 ${f.nome}`)];
  const lista = itens.slice(0, 8).map(n => `<li>${esc(n)}</li>`).join("") +
    (itens.length > 8 ? `<li class="muted">e mais ${itens.length - 8}</li>` : "");
  const titulo = excluir ? `Excluir ${resumoItens(jogos, fichas)}?` : `Arquivar ${resumoItens(jogos, fichas)}?`;
  const avisoJogos = fichasDosJogos.length
    ? (excluir
      ? ` As ${fichasDosJogos.length} ficha(s) dentro do(s) jogo(s) vão junto.`
      : ` As ${fichasDosJogos.length} ficha(s) dentro do(s) jogo(s) saem da biblioteca junto.`)
    : "";
  const corpo = `<p>${excluir ? "Você está prestes a excluir permanentemente:" : "Você está prestes a arquivar:"}</p>
    <ul class="confirmacao-lista">${lista}</ul>
    ${excluir
      ? `<p class="confirmacao-aviso perigo">Excluir é permanente e não tem desfazer.${avisoJogos}${DEMO ? "" : " Vai para a lixeira da sua conta Google."} Prefira arquivar se quiser voltar atrás.</p>`
      : `<p class="confirmacao-aviso">Arquivar tira da biblioteca sem apagar.${avisoJogos} Dá para restaurar depois em <b>Arquivados</b>.</p>`}`;
  abrirModal(titulo, corpo, async () => {
    if (excluir) await executarExclusao(jogos, fichas);
    else executarArquivamento(jogos, fichas);
  }, excluir ? "Excluir" : "Arquivar",
  { confirmacao: true, focoCancelar: excluir, classeEnviar: excluir ? "perigo" : "" });
}
function executarArquivamento(jogos, fichas) {
  registrarDesfazer(`arquivar ${resumoItens(jogos, fichas)}`, () => {
    jogos.forEach(j => { j.arquivado = false; });
    fichas.forEach(f => { f.arquivada = false; });
    salvarMeta(); renderConteudo(); atualizarSelecao();
  });
  jogos.forEach(j => { j.arquivado = true; jogosSelecionados.delete(j.id); });
  fichas.forEach(f => { f.arquivada = true; fichasSelecionadas.delete(f.id); });
  if (jogoAberto && jogos.some(j => j.id === jogoAberto.id)) jogoAberto = null;
  if (fichaAberta && (fichas.some(f => f.id === fichaAberta.id) ||
      jogos.some(j => fichaAberta.jogoId === j.id))) fichaAberta = null;
  salvarMeta(); renderConteudo(); atualizarSelecao();
  status(`${resumoItens(jogos, fichas)} arquivado(s). Restaure em Arquivados quando quiser.`);
}
async function executarExclusao(jogos, fichas) {
  const fichasDosJogos = jogos.flatMap(j => fichasDoJogoTodas(j.id));
  const ids = [...new Set([...fichas.map(f => f.id), ...fichasDosJogos.map(f => f.id), ...jogos.map(j => j.id)])];
  try { await excluirIdsEmLote(ids); }
  catch (e) { throw new Error("Não consegui excluir: " + e.message); }
  jogos.forEach(j => jogosSelecionados.delete(j.id));
  [...fichas, ...fichasDosJogos].forEach(f => fichasSelecionadas.delete(f.id));
  if (jogoAberto && jogos.some(j => j.id === jogoAberto.id)) jogoAberto = null;
  if (fichaAberta && (fichas.some(f => f.id === fichaAberta.id) ||
      jogos.some(j => fichaAberta.jogoId === j.id))) fichaAberta = null;
  registrarDesfazer(`excluir ${resumoItens(jogos, fichas)}`, null); // permanente: nao desfaz
  const extra = fichasDosJogos.filter(f => !fichas.some(x => x.id === f.id)).length;
  status(`${resumoItens(jogos, fichas)} excluído(s)${extra ? `, com ${extra} ficha(s) dos jogos` : ""}.`);
  await recarregar(true); atualizarSelecao();
}
function itensSelecionados() {
  return {
    jogos: [...jogosSelecionados].map(id => jogoPorId(id)).filter(j => j && !j.arquivado),
    fichas: [...fichasSelecionadas].map(id => estado.fichas.find(f => f.id === id)).filter(f => f && !f.arquivada),
  };
}
function arquivarSelecionados() { const { jogos, fichas } = itensSelecionados(); confirmarArquivarExcluir("arquivar", jogos, fichas); }
function excluirSelecionados() { const { jogos, fichas } = itensSelecionados(); confirmarArquivarExcluir("excluir", jogos, fichas); }
function excluirSelecionadas() { const { fichas } = itensSelecionados(); confirmarArquivarExcluir("excluir", [], fichas); }
function arquivarJogosSelecionados() { const { jogos } = itensSelecionados(); confirmarArquivarExcluir("arquivar", jogos, []); }
function excluirJogosSelecionados() { const { jogos } = itensSelecionados(); confirmarArquivarExcluir("excluir", jogos, []); }
async function excluirRegistro(tipo, id) {
  if (DEMO) demoStore.set(tipo + "s", demoStore.get(tipo + "s").filter(x => x.id !== id));
  else await api(`https://www.googleapis.com/drive/v3/files/${id}`, { method: "PATCH", body: JSON.stringify({ trashed: true }) });
}



// ---------- Windows: desfazer (Ctrl+Z), renomear (F2), copiar/recortar/colar ----------
function registrarDesfazer(descricao, desfazer) {
  pilhaDesfazer.push({ descricao, desfazer });
  if (pilhaDesfazer.length > 20) pilhaDesfazer.splice(0, pilhaDesfazer.length - 20);
}
async function desfazerUltimaAcao() {
  const acao = pilhaDesfazer.pop();
  if (!acao) { status("Nada para desfazer."); return false; }
  if (!acao.desfazer) { status(`“${acao.descricao}” foi exclusão permanente e não tem desfazer.`); return false; }
  await acao.desfazer();
  status(`Desfeito: ${acao.descricao}.`);
  return true;
}
async function renomearRegistro(tipo, item, novoNome, registrar = true) {
  const anterior = item.nome;
  novoNome = String(novoNome || "").trim();
  if (!novoNome || novoNome === anterior) return false;
  item.nome = novoNome;
  item.atividadeEm = new Date().toISOString();
  if (tipo === "ficha") item.dados = { ...(item.dados || {}), nome_personagem: novoNome };
  salvarMeta();
  try {
    if (DEMO) {
      const chave = tipo + "s", a = demoStore.get(chave), reg = a.find(x => x.id === item.id);
      if (reg) { reg.nome = novoNome;
        reg.linhas = mesclarLinhas(reg.linhas, tipo === "ficha" ? { nome_personagem: novoNome } : { nome: novoNome });
        demoStore.set(chave, a); }
    } else {
      const { linhas, aba } = await lerLinhas(item.id, tipo);
      await gravarLinhas(item.id, tipo,
        mesclarLinhas(linhas, tipo === "ficha" ? { nome_personagem: novoNome } : { nome: novoNome }), aba);
      await api(`https://www.googleapis.com/drive/v3/files/${item.id}`, { method: "PATCH",
        body: JSON.stringify({ name: `${tipo === "ficha" ? "Ficha" : "Jogo"} RPG — ${novoNome}` }) });
    }
  } catch (e) { /* overlay local ja guarda o nome */ }
  if (registrar) registrarDesfazer(`renomear “${anterior}” para “${novoNome}”`,
    () => renomearRegistro(tipo, item, anterior, false));
  renderConteudo();
  status(`Renomeado para “${novoNome}”.`);
  return true;
}
function iniciarRenomear(tipo, id) {
  const item = tipo === "jogo" ? jogoPorId(id) : estado.fichas.find(f => f.id === id);
  const el = document.querySelector(`#hub-conteudo .exp-item[data-ctx-tipo="${tipo}"][data-ctx-id="${CSS.escape(id)}"]`);
  if (!item || !el) return false;
  const nomeEl = el.querySelector(".exp-nome"); if (!nomeEl) return false;
  if (el.querySelector(".exp-renomear")) return true;
  const input = document.createElement("input");
  input.type = "text"; input.className = "exp-renomear"; input.value = item.nome;
  input.setAttribute("aria-label", `Renomear ${item.nome}`);
  nomeEl.replaceWith(input);
  input.focus(); input.select();
  let encerrado = false;
  const encerrar = async confirmar => {
    if (encerrado) return; encerrado = true;
    const novo = input.value.trim();
    if (confirmar && novo && novo !== item.nome) await renomearRegistro(tipo, item, novo);
    else { renderConteudo(); if (confirmar && !novo) status("Nome vazio não salva; mantive o nome anterior."); }
  };
  input.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); encerrar(true); }
    else if (e.key === "Escape") { e.preventDefault(); encerrar(false); }
  });
  input.addEventListener("click", e => e.stopPropagation());
  input.addEventListener("blur", () => encerrar(true));
  return true;
}
async function duplicarFichaRegistro(ficha, destinoId, nome) {
  const { linhas } = await lerLinhas(ficha.id, "ficha");
  const extra = {}; linhas.forEach(l => { if (Array.isArray(l) && l[0] && l[0] !== "campo") extra[l[0]] = l[1]; });
  delete extra.criada_em; delete extra.ficha_json;
  return criarFichaRegistro({ nome: nome || ficha.nome + " (cópia)",
    jogoId: destinoId === undefined ? (ficha.jogoId || "") : destinoId,
    classe: ficha.classe, raca: ficha.raca, nivel: ficha.nivel, origemId: ficha.id }, extra, true);
}
async function duplicarJogoRegistro(jogo) {
  const copia = await criarJogoRegistro({ nome: jogo.nome + " (cópia)",
    sistemaId: sistemaIdDe(jogo.sistemaId || jogo.sistema), descricao: jogo.descricao || "",
    edicao: jogo.edicao || "", capa: jogo.capa || "", visibilidade: "privado" }, true);
  const clonar = v => JSON.parse(JSON.stringify(v || []));
  copia.journal = clonar(jogo.journal); copia.pastasJournal = clonar(jogo.pastasJournal);
  copia.cenas = clonar(jogo.cenas); copia.cenaAtualId = jogo.cenaAtualId || "";
  copia.mesa = JSON.parse(JSON.stringify(jogo.mesa || {})); copia.tabelas = clonar(jogo.tabelas);
  const fichasCopiadas = [];
  for (const f of fichasDoJogoTodas(jogo.id).filter(x => !x.arquivada))
    fichasCopiadas.push(await duplicarFichaRegistro(f, copia.id, f.nome));
  salvarMeta();
  return { jogo: copia, fichas: fichasCopiadas };
}
async function removerRegistrosSilencioso(jogos, fichas) {
  const ids = [...jogos.map(j => j.id), ...fichas.map(f => f.id)];
  if (ids.length) { try { await excluirIdsEmLote(ids); } catch (e) {} }
  const fora = new Set(ids);
  estado.jogos = estado.jogos.filter(j => !fora.has(j.id));
  estado.fichas = estado.fichas.filter(f => !fora.has(f.id));
  ids.forEach(id => { jogosSelecionados.delete(id); fichasSelecionadas.delete(id); });
  salvarMeta(); renderConteudo(); atualizarSelecao();
}
async function moverFichasPara(fichas, destinoId, rotulo) {
  destinoId = destinoId || "";
  const anteriores = fichas.map(f => ({ ficha: f, anterior: f.jogoId || "" }))
    .filter(x => x.anterior !== destinoId);
  if (!anteriores.length) {
    const atual = jogoPorId(destinoId);
    status(atual ? `Já está tudo em ${atual.nome}.` : "Já está tudo sem jogo.");
    return 0;
  }
  for (const { ficha } of anteriores) await moverFichaPara(ficha, destinoId, false, false);
  registrarDesfazer(rotulo || `mover ${anteriores.length} ficha(s)`, async () => {
    for (const { ficha, anterior } of anteriores) await moverFichaPara(ficha, anterior, false, false);
  });
  renderConteudo();
  const destino = jogoPorId(destinoId);
  mostrarToastDesfazer(destino
    ? `${anteriores.length} ficha(s) movida(s) para ${destino.nome}.`
    : `${anteriores.length} ficha(s) agora sem jogo.`, () => desfazerUltimaAcao());
  return anteriores.length;
}
function itensParaTransferencia() {
  const { jogos, fichas } = itensSelecionados();
  if (jogos.length || fichas.length) return { jogos, fichas };
  if (focoExplorador) {
    if (focoExplorador.tipo === "jogo") { const j = jogoPorId(focoExplorador.id); if (j) return { jogos: [j], fichas: [] }; }
    if (focoExplorador.tipo === "ficha") { const f = estado.fichas.find(x => x.id === focoExplorador.id); if (f) return { jogos: [], fichas: [f] }; }
  }
  return { jogos: [], fichas: [] };
}
function copiarRecortar(modo) {
  const { jogos, fichas } = itensParaTransferencia();
  if (modo === "recortar" && !fichas.length) {
    status(jogos.length ? "Recortar é para fichas: selecione fichas e cole dentro de um jogo (ou na biblioteca, para deixar sem jogo)."
      : "Selecione fichas primeiro para recortar (Ctrl+X).");
    return false;
  }
  if (!jogos.length && !fichas.length) {
    status("Selecione jogos ou fichas primeiro para copiar (Ctrl+C).");
    return false;
  }
  areaTransferencia = { modo,
    jogos: modo === "recortar" ? [] : jogos.map(j => j.id),
    fichas: fichas.map(f => f.id) };
  sincronizarSelecaoVisual();
  const resumo = resumoItens(modo === "recortar" ? [] : jogos, fichas);
  status(modo === "recortar"
    ? `${resumo} recortado(s). Cole com Ctrl+V dentro de um jogo, ou na biblioteca para deixar sem jogo. Esc cancela.`
    : `${resumo} copiado(s). Cole com Ctrl+V para duplicar.`);
  return true;
}
function destinoColagem() {
  if (jogoAberto) return jogoAberto.id;
  if (jogosSelecionados.size === 1) {
    const id = [...jogosSelecionados][0];
    if (!areaTransferencia || !areaTransferencia.jogos.includes(id)) return id;
  }
  return null; // sem destino explicito
}
async function colarTransferencia() {
  if (!areaTransferencia) { status("Nada copiado ou recortado para colar."); return false; }
  const { modo } = areaTransferencia;
  const jogos = areaTransferencia.jogos.map(id => jogoPorId(id)).filter(Boolean);
  const fichas = areaTransferencia.fichas.map(id => estado.fichas.find(f => f.id === id)).filter(Boolean);
  if (!jogos.length && !fichas.length) { areaTransferencia = null; status("O que foi copiado não existe mais."); return false; }
  const destinoExplicito = destinoColagem();
  if (modo === "recortar") {
    const destinoId = destinoExplicito || "";
    areaTransferencia = null;
    await moverFichasPara(fichas, destinoId, `mover ${fichas.length} ficha(s) (recortar/colar)`);
    sincronizarSelecaoVisual();
    return true;
  }
  const novosJogos = [], novasFichas = [];
  for (const j of jogos) {
    const r = await duplicarJogoRegistro(j);
    novosJogos.push(r.jogo); novasFichas.push(...r.fichas);
  }
  for (const f of fichas)
    novasFichas.push(await duplicarFichaRegistro(f,
      destinoExplicito === null ? undefined : destinoExplicito));
  registrarDesfazer(`colar cópia de ${resumoItens(jogos, fichas)}`,
    () => removerRegistrosSilencioso(novosJogos, novasFichas));
  jogosSelecionados.clear(); fichasSelecionadas.clear();
  novosJogos.forEach(j => jogosSelecionados.add(j.id));
  novasFichas.filter(f => !novosJogos.some(j => j.id === f.jogoId))
    .forEach(f => fichasSelecionadas.add(f.id));
  salvarMeta(); renderConteudo(); atualizarSelecao();
  const destino = destinoExplicito ? jogoPorId(destinoExplicito) : null;
  mostrarToastDesfazer(destino
    ? `Cópia colada em ${destino.nome}: ${resumoItens(novosJogos, novasFichas)}.`
    : `Cópia colada na biblioteca: ${resumoItens(novosJogos, novasFichas)}.`,
    () => desfazerUltimaAcao());
  return true;
}
function cancelarRecorte() {
  if (!areaTransferencia || areaTransferencia.modo !== "recortar") return false;
  areaTransferencia = null;
  sincronizarSelecaoVisual();
  status("Recorte cancelado.");
  return true;
}

// ---------- menu de contexto do explorador (botao direito / toque longo / ⋯) ----------
// Padrao web/mobile (Drive/Arquivos): PC = caixa no cursor; mobile = folha
// de baixo para cima (bottom sheet). Mover no mobile: selecionar -> Mover ->
// escolher a pasta na lista (arrastar com o dedo e fragil e quebra a rolagem).
let menuCtxAberto = null, suprimirCliqueAte = 0;
function fecharMenuContexto() {
  const m = $("menu-contexto"); if (m) m.remove();
  document.querySelectorAll(".exp-item.menu-aberto").forEach(x => x.classList.remove("menu-aberto"));
  menuCtxAberto = null;
}
function destinosMoverHTML(ficha) {
  const atual = ficha ? (ficha.jogoId || "") : null;
  const item = (id, rotulo) => `<button type="button" role="menuitem" class="ctx-destino${atual === id ? " atual" : ""}"
    data-mover-para="${ficha ? esc(ficha.id) : ""}|${esc(id)}">📁 ${esc(rotulo)}${atual === id ? ' <span class="ctx-check">✓ atual</span>' : ""}</button>`;
  return item("", "Sem jogo") + jogosAtivos().map(j => item(j.id, j.nome)).join("");
}
function opcoesMenuContexto(tipo, id) {
  if (tipo === "vazio") {
    const temSelecao = jogosSelecionados.size || fichasSelecionadas.size;
    return `<div class="ctx-cabeca"><span class="ctx-cabeca-icone">📁</span><b>Biblioteca</b>
      <button type="button" class="ctx-fechar" data-fechar-ctx aria-label="Fechar">✕</button></div>
      <button type="button" role="menuitem" data-novo-jogo>Novo jogo</button>
      <button type="button" role="menuitem" data-novo-personagem="">Novo personagem</button>
      <div class="ctx-sep"></div>
      ${areaTransferencia ? `<button type="button" role="menuitem" data-colar-menu>Colar${areaTransferencia.modo === "recortar" ? " (mover para cá)" : " cópia"}</button>` : ""}
      <button type="button" role="menuitem" data-selecionar-todos-menu>Selecionar todos</button>
      ${temSelecao ? `<button type="button" role="menuitem" data-limpar-selecao-menu>Limpar seleção</button>` : ""}`;
  }
  if (tipo === "selecao") {
    return `<div class="ctx-cabeca"><b>${fichasSelecionadas.size} ficha(s) selecionada(s)</b>
      <button type="button" class="ctx-fechar" data-fechar-ctx aria-label="Fechar">✕</button></div>
      <div class="ctx-rotulo">Mover para…</div>
      <button type="button" role="menuitem" class="ctx-destino" data-mover-selecionadas="">📄 Sem jogo</button>
      ${jogosAtivos().map(j => `<button type="button" role="menuitem" class="ctx-destino" data-mover-selecionadas="${esc(j.id)}">📁 ${esc(j.nome)}</button>`).join("")}`;
  }
  if (tipo === "jogo" || tipo === "compartilhado") {
    const j = jogoPorId(id) || estado.compartilhados.find(x => x.id === id); if (!j) return "";
    const qtd = fichasDoJogo(j.id).length;
    return `<div class="ctx-cabeca"><span class="ctx-cabeca-icone">📁</span><b>${esc(j.nome)}</b>
      <button type="button" class="ctx-fechar" data-fechar-ctx aria-label="Fechar">✕</button></div>
      <button type="button" role="menuitem" data-abrir-jogo="${esc(j.id)}">Abrir</button>
      ${tipo === "compartilhado" ? `<div class="ctx-rotulo">Compartilhado com você — arquivar/excluir é do proprietário.</div>` : `
      <button type="button" role="menuitem" data-editar-jogo="${esc(j.id)}">Editar</button>
      <button type="button" role="menuitem" data-renomear="jogo:${esc(j.id)}">Renomear (F2)</button>
      <button type="button" role="menuitem" data-copiar-item="jogo:${esc(j.id)}">Copiar (Ctrl+C)</button>
      <button type="button" role="menuitem" data-novo-personagem="${esc(j.id)}">Novo personagem aqui</button>
      <button type="button" role="menuitem" data-selecionar-jogo-menu="${esc(j.id)}">${jogosSelecionados.has(j.id) ? "Desmarcar seleção" : "Selecionar"}</button>
      <div class="ctx-sep"></div>
      <button type="button" role="menuitem" data-arquivar-jogo="${esc(j.id)}">${j.arquivado ? "Desarquivar" : "Arquivar"}</button>
      <button type="button" role="menuitem" class="perigo" data-excluir-jogo="${esc(j.id)}">Excluir${qtd ? ` (e ${qtd} ficha(s))` : ""}</button>`}`;
  }
  const f = estado.fichas.find(x => x.id === id); if (!f) return "";
  return `<div class="ctx-cabeca"><span class="ctx-cabeca-icone">📄</span><b>${esc(f.nome)}</b>
    <button type="button" class="ctx-fechar" data-fechar-ctx aria-label="Fechar">✕</button></div>
    <button type="button" role="menuitem" data-abrir-ficha="${esc(f.id)}">Abrir</button>
    <button type="button" role="menuitem" data-alternar-mover aria-expanded="false">Mover para jogo <span class="ctx-seta">▸</span></button>
    <div class="ctx-submenu hidden">${destinosMoverHTML(f)}</div>
    <button type="button" role="menuitem" data-renomear="ficha:${esc(f.id)}">Renomear (F2)</button>
    <button type="button" role="menuitem" data-copiar-item="ficha:${esc(f.id)}">Copiar (Ctrl+C)</button>
    <button type="button" role="menuitem" data-recortar-item="ficha:${esc(f.id)}">Recortar (Ctrl+X)</button>
    <button type="button" role="menuitem" data-duplicar-ficha="${esc(f.id)}">Duplicar</button>
    <button type="button" role="menuitem" data-exportar-ficha="${esc(f.id)}">Exportar JSON</button>
    <button type="button" role="menuitem" data-selecionar-menu="${esc(f.id)}">${fichasSelecionadas.has(f.id) ? "Desmarcar seleção" : "Selecionar"}</button>
    <div class="ctx-sep"></div>
    <button type="button" role="menuitem" data-arquivar-ficha="${esc(f.id)}">${f.arquivada ? "Desarquivar" : "Arquivar"}</button>
    <button type="button" role="menuitem" class="perigo" data-excluir-ficha="${esc(f.id)}">Excluir</button>`;
}
function abrirMenuContexto(tipo, id, x, y, folha) {
  fecharMenuContexto();
  const html = opcoesMenuContexto(tipo, id); if (!html) return;
  const m = document.createElement("div");
  m.id = "menu-contexto"; m.setAttribute("role", "menu");
  const ehFolha = folha || window.innerWidth <= 760;
  m.className = ehFolha ? "ctx-folha" : "ctx-caixa";
  m.innerHTML = (ehFolha ? `<div class="ctx-alca" aria-hidden="true"></div>` : "") + html;
  document.body.appendChild(m);
  menuCtxAberto = { tipo, id, folha: ehFolha };
  if (!ehFolha) {
    const r = m.getBoundingClientRect(), margem = 8;
    m.style.left = Math.max(margem, Math.min(x, window.innerWidth - r.width - margem)) + "px";
    m.style.top = Math.max(margem, Math.min(y, window.innerHeight - r.height - margem)) + "px";
  } else {
    ligarArrastoFolha(m);
  }
  const primeiro = m.querySelector("button[role=menuitem]"); if (primeiro) primeiro.focus({ preventScroll: true });
}
function ligarArrastoFolha(m) {
  // fechar arrastando a folha para baixo (padrao mobile)
  let y0 = null, dy = 0;
  m.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    y0 = e.clientY; dy = 0;
  });
  m.addEventListener("pointermove", e => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    m.style.transform = `translateY(${dy}px)`;
  });
  const soltar = () => {
    if (y0 === null) return;
    m.style.transform = "";
    if (dy > 70) fecharMenuContexto();
    y0 = null; dy = 0;
  };
  m.addEventListener("pointerup", soltar);
  m.addEventListener("pointercancel", soltar);
}
function areaVaziaBiblioteca(e) {
  if (jogoAberto || fichaAberta || !["geral", "jogos", "fichas"].includes(vista)) return false;
  const conteudo = $("hub-conteudo");
  if (!conteudo || !conteudo.contains(e.target)) return false;
  if (e.target.closest(".exp-item,[data-ctx-tipo],button,input,select,textarea,a,label," +
      "#menu-contexto,#barra-selecao,.filtros,.selecao-barra,.hub-topo,.indicadores,.convite,.zona-sem-jogo"))
    return false;
  return !!(e.target.closest(".grade-explorador,section,.vazio") || e.target === conteudo);
}
document.addEventListener("contextmenu", e => {
  const item = e.target.closest("[data-ctx-tipo]");
  if (item) {
    e.preventDefault();
    abrirMenuContexto(item.dataset.ctxTipo, item.dataset.ctxId, e.clientX, e.clientY, false);
    return;
  }
  if (areaVaziaBiblioteca(e)) { // botao direito no vazio: novo jogo/personagem
    e.preventDefault();
    abrirMenuContexto("vazio", "", e.clientX, e.clientY, false);
  }
});
document.addEventListener("pointerdown", e => {
  if (menuCtxAberto && !e.target.closest("#menu-contexto") && !e.target.closest("[data-menu-explorador]"))
    fecharMenuContexto();
});
// toque longo no mobile: pressionar e segurar ~500ms abre a folha de opcoes
let toqueLongo = null;
document.addEventListener("pointerdown", e => {
  if (e.pointerType === "mouse") return;
  const item = e.target.closest("[data-ctx-tipo]");
  if (e.target.closest("[data-menu-explorador],[data-selecionar-ficha],[data-selecionar-jogo],input,button:not([data-ctx-tipo])")) return;
  if (!item && !areaVaziaBiblioteca(e)) return;
  const x0 = e.clientX, y0 = e.clientY;
  toqueLongo = { item, x0, y0, timer: setTimeout(() => {
    toqueLongo = null;
    suprimirCliqueAte = Date.now() + 600;
    if (navigator.vibrate) navigator.vibrate(15);
    if (item) abrirMenuContexto(item.dataset.ctxTipo, item.dataset.ctxId, x0, y0, true);
    else abrirMenuContexto("vazio", "", x0, y0, true);
  }, 500) };
});
document.addEventListener("pointermove", e => {
  if (toqueLongo && Math.hypot(e.clientX - toqueLongo.x0, e.clientY - toqueLongo.y0) > 10) {
    clearTimeout(toqueLongo.timer); toqueLongo = null;
  }
});
["pointerup", "pointercancel"].forEach(ev => document.addEventListener(ev, () => {
  if (toqueLongo) { clearTimeout(toqueLongo.timer); toqueLongo = null; }
}));
window.addEventListener("scroll", () => { if (menuCtxAberto && !menuCtxAberto.folha) fecharMenuContexto(); }, true);
window.addEventListener("resize", fecharMenuContexto);

// ---------- arrastar ficha para dentro de um jogo (PC) ----------
let fichaArrastadaId = null, fichasArrastadasIds = [];
document.addEventListener("dragstart", e => {
  const item = e.target.closest(".exp-arquivo[data-ctx-id]");
  if (!item || e.target.closest("[data-menu-explorador],[data-selecionar-ficha],[data-selecionar-jogo]")) { e.preventDefault(); return; }
  fichaArrastadaId = item.dataset.ctxId;
  // arrastar um item da selecao move todas as fichas selecionadas juntas
  fichasArrastadasIds = fichasSelecionadas.has(fichaArrastadaId) && fichasSelecionadas.size > 1
    ? [...fichasSelecionadas] : [fichaArrastadaId];
  fichasArrastadasIds.forEach(id => {
    const el = document.querySelector(`.exp-arquivo[data-ctx-id="${CSS.escape(id)}"]`);
    if (el) el.classList.add("arrastando");
  });
  item.classList.add("arrastando");
  document.body.classList.add("arrastando-ficha");
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", fichasArrastadasIds.join(",")); } catch (err) {}
    if (fichasArrastadasIds.length > 1 && e.dataTransfer.setDragImage) {
      try {
        const fantasma = document.createElement("div");
        fantasma.className = "arrasto-contagem";
        fantasma.textContent = `📄 ${fichasArrastadasIds.length} fichas`;
        document.body.appendChild(fantasma);
        e.dataTransfer.setDragImage(fantasma, 10, 10);
        setTimeout(() => fantasma.remove(), 0);
      } catch (err) {}
    } }
});
function limparArrasto() {
  fichaArrastadaId = null; fichasArrastadasIds = [];
  document.body.classList.remove("arrastando-ficha");
  document.querySelectorAll(".arrastando,.alvo-soltar").forEach(x => x.classList.remove("arrastando", "alvo-soltar"));
}
document.addEventListener("dragend", limparArrasto);
document.addEventListener("dragover", e => {
  if (!fichaArrastadaId) return;
  const alvo = e.target.closest("[data-soltar-jogo],[data-soltar-sem-jogo]");
  document.querySelectorAll(".alvo-soltar").forEach(x => { if (x !== alvo) x.classList.remove("alvo-soltar"); });
  if (alvo) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; alvo.classList.add("alvo-soltar"); }
});
document.addEventListener("drop", async e => {
  if (!fichaArrastadaId) return;
  const alvo = e.target.closest("[data-soltar-jogo],[data-soltar-sem-jogo]");
  const fichas = fichasArrastadasIds
    .map(id => estado.fichas.find(f => f.id === id)).filter(Boolean);
  limparArrasto();
  if (!alvo || !fichas.length) return;
  e.preventDefault();
  if (fichas.length === 1) await moverFichaPara(fichas[0], alvo.dataset.soltarJogo || "", true);
  else await moverFichasPara(fichas, alvo.dataset.soltarJogo || "",
    `mover ${fichas.length} fichas arrastando`);
});

// ---------- selecao por caixa (rubber band, igual Windows Explorer) ----------
// Mousedown em area vazia da grade + arrastar desenha retangulo e seleciona
// ao vivo pastas/fichas tocadas. Ctrl/Cmd/Shift soma a selecao existente;
// sem modificador substitui. Clique simples em area vazia limpa a selecao.
// So mouse/caneta: no toque, arrastar na area vazia continua rolando a pagina.
let caixaSelecao = null;
let ancoraSelecao = null; // ultimo item clicado/selecionado (padrao Windows p/ Shift)
function sincronizarSelecaoVisual() {
  document.querySelectorAll("#hub-conteudo .exp-item[data-ctx-tipo]").forEach(item => {
    const tipo = item.dataset.ctxTipo, id = item.dataset.ctxId;
    const sel = tipo === "jogo" ? jogosSelecionados.has(id)
      : tipo === "ficha" ? fichasSelecionadas.has(id) : false;
    item.classList.toggle("exp-selecionado", sel);
    item.classList.toggle("exp-focado",
      !!focoExplorador && focoExplorador.tipo === tipo && focoExplorador.id === id);
    item.classList.toggle("exp-recortado", !!areaTransferencia &&
      areaTransferencia.modo === "recortar" &&
      (tipo === "jogo" ? areaTransferencia.jogos : areaTransferencia.fichas).includes(id));
    const caixa = item.querySelector("[data-selecionar-jogo],[data-selecionar-ficha]");
    if (caixa) caixa.checked = sel;
  });
  atualizarSelecao();
}
function areaCaixaSelecao(e) {
  if (jogoAberto || fichaAberta || !["geral", "jogos", "fichas"].includes(vista)) return null;
  if (e.button !== 0 || e.pointerType === "touch") return null;
  const conteudo = $("hub-conteudo");
  if (!conteudo || !conteudo.contains(e.target)) return null;
  if (e.target.closest(".exp-item,[data-ctx-tipo],button,input,select,textarea,a,label," +
      "#menu-contexto,#barra-selecao,.filtros,.selecao-barra,.hub-topo,.indicadores,.convite,.vazio,.zona-sem-jogo"))
    return null;
  const grade = e.target.closest(".grade-explorador");
  if (grade) return grade;
  if (e.target === conteudo) return conteudo;
  const secao = e.target.closest("section");
  if (secao && secao.querySelector(".grade-explorador")) return secao;
  return null;
}
function desenharCaixaSelecao() {
  const c = caixaSelecao; if (!c) return;
  const x1 = Math.min(c.x0, c.x1), x2 = Math.max(c.x0, c.x1);
  const y1 = Math.min(c.y0, c.y1), y2 = Math.max(c.y0, c.y1);
  if (c.retangulo) {
    c.retangulo.style.left = x1 + "px"; c.retangulo.style.top = y1 + "px";
    c.retangulo.style.width = (x2 - x1) + "px"; c.retangulo.style.height = (y2 - y1) + "px";
  }
  const jogos = new Set(c.baseJogos), fichas = new Set(c.baseFichas);
  document.querySelectorAll("#hub-conteudo .exp-item[data-ctx-tipo]").forEach(item => {
    const tipo = item.dataset.ctxTipo;
    if (tipo !== "jogo" && tipo !== "ficha") return; // compartilhado fora da selecao
    const r = item.getBoundingClientRect();
    if (r.right < x1 || r.left > x2 || r.bottom < y1 || r.top > y2) return;
    (tipo === "jogo" ? jogos : fichas).add(item.dataset.ctxId);
  });
  jogosSelecionados.clear(); jogos.forEach(id => jogosSelecionados.add(id));
  fichasSelecionadas.clear(); fichas.forEach(id => fichasSelecionadas.add(id));
  sincronizarSelecaoVisual();
}
function encerrarCaixaSelecao(cancelar) {
  const c = caixaSelecao; if (!c) return;
  caixaSelecao = null;
  if (c.rolagemTimer) clearInterval(c.rolagemTimer);
  if (c.retangulo) c.retangulo.remove();
  document.body.classList.remove("caixa-selecao-ativa");
  if (cancelar) { // Esc: volta a selecao de antes do arrasto
    jogosSelecionados.clear(); c.antesJogos.forEach(id => jogosSelecionados.add(id));
    fichasSelecionadas.clear(); c.antesFichas.forEach(id => fichasSelecionadas.add(id));
    sincronizarSelecaoVisual();
  }
}
document.addEventListener("pointerdown", e => {
  if (caixaSelecao || !areaCaixaSelecao(e)) return;
  const somar = e.ctrlKey || e.metaKey || e.shiftKey;
  caixaSelecao = {
    x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY,
    arrastou: false, somar, retangulo: null, rolagemTimer: null,
    antesJogos: new Set(jogosSelecionados), antesFichas: new Set(fichasSelecionadas),
    baseJogos: somar ? new Set(jogosSelecionados) : new Set(),
    baseFichas: somar ? new Set(fichasSelecionadas) : new Set(),
  };
});
document.addEventListener("pointermove", e => {
  const c = caixaSelecao; if (!c || e.pointerType === "touch") return;
  c.x1 = e.clientX; c.y1 = e.clientY;
  if (!c.arrastou && Math.hypot(c.x1 - c.x0, c.y1 - c.y0) < 4) return;
  if (!c.arrastou) {
    c.arrastou = true;
    c.retangulo = document.createElement("div");
    c.retangulo.className = "caixa-selecao-retangulo";
    c.retangulo.setAttribute("aria-hidden", "true");
    document.body.appendChild(c.retangulo);
    document.body.classList.add("caixa-selecao-ativa");
    // rolagem automatica perto das bordas, redesenhando com o mouse parado
    c.rolagemTimer = setInterval(() => {
      if (!caixaSelecao) return;
      const margem = 44, passo = 18;
      let dy = 0;
      if (c.y1 < margem) dy = -passo;
      else if (c.y1 > window.innerHeight - margem) dy = passo;
      if (dy) { window.scrollBy(0, dy); desenharCaixaSelecao(); }
    }, 50);
  }
  e.preventDefault(); // sem selecionar texto durante o arrasto
  desenharCaixaSelecao();
});
["pointerup", "pointercancel"].forEach(ev => document.addEventListener(ev, e => {
  const c = caixaSelecao; if (!c || e.pointerType === "touch") return;
  const foiArrasto = c.arrastou, somar = c.somar;
  encerrarCaixaSelecao(false);
  if (ev === "pointercancel") return;
  if (foiArrasto) {
    suprimirCliqueAte = Date.now() + 300; // soltar sobre um item nao abre o item
  } else if (!somar && (jogosSelecionados.size || fichasSelecionadas.size)) {
    // clique simples em area vazia limpa a selecao (padrao Windows)
    jogosSelecionados.clear(); fichasSelecionadas.clear();
    sincronizarSelecaoVisual();
  }
}));
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && caixaSelecao && caixaSelecao.arrastou) {
    e.preventDefault(); encerrarCaixaSelecao(true);
  }
});

// ---------- eventos globais do hub ----------
document.addEventListener("click", async e => {
  const alvo = sel => e.target.closest(sel);
  let el;
  if (Date.now() < suprimirCliqueAte && !alvo("#menu-contexto,#barra-selecao")) return; // toque longo nao abre o item ao soltar
  if (el = alvo("[data-menu-explorador]")) {
    e.stopPropagation();
    const [tipo, id] = el.dataset.menuExplorador.split(/:(.+)/);
    const r = el.getBoundingClientRect();
    const item = el.closest(".exp-item"); if (item) item.classList.add("menu-aberto");
    abrirMenuContexto(tipo, id, r.right - 230, r.bottom + 4, window.innerWidth <= 760);
    return;
  }
  // Ctrl/Cmd+clique alterna selecao sem abrir; Shift+clique seleciona o
  // intervalo desde a ancora; Shift+Ctrl soma o intervalo (padrao Windows)
  const itemMod = alvo(".exp-item[data-ctx-tipo]");
  if (itemMod && (e.ctrlKey || e.metaKey || e.shiftKey) &&
      !alvo("[data-menu-explorador],[data-selecionar-ficha],[data-selecionar-jogo],button,input,label")) {
    e.preventDefault();
    const tipo = itemMod.dataset.ctxTipo, id = itemMod.dataset.ctxId;
    if (tipo !== "jogo" && tipo !== "ficha") { status("Jogo compartilhado não entra na seleção."); return; }
    if (e.shiftKey && ancoraSelecao) {
      const itens = [...document.querySelectorAll("#hub-conteudo .exp-item[data-ctx-tipo]")]
        .filter(x => ["jogo", "ficha"].includes(x.dataset.ctxTipo));
      const iAncora = itens.findIndex(x => x.dataset.ctxTipo === ancoraSelecao.tipo && x.dataset.ctxId === ancoraSelecao.id);
      const iAtual = itens.indexOf(itemMod);
      if (iAncora >= 0 && iAtual >= 0) {
        if (!(e.ctrlKey || e.metaKey)) { jogosSelecionados.clear(); fichasSelecionadas.clear(); }
        itens.slice(Math.min(iAncora, iAtual), Math.max(iAncora, iAtual) + 1).forEach(x => {
          (x.dataset.ctxTipo === "jogo" ? jogosSelecionados : fichasSelecionadas).add(x.dataset.ctxId);
        });
        sincronizarSelecaoVisual(); return;
      }
    }
    const conjunto = tipo === "jogo" ? jogosSelecionados : fichasSelecionadas;
    if (conjunto.has(id)) conjunto.delete(id); else conjunto.add(id);
    ancoraSelecao = { tipo, id }; focoExplorador = { tipo, id };
    sincronizarSelecaoVisual(); return;
  }
  if (el = alvo("[data-visao-explorador]")) {
    modoLista = el.dataset.visaoExplorador === "lista";
    salvarPrefsExplorador(); renderConteudo(); return;
  }
  if (el = alvo("[data-renomear]")) {
    const [tipo, id] = el.dataset.renomear.split(/:(.+)/);
    fecharMenuContexto();
    focoExplorador = { tipo, id }; ancoraSelecao = { tipo, id };
    sincronizarSelecaoVisual();
    iniciarRenomear(tipo, id); return;
  }
  if (el = alvo("[data-copiar-item],[data-recortar-item]")) {
    const recortar = el.hasAttribute("data-recortar-item");
    const [tipo, id] = (recortar ? el.dataset.recortarItem : el.dataset.copiarItem).split(/:(.+)/);
    fecharMenuContexto();
    if (!(tipo === "jogo" ? jogosSelecionados : fichasSelecionadas).has(id)) {
      jogosSelecionados.clear(); fichasSelecionadas.clear();
      (tipo === "jogo" ? jogosSelecionados : fichasSelecionadas).add(id);
    }
    focoExplorador = { tipo, id }; ancoraSelecao = { tipo, id };
    copiarRecortar(recortar ? "recortar" : "copiar"); return;
  }
  if (alvo("[data-colar-menu]")) { fecharMenuContexto(); await colarTransferencia(); return; }
  if (alvo("[data-fechar-ctx]")) return fecharMenuContexto();
  if (alvo("[data-selecionar-todos-menu]")) {
    document.querySelectorAll("#hub-conteudo .exp-item[data-ctx-tipo]").forEach(item => {
      if (item.dataset.ctxTipo === "jogo") jogosSelecionados.add(item.dataset.ctxId);
      else if (item.dataset.ctxTipo === "ficha") fichasSelecionadas.add(item.dataset.ctxId);
    });
    fecharMenuContexto(); sincronizarSelecaoVisual(); return;
  }
  if (alvo("[data-limpar-selecao-menu]")) {
    jogosSelecionados.clear(); fichasSelecionadas.clear();
    fecharMenuContexto(); sincronizarSelecaoVisual(); return;
  }
  if (el = alvo("[data-alternar-mover]")) {
    const sub = el.parentElement.querySelector(".ctx-submenu");
    const abrir = sub.classList.contains("hidden");
    sub.classList.toggle("hidden", !abrir);
    el.setAttribute("aria-expanded", String(abrir));
    const seta = el.querySelector(".ctx-seta"); if (seta) seta.textContent = abrir ? "▾" : "▸";
    return;
  }
  if (el = alvo("[data-mover-para]")) {
    const [fichaId, destinoId] = el.dataset.moverPara.split("|");
    fecharMenuContexto();
    const f = estado.fichas.find(x => x.id === fichaId);
    if (f) await moverFichaPara(f, destinoId, true);
    return;
  }
  if (el = alvo("[data-mover-selecionadas]")) {
    const destinoId = el.dataset.moverSelecionadas || "";
    fecharMenuContexto();
    const fichas = [...fichasSelecionadas].map(id => estado.fichas.find(f => f.id === id)).filter(Boolean);
    await moverFichasPara(fichas, destinoId, `mover ${fichas.length} ficha(s)`);
    fichasSelecionadas.clear(); atualizarSelecao(); renderConteudo();
    return;
  }
  if (el = alvo("[data-selecionar-menu]")) {
    const id = el.dataset.selecionarMenu;
    if (fichasSelecionadas.has(id)) fichasSelecionadas.delete(id); else fichasSelecionadas.add(id);
    fecharMenuContexto(); atualizarSelecao(); renderConteudo();
    if (fichasSelecionadas.size) status(`${fichasSelecionadas.size} ficha(s) selecionada(s). Use a barra embaixo para mover, arquivar ou excluir.`);
    return;
  }
  if (el = alvo("[data-selecionar-jogo-menu]")) {
    const id = el.dataset.selecionarJogoMenu;
    if (jogosSelecionados.has(id)) jogosSelecionados.delete(id); else jogosSelecionados.add(id);
    fecharMenuContexto(); renderConteudo();
    if (jogosSelecionados.size) status(`${jogosSelecionados.size} jogo(s) selecionado(s). Use a barra embaixo para arquivar ou excluir.`);
    return;
  }
  if (el = alvo("[data-acao-selecao-jogos]")) {
    const acao = el.dataset.acaoSelecaoJogos;
    if (acao === "limpar") { jogosSelecionados.clear(); renderConteudo(); return; }
    if (acao === "arquivar") { arquivarJogosSelecionados(); return; }
    if (acao === "excluir") { excluirJogosSelecionados(); return; }
    return;
  }
  if (el = alvo("[data-acao-selecao]")) {
    const acao = el.dataset.acaoSelecao;
    if (acao === "limpar") { fichasSelecionadas.clear(); atualizarSelecao(); renderConteudo(); return; }
    if (acao === "mover") return abrirMenuContexto("selecao", "", 0, 0, true);
    if (acao === "arquivar") { const { fichas } = itensSelecionados();
      confirmarArquivarExcluir("arquivar", [], fichas); return; }
    if (acao === "excluir") { excluirSelecionadas(); return; }
    return;
  }
  if (alvo("#menu-contexto button")) fecharMenuContexto();
  if (el = alvo("[data-passo-numero]")) {
    const envolucro = el.closest(".numero-passo");
    const inp = envolucro && envolucro.querySelector('input[type="number"]');
    if (!inp || inp.disabled) return;
    const passo = parseFloat(inp.step) || 1;
    const decimais = (String(inp.step).split(".")[1] || "").length;
    let valor = (parseFloat(inp.value) || 0) + parseInt(el.dataset.passoNumero) * passo;
    if (inp.min !== "") valor = Math.max(parseFloat(inp.min), valor);
    if (inp.max !== "") valor = Math.min(parseFloat(inp.max), valor);
    inp.value = decimais ? valor.toFixed(decimais) : String(Math.round(valor));
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  if (alvo("[data-abrir-adicionar-talento]")) { coletarFormFicha(); return modalAdicionarTalento(fichaAberta); }
  if (el = alvo("[data-adicionar-talento]")) { coletarFormFicha();
    const buscaTal = ($("busca-talento") || {}).value || "";
    adicionarTalento(fichaAberta, el.dataset.adicionarTalento);
    if (modalAberto()) modalAdicionarTalento(fichaAberta, buscaTal);
    return; }
  if (el = alvo("[data-remover-talento]")) { coletarFormFicha(); removerTalento(fichaAberta, parseInt(el.dataset.removerTalento)); return; }
  if (alvo("[data-novo-talento]")) { coletarFormFicha();
    const buscaTal = ($("busca-talento") || {}).value || "";
    return modalNovoTalento(fichaAberta, modalAberto() ? () => modalAdicionarTalento(fichaAberta, buscaTal) : null); }
  if (el = alvo("[data-excluir-talento-usuario]")) { coletarFormFicha();
    const buscaTal = ($("busca-talento") || {}).value || "";
    excluirTalentoUsuario(fichaAberta, el.dataset.excluirTalentoUsuario);
    if (modalAberto()) modalAdicionarTalento(fichaAberta, buscaTal);
    return; }
  if (el = alvo("[data-rolar-dado]")) {
    rolagemQtd = Math.min(100, Math.max(1, parseInt(($("rolag-qtd") || {}).value) || 1));
    rolagemMod = parseInt(($("rolag-mod") || {}).value) || 0;
    coletarFormFicha();
    rolarFormula(`${rolagemQtd}d${el.dataset.rolarDado}${rolagemMod ? fmtMod(rolagemMod) : ""}`,
      `d${el.dataset.rolarDado}`, el.dataset.jogoRolagem);
    renderConteudo();
    if (modalAberto()) modalRolador(el.dataset.jogoRolagem);
    return; }
  if (el = alvo("[data-rolar-formula]")) {
    coletarFormFicha();
    if (rolarFormula(($("rolag-formula") || {}).value, "Rolagem livre", el.dataset.jogoRolagem)) {
      renderConteudo();
      if (modalAberto()) modalRolador(el.dataset.jogoRolagem);
    }
    return; }
  if (el = alvo("[data-macro-rolar]")) {
    coletarFormFicha();
    rolarFormula(el.dataset.macroRolar, el.dataset.macroRotulo, el.dataset.jogoRolagem);
    return renderConteudo(); }
  if (alvo("[data-abrir-rolador]")) { coletarFormFicha(); return modalRolador(fichaAberta ? fichaAberta.jogoId : ""); }
  if (alvo("[data-limpar-rolagens]")) { historicoStore.set([]); status("Histórico de rolagens limpo.");
    renderConteudo(); if (modalAberto()) modalRolador(fichaAberta ? fichaAberta.jogoId : ""); return; }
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
  if (el = alvo("[data-modo-rolagem]")) { modoRolagem = el.dataset.modoRolagem; coletarFormFicha(); renderConteudo();
    if (modalAberto() && $("rolag-formula")) modalRolador(fichaAberta ? fichaAberta.jogoId : "");
    return; }
  if (el = alvo("[data-token-pv]")) { const f = estado.fichas.find(x => x.id === tokenSelecionado);
    if (f) { const max = parseInt((f.dados||{}).pv_maximo) || Infinity;
      const novo = Math.max(0, Math.min(max, (parseInt((f.dados||{}).pv_atual)||0) + parseInt(el.dataset.tokenPv)));
      return ajustarTokenRapido("pv_atual", novo); } return; }
  if (el = alvo("[data-ferramenta]")) { ferramentaMesa = el.dataset.ferramenta; return renderConteudo(); }
  if (el = alvo("[data-camada]")) { camadaMesa = el.dataset.camada;
    if (camadaMesa === "mestre" && jogoAberto) { garantirMesa(jogoAberto).mesa.mostrarMestre = true; salvarMeta(); }
    return renderConteudo(); }
  if (el = alvo("[data-zoom]")) { const j = garantirMesa(jogoAberto);
    j.mesa.zoom = Math.max(0.3, Math.min(2.5, j.mesa.zoom * (el.dataset.zoom === "1" ? 1.2 : 0.85)));
    salvarMeta(); return renderConteudo(); }
  if (el = alvo("[data-aba-lateral]")) { abaLateral = el.dataset.abaLateral; return renderConteudo(); }
  if (el = alvo("[data-trocar-cena]")) { jogoAberto.cenaAtualId = el.dataset.trocarCena; tokenSelecionado = null;
    salvarMeta(); return renderConteudo(); }
  if (alvo("[data-nova-cena]")) return modalNovaCena(jogoAberto);
  if (el = alvo("[data-excluir-cena]")) { const j = garantirMesa(jogoAberto);
    const cena = j.cenas.find(c => c.id === el.dataset.excluirCena);
    if (!confirm(`Excluir a cena “${cena ? cena.nome : ""}” com seus desenhos e posições de token?`)) return;
    j.cenas = j.cenas.filter(c => c.id !== el.dataset.excluirCena);
    if (j.cenaAtualId === el.dataset.excluirCena) j.cenaAtualId = j.cenas[0].id;
    salvarMeta(); status("Cena excluída."); return renderConteudo(); }
  if (alvo("[data-renomear-cena]")) { const cena = cenaAtual(jogoAberto);
    const nome = prompt("Nome da cena:", cena.nome);
    if (nome && nome.trim()) { cena.nome = nome.trim(); salvarMeta(); renderConteudo(); } return; }
  if (alvo("[data-limpar-desenhos]")) { const cena = cenaAtual(jogoAberto);
    if (!confirm("Limpar desenhos e textos desta cena? Os tokens ficam.")) return;
    cena.desenhos = []; cena.textos = []; salvarMeta(); return renderConteudo(); }
  if (alvo("[data-salvar-config-mesa]")) { const j = garantirMesa(jogoAberto), cena = cenaAtual(j);
    cena.fundo = ($("cfg-fundo") || {}).value.trim();
    j.mesa.quadrado = Math.max(30, Math.min(160, parseInt(($("cfg-quadrado") || {}).value) || 70));
    j.mesa.grade = !!($("cfg-grade") || {}).checked;
    j.mesa.mostrarMestre = !!($("cfg-mestre") || {}).checked;
    salvarMeta(); status("Mesa atualizada."); return renderConteudo(); }
  if (alvo("[data-nova-tabela]")) return modalNovaTabela(jogoAberto);
  if (el = alvo("[data-rolar-tabela]")) { const t = jogoAberto.tabelas[parseInt(el.dataset.rolarTabela)];
    if (t && t.itens.length) { const item = t.itens[Math.floor(Math.random() * t.itens.length)];
      chatStore.set(jogoAberto.id, [...chatStore.get(jogoAberto.id),
        { autor: "Tabela · " + t.nome, texto: item, em: new Date().toISOString() }]);
      abaLateral = "chat"; status(`${t.nome}: ${item}`); renderConteudo(); } return; }
  if (el = alvo("[data-excluir-tabela]")) { const t = jogoAberto.tabelas[parseInt(el.dataset.excluirTabela)];
    if (!confirm(`Excluir a tabela “${t ? t.nome : ""}”?`)) return;
    jogoAberto.tabelas.splice(parseInt(el.dataset.excluirTabela), 1); salvarMeta(); return renderConteudo(); }
  if (el = alvo("[data-vista]")) { vista = el.dataset.vista; jogoAberto = null; fichaAberta = null;
    filtros.busca = ""; filtros.sistema = ""; filtros.jogo = "";
    document.body.classList.remove("sidebar-aberta"); renderConteudo(); return; }
  if (alvo("[data-voltar-biblioteca]")) { fichaAberta = null; jogoAberto = null; vista = "geral"; renderConteudo(); return; }
  if (el = alvo("[data-mover-ficha]")) { const f = estado.fichas.find(x => x.id === el.dataset.moverFicha); if (f) return modalMoverFicha(f); }
  if (alvo("[data-novo-jogo]")) return modalJogo();
  if (el = alvo("[data-novo-personagem]")) return modalPersonagem(el.dataset.novoPersonagem || "");
  if (el = alvo("[data-editar-jogo]")) { e.stopPropagation(); return modalJogo(jogoPorId(el.dataset.editarJogo)); }
  if (el = alvo("[data-convidar]")) return modalConvidar(jogoPorId(el.dataset.convidar));
  if (el = alvo("[data-duplicar-ficha]")) { e.stopPropagation(); return modalDuplicar(estado.fichas.find(f => f.id === el.dataset.duplicarFicha)); }
  if (el = alvo("[data-exportar-ficha]")) { e.stopPropagation(); return exportarFicha(estado.fichas.find(f => f.id === el.dataset.exportarFicha)); }
  if (el = alvo("[data-arquivar-jogo]")) { e.stopPropagation(); const j = jogoPorId(el.dataset.arquivarJogo); if (!j) return;
    fecharMenuContexto();
    if (j.arquivado) { j.arquivado = false; salvarMeta();
      status(`Jogo “${j.nome}” desarquivado.`); return renderConteudo(); }
    confirmarArquivarExcluir("arquivar", [j], []); return; }
  if (el = alvo("[data-arquivar-ficha]")) { e.stopPropagation(); const f = estado.fichas.find(x => x.id === el.dataset.arquivarFicha); if (!f) return;
    fecharMenuContexto();
    if (f.arquivada) { f.arquivada = false; salvarMeta();
      status(`Ficha de ${f.nome} desarquivada.`); return renderConteudo(); }
    confirmarArquivarExcluir("arquivar", [], [f]); return; }
  if (el = alvo("[data-excluir-ficha]")) { e.stopPropagation();
    const f = estado.fichas.find(x => x.id === el.dataset.excluirFicha); if (!f) return;
    fecharMenuContexto(); confirmarArquivarExcluir("excluir", [], [f]); return; }
  if (el = alvo("[data-excluir-jogo]")) { e.stopPropagation(); const j = jogoPorId(el.dataset.excluirJogo); if (!j) return;
    fecharMenuContexto(); confirmarArquivarExcluir("excluir", [j], []); return; }
  if (el = alvo("[data-restaurar]")) { const [tipo, id] = el.dataset.restaurar.split(":");
    const item = tipo === "jogo" ? jogoPorId(id) : estado.fichas.find(f => f.id === id);
    if (tipo === "jogo") item.arquivado = false; else item.arquivada = false;
    salvarMeta(); status("Restaurado para a biblioteca."); return renderConteudo(); }
  if (el = alvo("[data-excluir-definitivo]")) { const [tipo, id] = el.dataset.excluirDefinitivo.split(":");
    const item = tipo === "jogo" ? jogoPorId(id) : estado.fichas.find(f => f.id === id); if (!item) return;
    confirmarArquivarExcluir("excluir", tipo === "jogo" ? [item] : [], tipo === "ficha" ? [item] : []);
    return; }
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
  if (alvo("[data-descanso-curto]")) { coletarFormFicha(); return modalDescansoCurto(fichaAberta); }
  if (alvo("[data-descanso-longo]")) { coletarFormFicha(); const d = fichaAberta.dados;
    if (d.pv_maximo) d.pv_atual = d.pv_maximo;
    d.pv_temporario = 0; d.morte_sucessos = 0; d.morte_falhas = 0;
    const espacos = espacosLista(d); espacos.forEach(e => e.usados = 0); d.pacto_usados = 0;
    d.espacos_json = JSON.stringify(espacos);
    const totalDados = parseInt(String(d.dado_vida || "").match(/^(\d+)/)?.[1]) || parseInt(d.nivel) || 1;
    d.dados_vida_usados = Math.max(0, (parseInt(d.dados_vida_usados) || 0) - Math.max(1, Math.floor(totalDados / 2)));
    d.dados_vida_usados_json = "{}";
    registrarLog(fichaAberta, "descanso", "Descanso longo: PV, espaços de magia e dados de vida restaurados.");
    status("Descanso longo: PV e espaços de magia restaurados."); agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-adicionar-ataque]")) { coletarFormFicha();
    const a = ataquesLista(fichaAberta.dados); a.push({ nome: "", bonus: "", dano: "", tipo: "" });
    fichaAberta.dados.ataques_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-remover-ataque]")) { coletarFormFicha();
    const a = ataquesLista(fichaAberta.dados); a.splice(parseInt(el.dataset.removerAtaque), 1);
    fichaAberta.dados.ataques_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-adicionar-item]")) { coletarFormFicha(); return modalAdicionarItem(fichaAberta); }
  if (alvo("[data-item-avulso]")) { coletarFormFicha();
    modalDescricaoItem(fichaAberta, "Item avulso (linha editável)", async descricao => {
      const a = itensLista(fichaAberta.dados);
      a.push({ nome: "", qtd: 1, peso: "", observacao: descricao || "", descricao_adicao: descricao || "",
        origem: "Adicionado manualmente", pago: "", valor_pago: "", fonte: "Meus conteúdos",
        data_aquisicao: new Date().toISOString().slice(0,10) });
      registrarLog(fichaAberta, "equipamento", "Item avulso adicionado à mochila." +
        (descricao ? ` Como foi adicionado: ${descricao}` : ""));
      fichaAberta.dados.itens_json = JSON.stringify(a); retornoModalItens = false;
      agendarAutosave(); renderConteudo();
    });
    return; }
  if (alvo("[data-novo-item]")) { coletarFormFicha(); return modalNovoItem(fichaAberta); }
  if (el = alvo("[data-comprar-item-modal]")) { coletarFormFicha();
    const [idx, pago] = el.dataset.comprarItemModal.split(":");
    comprarItemLoja(fichaAberta, pago === "sim", parseInt(idx), parseInt(($("loja-qtd") || {}).value) || 1);
    return; }
  if (el = alvo("[data-adicionar-item-usuario]")) { coletarFormFicha();
    const item = itensUsuario(fichaAberta)[parseInt(el.dataset.adicionarItemUsuario)];
    if (item) {
      const qtd = Math.max(1, parseInt(($("loja-qtd") || {}).value) || 1);
      modalDescricaoItem(fichaAberta, `${item.nome} × ${qtd}`, async descricao => {
        const a = itensLista(fichaAberta.dados);
        a.push({ nome: item.nome, qtd, peso: item.peso || "", observacao: item.observacao || "",
          origem: "Catálogo criado por você", pago: "", valor_pago: "",
          fonte: item.fonte || "Meus conteúdos", data_aquisicao: new Date().toISOString().slice(0,10) });
        fichaAberta.dados.itens_json = JSON.stringify(a);
        registrarLog(fichaAberta, "equipamento", `Item adicionado: ${item.nome} × ${qtd} (Meus conteúdos).`);
        registrarDescricaoItem(fichaAberta, item.nome, descricao);
        agendarAutosave(); renderConteudo(); status(`“${item.nome}” entrou na mochila.`);
        if (retornoModalItens) setTimeout(() => modalAdicionarItem(fichaAberta), 0);
      });
    }
    return; }
  if (el = alvo("[data-excluir-item-usuario]")) { coletarFormFicha();
    const meus = itensUsuario(fichaAberta);
    const fora = meus.splice(parseInt(el.dataset.excluirItemUsuario), 1)[0];
    fichaAberta.dados.itens_usuario_json = JSON.stringify(meus);
    if (fora) registrarLog(fichaAberta, "equipamento", `Item criado excluído do catálogo: ${fora.nome}.`);
    agendarAutosave(); renderConteudo();
    if (modalAberto()) modalAdicionarItem(fichaAberta);
    return; }
  if (el = alvo("[data-remover-item]")) { coletarFormFicha();
    const a = itensLista(fichaAberta.dados); const removido = a.splice(parseInt(el.dataset.removerItem), 1)[0];
    if (removido && removido.nome) registrarLog(fichaAberta, "equipamento", `Item removido da mochila: ${removido.nome}.`);
    fichaAberta.dados.itens_json = JSON.stringify(a); agendarAutosave(); return renderConteudo(); }
  if (alvo("[data-abrir-adicionar-magia]")) { coletarFormFicha(); return modalAdicionarMagia(fichaAberta); }
  if (alvo("[data-nova-magia]")) { coletarFormFicha(); return modalNovaMagia(fichaAberta); }
  if (el = alvo("[data-adicionar-magia]")) { coletarFormFicha();
    const buscaMag = ($("busca-magia") || {}).value || "";
    const destinoMag = ($("destino-magia") || {}).value || "";
    adicionarMagia(fichaAberta, el.dataset.adicionarMagia, destinoMag || undefined);
    if (modalAberto()) modalAdicionarMagia(fichaAberta, buscaMag);
    return; }
  if (el = alvo("[data-remover-magia]")) { coletarFormFicha(); removerMagia(fichaAberta, el.dataset.removerMagia); return; }
  if (el = alvo("[data-excluir-magia-usuario]")) { coletarFormFicha();
    const buscaMag = ($("busca-magia") || {}).value || "";
    const minhas = magiasUsuario(fichaAberta).filter(m => m.nome !== el.dataset.excluirMagiaUsuario);
    fichaAberta.dados.magias_usuario_json = JSON.stringify(minhas);
    registrarLog(fichaAberta, "magia", `Magia criada excluída do catálogo: ${el.dataset.excluirMagiaUsuario}.`);
    agendarAutosave(); renderConteudo();
    if (modalAberto()) modalAdicionarMagia(fichaAberta, buscaMag);
    return; }
  if (el = alvo("[data-conjurar-nivel]")) { coletarFormFicha(); return modalConjurar(fichaAberta, parseInt(el.dataset.conjurarNivel), false); }
  if (alvo("[data-conjurar-pacto]")) { coletarFormFicha();
    const pactoAtual = jsonSeguro(fichaAberta.dados.espacos_pacto_json, {});
    return modalConjurar(fichaAberta, parseInt(pactoAtual.circulo) || 1, true); }
  if (el = alvo("[data-conjurar-magia]")) {
    conjurarMagia(fichaAberta, el.dataset.conjurarMagia, parseInt(el.dataset.conjurarEspaco), el.dataset.pactoConjuracao === "1");
    return; }
  if (alvo("[data-limpar-filtro-anotacoes]")) { filtroAnotacoes = { modo: "", data: "", de: "", ate: "" }; return renderConteudo(); }
  if (alvo("[data-nova-anotacao]")) { coletarFormFicha(); return modalAnotacao(fichaAberta); }
  if (el = alvo("[data-editar-anotacao]")) { coletarFormFicha(); return modalAnotacao(fichaAberta, el.dataset.editarAnotacao); }
  if (el = alvo("[data-excluir-anotacao]")) { coletarFormFicha();
    const lista = anotacoesLista(fichaAberta);
    const nota = lista.find(a => a.id === el.dataset.excluirAnotacao);
    abrirModal("Excluir anotação", `<p>Excluir a anotação <b>${esc(nota ? nota.titulo || "sem título" : "")}</b>?</p>
      <p class="muted">${esc(nota ? String(nota.texto).slice(0, 160) : "")}</p>`,
      async () => {
        salvarAnotacoes(fichaAberta, lista.filter(a => a.id !== el.dataset.excluirAnotacao));
        registrarLog(fichaAberta, "nota", `Anotação excluída: ${nota ? nota.titulo || "sem título" : ""}.`);
        agendarAutosave(); renderConteudo(); status("Anotação excluída.");
      }, "Excluir anotação", { confirmacao: true, focoCancelar: true, classeEnviar: "perigo" });
    return; }
  if (alvo("[data-escolher-antecedente]")) { coletarFormFicha(); return modalAntecedente(fichaAberta); }
  if (el = alvo("[data-origem-talento]")) { coletarFormFicha(); return modalOrigemTalento(fichaAberta, parseInt(el.dataset.origemTalento)); }
  if (alvo("[data-editar-retrato]")) { coletarFormFicha(); return modalRetrato(fichaAberta); }
  if (alvo("[data-passar-nivel]")) { coletarFormFicha(); return modalPassarNivel(fichaAberta); }
  if (el = alvo("[data-guia-flutuante]")) { coletarFormFicha(); alternarGuiaFlutuante(el.dataset.guiaFlutuante); return; }
  if (alvo("[data-guia-alternar]")) { coletarFormFicha();
    if (guiaRecolhido.has(fichaAberta.id)) guiaRecolhido.delete(fichaAberta.id); else guiaRecolhido.add(fichaAberta.id);
    return renderConteudo(); }
  if (el = alvo("[data-pendencia]")) { coletarFormFicha();
    if (el.dataset.pendencia.endsWith(":retrato")) return modalRetrato(fichaAberta);
    const [aba, campoP] = el.dataset.pendencia.split(":");
    abaFicha = aba; renderConteudo();
    const alvoCampo = campoP && document.querySelector(`[name="${campoP}"]`);
    if (alvoCampo) { alvoCampo.scrollIntoView({ behavior: "smooth", block: "center" }); alvoCampo.focus(); }
    return; }
  if (alvo("[data-rolar-atributos]")) { coletarFormFicha(); rolarAtributos(fichaAberta); return; }
  if (alvo("[data-aplicar-rolagem]")) { coletarFormFicha(); aplicarRolagemAtributos(fichaAberta); return; }
  if (el = alvo("[data-compra-delta]")) { coletarFormFicha();
    const [k, delta] = el.dataset.compraDelta.split(":"); ajustarCompra(fichaAberta, k, parseInt(delta)); return; }
  if (alvo("[data-comprar-item]")) { coletarFormFicha(); comprarItemLoja(fichaAberta, true); return; }
  if (alvo("[data-adicionar-sem-pagar]")) { coletarFormFicha(); comprarItemLoja(fichaAberta, false); return; }
  if (el = alvo("[data-comprar-kit]")) { coletarFormFicha(); comprarKit(fichaAberta, parseInt(el.dataset.comprarKit)); return; }
  if (alvo("[data-adicionar-classe]")) { coletarFormFicha();
    const classes = classesFicha(fichaAberta); classes.push({ classe: "Guerreiro", nivel: 1, dado: 10 });
    fichaAberta.dados.classes_json = JSON.stringify(classes); agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-remover-classe]")) { coletarFormFicha();
    const classes = classesFicha(fichaAberta); const fora = classes.splice(parseInt(el.dataset.removerClasse), 1)[0];
    fichaAberta.dados.classes_json = JSON.stringify(classes);
    registrarLog(fichaAberta, "configuracao", `Classe removida da ficha: ${fora ? fora.classe : ""}.`);
    agendarAutosave(); return renderConteudo(); }
  if (el = alvo("[data-aba]")) { // preserva o que foi digitado na aba atual
    coletarFormFicha();
    abaFicha = el.dataset.aba; renderConteudo();
    const formAba = $("form-ficha");
    if (formAba && formAba.scrollIntoView) formAba.scrollIntoView({ behavior: "smooth", block: "start" });
    return; }
  if (alvo("[data-voltar-jogos]")) { jogoAberto = null; vista = "jogos"; return renderConteudo(); }
  if (el = alvo("[data-selecionar-ficha],[data-selecionar-jogo]")) return;
  if (el = alvo("[data-abrir-ficha]")) { ancoraSelecao = { tipo: "ficha", id: el.dataset.abrirFicha }; focoExplorador = { tipo: "ficha", id: el.dataset.abrirFicha }; return abrirFicha(el.dataset.abrirFicha); }
  if (el = alvo("[data-abrir-jogo]")) { ancoraSelecao = { tipo: "jogo", id: el.dataset.abrirJogo }; focoExplorador = { tipo: "jogo", id: el.dataset.abrirJogo }; const j = jogoPorId(el.dataset.abrirJogo);
    if (j) { jogoAberto = j; fichaAberta = null; renderConteudo(); window.scrollTo({ top: 0 }); } return; }
});
document.addEventListener("change", e => {
  const circuloPericia = e.target.closest("[data-pericia-flag]");
  if (circuloPericia && fichaAberta) {
    const [p, tipo] = circuloPericia.dataset.periciaFlag.split(":");
    definirFlagPericia(fichaAberta.dados, p, tipo, circuloPericia.checked);
    aplicarCombateAutomatico(fichaAberta); atualizarDerivados(); atualizarGuia(); agendarAutosave();
    return;
  }
  const caixaJogo = e.target.closest("[data-selecionar-jogo]");
  if (caixaJogo) {
    if (caixaJogo.checked) jogosSelecionados.add(caixaJogo.dataset.selecionarJogo);
    else jogosSelecionados.delete(caixaJogo.dataset.selecionarJogo);
    ancoraSelecao = { tipo: "jogo", id: caixaJogo.dataset.selecionarJogo };
    const item = caixaJogo.closest(".exp-item");
    if (item) item.classList.toggle("exp-selecionado", caixaJogo.checked);
    atualizarSelecao(); return;
  }
  const caixa = e.target.closest("[data-selecionar-ficha]"); if (!caixa) return;
  if (caixa.checked) fichasSelecionadas.add(caixa.dataset.selecionarFicha); else fichasSelecionadas.delete(caixa.dataset.selecionarFicha);
  ancoraSelecao = { tipo: "ficha", id: caixa.dataset.selecionarFicha };
  const itemFicha = caixa.closest(".exp-item");
  if (itemFicha) itemFicha.classList.toggle("exp-selecionado", caixa.checked);
  atualizarSelecao();
});
document.addEventListener("keydown", e => {
  if (menuCtxAberto) {
    if (e.key === "Escape") { fecharMenuContexto(); return; }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      const botoes = [...document.querySelectorAll("#menu-contexto button[role=menuitem]:not(.hidden)")];
      const visiveis = botoes.filter(b => !b.closest(".hidden"));
      const i = visiveis.indexOf(document.activeElement);
      const prox = e.key === "ArrowDown" ? visiveis[(i + 1) % visiveis.length]
        : visiveis[(i - 1 + visiveis.length) % visiveis.length];
      if (prox) prox.focus();
      return;
    }
  }
  if (e.key === "Escape") fecharModal();
  // Ctrl/Cmd+A seleciona todos os itens visiveis da biblioteca (respeita
  // busca/filtro porque le a grade renderizada; pastas e fichas cada uma
  // no seu grupo, compartilhado fora). Digitando, com modal aberto ou
  // editando ficha/mesa, nao intercepta: seleciona o texto normalmente.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
      String(e.key || "").toLowerCase() === "a") {
    const digitandoA = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || "") ||
      (e.target && e.target.isContentEditable) ||
      /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "") ||
      (document.activeElement && document.activeElement.isContentEditable);
    const modalAbertoA = !$("hub-modal").classList.contains("hidden");
    const naBibliotecaA = !jogoAberto && !fichaAberta &&
      ["geral", "jogos", "fichas"].includes(vista) &&
      !$("app").classList.contains("hidden");
    if (!digitandoA && !modalAbertoA && naBibliotecaA) {
      e.preventDefault();
      fecharMenuContexto();
      jogosSelecionados.clear(); fichasSelecionadas.clear();
      document.querySelectorAll("#hub-conteudo .exp-item[data-ctx-tipo]").forEach(item => {
        if (item.dataset.ctxTipo === "jogo") jogosSelecionados.add(item.dataset.ctxId);
        else if (item.dataset.ctxTipo === "ficha") fichasSelecionadas.add(item.dataset.ctxId);
      });
      sincronizarSelecaoVisual();
      return;
    }
  }
  // Delete arquiva os selecionados; Shift+Delete exclui permanente
  // (sempre com modal de confirmacao). So na biblioteca, nunca digitando,
  // com modal aberto ou editando ficha/mesa.
  if (e.key === "Delete" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
    const digitandoDelete = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || "") ||
      (e.target && e.target.isContentEditable) ||
      /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "");
    const modalAberto = !$("hub-modal").classList.contains("hidden");
    const naBiblioteca = !jogoAberto && !fichaAberta &&
      ["geral", "jogos", "fichas"].includes(vista) &&
      !$("app").classList.contains("hidden");
    if (!digitandoDelete && !modalAberto && naBiblioteca) {
      e.preventDefault();
      fecharMenuContexto();
      if (!jogosSelecionados.size && !fichasSelecionadas.size) {
        status("Selecione jogos ou fichas primeiro: Delete arquiva, Shift+Delete exclui.");
      } else if (e.shiftKey) excluirSelecionados();
      else arquivarSelecionados();
      return;
    }
  }
  const digitando = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || "");
  if (jogoAberto && !fichaAberta && !digitando) {
    if (e.key === "/") { e.preventDefault(); abaLateral = "chat"; renderConteudo();
      const c = $("chat-texto"); if (c) c.focus(); return; }
    const ferramentas = ["selecionar","mover","regua","desenhar","texto"];
    if (["1","2","3","4","5"].includes(e.key)) { ferramentaMesa = ferramentas[parseInt(e.key)-1]; renderConteudo(); return; }
  }
  if (e.key === "Enter" && e.target.matches && e.target.matches("[data-abrir-jogo],[data-abrir-ficha]")) e.target.click();
});


// ---------- teclado estilo Windows: F2, Ctrl+C/X/V/Z, setas, Enter ----------
// So na biblioteca (geral/jogos/fichas); Ctrl+V tambem dentro de um jogo
// (cola/movimenta para ele). Nunca digitando, com modal/menu aberto ou
// editando ficha/mesa (exceto o Ctrl+V de destino acima).
function itensGradeExplorador() {
  return [...document.querySelectorAll("#hub-conteudo .exp-item[data-ctx-tipo]")]
    .filter(x => ["jogo", "ficha"].includes(x.dataset.ctxTipo));
}
function focarItemExplorador(item, selecionarSozinho) {
  if (!item) return;
  focoExplorador = { tipo: item.dataset.ctxTipo, id: item.dataset.ctxId };
  if (selecionarSozinho) {
    jogosSelecionados.clear(); fichasSelecionadas.clear();
    (focoExplorador.tipo === "jogo" ? jogosSelecionados : fichasSelecionadas).add(focoExplorador.id);
    ancoraSelecao = { ...focoExplorador };
  }
  sincronizarSelecaoVisual();
  if (item.focus) item.focus({ preventScroll: true });
  if (item.scrollIntoView) item.scrollIntoView({ block: "nearest" });
}
function selecionarIntervaloAte(item) {
  const itens = itensGradeExplorador();
  const iAtual = itens.indexOf(item);
  let iAncora = ancoraSelecao
    ? itens.findIndex(x => x.dataset.ctxTipo === ancoraSelecao.tipo && x.dataset.ctxId === ancoraSelecao.id)
    : -1;
  if (iAncora < 0) iAncora = iAtual;
  jogosSelecionados.clear(); fichasSelecionadas.clear();
  itens.slice(Math.min(iAncora, iAtual), Math.max(iAncora, iAtual) + 1).forEach(x => {
    (x.dataset.ctxTipo === "jogo" ? jogosSelecionados : fichasSelecionadas).add(x.dataset.ctxId);
  });
  focoExplorador = { tipo: item.dataset.ctxTipo, id: item.dataset.ctxId };
  sincronizarSelecaoVisual();
  if (item.focus) item.focus({ preventScroll: true });
  if (item.scrollIntoView) item.scrollIntoView({ block: "nearest" });
}
function vizinhoGrade(item, direcao) {
  const itens = itensGradeExplorador();
  const i = itens.indexOf(item);
  if (i < 0) return itens[0] || null;
  if (direcao === "esquerda") return itens[i - 1] || item;
  if (direcao === "direita") return itens[i + 1] || item;
  // cima/baixo pela posicao visual: linha vizinha, coluna mais perto
  const r = item.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const candidatos = itens.filter(x => x !== item).map(x => {
    const q = x.getBoundingClientRect();
    return { x, cx: q.left + q.width / 2, cy: q.top + q.height / 2 };
  }).filter(c => direcao === "baixo" ? c.cy > cy + 4 : c.cy < cy - 4);
  if (!candidatos.length) // sem layout (ou lista de 1 coluna): anterior/proximo
    return itens[direcao === "baixo" ? i + 1 : i - 1] || item;
  const linhaAlvo = direcao === "baixo"
    ? Math.min(...candidatos.map(c => c.cy)) : Math.max(...candidatos.map(c => c.cy));
  return candidatos.filter(c => Math.abs(c.cy - linhaAlvo) <= 4)
    .sort((a, b) => Math.abs(a.cx - cx) - Math.abs(b.cx - cx))[0].x;
}
document.addEventListener("keydown", async e => {
  const alvoEl = e.target || {};
  const digitando = /INPUT|TEXTAREA|SELECT/.test(alvoEl.tagName || "") || alvoEl.isContentEditable ||
    /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || "") ||
    (document.activeElement && document.activeElement.isContentEditable);
  const modalAberto = !$("hub-modal").classList.contains("hidden");
  const appAberto = !$("app").classList.contains("hidden");
  if (!appAberto || digitando || modalAberto || fichaAberta || menuCtxAberto) return;
  const naBiblioteca = !jogoAberto && ["geral", "jogos", "fichas"].includes(vista);
  const tecla = String(e.key || "").toLowerCase();
  const comCtrl = (e.ctrlKey || e.metaKey) && !e.altKey;
  if (comCtrl && tecla === "v" && (naBiblioteca || jogoAberto)) {
    e.preventDefault(); await colarTransferencia(); return;
  }
  if (!naBiblioteca) return;
  if (e.key === "Escape" && cancelarRecorte()) { e.preventDefault(); return; }
  if (comCtrl && !e.shiftKey && tecla === "c") {
    const selTexto = window.getSelection && String(window.getSelection() || "");
    if (selTexto && !alvoEl.closest?.(".exp-item")) return; // copiar texto da pagina
    e.preventDefault(); copiarRecortar("copiar"); return;
  }
  if (comCtrl && !e.shiftKey && tecla === "x") {
    e.preventDefault(); copiarRecortar("recortar"); return;
  }
  if (comCtrl && !e.shiftKey && tecla === "z") {
    e.preventDefault(); await desfazerUltimaAcao(); return;
  }
  if (e.key === "F2" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const { jogos, fichas } = itensSelecionados();
    const alvoRenomear = (jogos.length + fichas.length === 1)
      ? { tipo: jogos.length ? "jogo" : "ficha", id: (jogos[0] || fichas[0]).id }
      : focoExplorador;
    if (alvoRenomear) {
      e.preventDefault();
      focoExplorador = alvoRenomear;
      iniciarRenomear(alvoRenomear.tipo, alvoRenomear.id);
    } else status("Selecione um jogo ou ficha para renomear com F2.");
    return;
  }
  const setas = { ArrowLeft: "esquerda", ArrowRight: "direita", ArrowUp: "cima", ArrowDown: "baixo" };
  if (setas[e.key] && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const itens = itensGradeExplorador(); if (!itens.length) return;
    e.preventDefault();
    let atual = focoExplorador
      ? itens.find(x => x.dataset.ctxTipo === focoExplorador.tipo && x.dataset.ctxId === focoExplorador.id)
      : null;
    if (!atual && document.activeElement && document.activeElement.classList &&
        document.activeElement.classList.contains("exp-item")) atual = document.activeElement;
    if (!atual) { focarItemExplorador(itens[0], !e.shiftKey); return; }
    const vizinho = vizinhoGrade(atual, setas[e.key]);
    if (e.shiftKey) selecionarIntervaloAte(vizinho);
    else focarItemExplorador(vizinho, true);
    return;
  }
  if ((e.key === "Home" || e.key === "End") && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const itens = itensGradeExplorador(); if (!itens.length) return;
    e.preventDefault();
    const alvoItem = e.key === "Home" ? itens[0] : itens[itens.length - 1];
    if (e.shiftKey) selecionarIntervaloAte(alvoItem);
    else focarItemExplorador(alvoItem, true);
    return;
  }
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    // se o foco do DOM ja esta num item, o handler existente abre no clique
    if (alvoEl.matches && alvoEl.matches("[data-abrir-jogo],[data-abrir-ficha]")) return;
    const { jogos, fichas } = itensSelecionados();
    const abrir = focoExplorador ||
      (jogos.length + fichas.length === 1
        ? { tipo: jogos.length ? "jogo" : "ficha", id: (jogos[0] || fichas[0]).id } : null);
    if (abrir) {
      e.preventDefault();
      ancoraSelecao = { ...abrir };
      if (abrir.tipo === "jogo") {
        const j = jogoPorId(abrir.id);
        if (j) { jogoAberto = j; fichaAberta = null; renderConteudo(); window.scrollTo({ top: 0 }); }
      } else await abrirFicha(abrir.id);
    }
  }
});


// ---------- pilha 5 itens: rota hash, retrato com corte, passar de nivel ----------
// Rota: site estatico no GitHub Pages nao tem servidor para caminho limpo
// (refresh em /ficha/x daria 404), entao hash routing: #/ficha/<id>-<slug>,
// #/mesa/<id>-<slug>, #/biblioteca[/vista]. O id estavel manda; o slug e
// legivel e pode mudar ao renomear sem quebrar link antigo.
const slugDe = nome => String(nome || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "sem-nome";
let aplicandoRota = false;
function rotaDaVista() {
  if (fichaAberta) return `#/ficha/${fichaAberta.id}-${slugDe(fichaAberta.nome)}${abaFicha !== "ficha" ? "/" + abaFicha : ""}`;
  if (jogoAberto) return `#/mesa/${jogoAberto.id}-${slugDe(jogoAberto.nome)}`;
  return vista === "geral" ? "#/biblioteca" : `#/biblioteca/${vista}`;
}
function sincronizarRota(replace) {
  if (aplicandoRota || !$("app") || $("app").classList.contains("hidden")) return;
  const alvoRota = rotaDaVista();
  if (location.hash === alvoRota) return;
  const mesmoItem = /^#\/(ficha|mesa)\/([^/]+)/.exec(location.hash || "") &&
    (location.hash.includes(fichaAberta ? fichaAberta.id : jogoAberto ? jogoAberto.id : "\0"));
  if (replace || mesmoItem) history.replaceState(null, "", alvoRota);
  else location.hash = alvoRota;
  document.title = fichaAberta ? `${fichaAberta.nome} · Fichas RPG`
    : jogoAberto ? `${jogoAberto.nome} · Mesa · Fichas RPG` : "Fichas RPG";
}
function itemDaRota(segmento, itens) {
  if (!segmento) return null;
  const dec = decodeURIComponent(segmento);
  return itens.filter(i => dec === i.id || dec.startsWith(i.id + "-"))
    .sort((a, b) => b.id.length - a.id.length)[0] || null;
}
async function aplicarRota() {
  const m = /^#\/(biblioteca|ficha|jogo|mesa)(?:\/([^/]+))?(?:\/([^/]+))?/.exec(location.hash || "");
  if (!m || !$("app") || $("app").classList.contains("hidden")) return false;
  if (location.hash === rotaDaVista() && $("hub-conteudo").innerHTML) return true; // ja estamos nela (push nosso)
  aplicandoRota = true;
  try {
    if (m[1] === "ficha") {
      const f = itemDaRota(m[2], estado.fichas);
      if (!f) { status("Ficha do link não encontrada nesta conta/biblioteca."); fichaAberta = null; jogoAberto = null; vista = "geral"; renderConteudo(); return true; }
      await abrirFicha(f.id, m[3]);
    } else if (m[1] === "jogo" || m[1] === "mesa") {
      const j = itemDaRota(m[2], estado.jogos);
      if (!j) { status("Jogo do link não encontrado nesta conta/biblioteca."); jogoAberto = null; fichaAberta = null; vista = "geral"; renderConteudo(); return true; }
      jogoAberto = j; fichaAberta = null; renderConteudo(); window.scrollTo({ top: 0 });
    } else {
      fichaAberta = null; jogoAberto = null;
      vista = ["geral","jogos","compartilhados","fichas","arquivados"].includes(m[2]) ? m[2] : "geral";
      renderConteudo();
    }
    return true;
  } finally { aplicandoRota = false; sincronizarRota(true); }
}
window.addEventListener("hashchange", () => { if (!aplicandoRota) aplicarRota(); });

// Retrato com corte: upload ou URL, arrastar + zoom, previa no canvas.
// Salva data URL reduzida (<= ~45 mil caracteres, limite de celula do
// Sheets); logado vai na planilha da ficha, sem Drive separado por ora.
function modalRetrato(f) {
  if (!f) return;
  const estadoCorte = { img: null, zoom: 1, ox: 0, oy: 0, remover: false, urlOriginal: "", contaminada: false };
  abrirModal("Imagem do personagem", `<div class="campos">
    <label class="campo largo"><span>Enviar imagem do aparelho</span><input type="file" id="retrato-arquivo" accept="image/*"></label>
    <label class="campo largo"><span>Ou cole o endereço (URL) da imagem</span>
      <span style="display:flex;gap:8px"><input id="retrato-url" placeholder="https://…" value="${/^https?:/.test(f.dados.retrato || "") ? esc(f.dados.retrato) : ""}">
      <button type="button" class="btn" id="retrato-carregar-url">Carregar</button></span></label></div>
    <div class="corte-area"><canvas id="corte-canvas" width="320" height="320" aria-label="Prévia do corte do retrato"></canvas>
    <label class="campo" style="width:min(320px,80vw)"><span>Zoom</span><input type="range" id="corte-zoom" min="1" max="3" step="0.01" value="1"></label>
    <p class="muted" style="margin:0">Arraste a imagem para escolher a parte que fica dentro do quadro.</p></div>
    <div class="hub-acoes"><button type="button" class="btn perigo" id="retrato-remover">Remover imagem</button></div>
    <p class="muted">${DEMO ? "Demo: a imagem cortada fica salva neste navegador." : "A imagem cortada é reduzida e salva na planilha da ficha, na sua conta Google."}</p>`,
    async () => {
      coletarFormFicha();
      if (estadoCorte.remover) { f.dados.retrato = ""; }
      else if (estadoCorte.img) {
        let salvo = "";
        try {
          const canvas = $("corte-canvas");
          salvo = canvas.toDataURL("image/jpeg", 0.82);
          for (const [tam, q] of [[256, 0.75], [192, 0.68], [160, 0.62]]) {
            if (salvo.length <= 45000) break;
            const c2 = document.createElement("canvas"); c2.width = c2.height = tam;
            c2.getContext("2d").drawImage(canvas, 0, 0, tam, tam);
            salvo = c2.toDataURL("image/jpeg", q);
          }
        } catch (e) { salvo = estadoCorte.urlOriginal; } // URL sem CORS: guarda o endereco
        if (!salvo) throw new Error("Não consegui preparar a imagem. Tente enviar o arquivo.");
        f.dados.retrato = salvo;
      } else {
        const url = ($("retrato-url") || {}).value.trim();
        if (url) f.dados.retrato = url;
        else if (!f.dados.retrato) throw new Error("Envie uma imagem ou cole uma URL primeiro.");
      }
      f.retrato = f.dados.retrato || "";
      salvarMeta(); agendarAutosave(); renderConteudo();
      status(f.retrato ? "Retrato atualizado." : "Retrato removido.");
    }, "Salvar imagem");
  const canvas = $("corte-canvas"), ctx = canvas.getContext("2d");
  const desenhar = () => {
    ctx.fillStyle = "#14181f"; ctx.fillRect(0, 0, 320, 320);
    if (!estadoCorte.img) {
      ctx.fillStyle = "#c69a54"; ctx.font = "700 90px Georgia"; ctx.textAlign = "center";
      ctx.fillText(estadoCorte.remover ? "✕" : (f.nome || "?").trim().charAt(0).toUpperCase(), 160, 190);
      return;
    }
    const img = estadoCorte.img, base = Math.max(320 / img.width, 320 / img.height) * estadoCorte.zoom;
    const w = img.width * base, h = img.height * base;
    estadoCorte.ox = Math.min(0, Math.max(320 - w, estadoCorte.ox));
    estadoCorte.oy = Math.min(0, Math.max(320 - h, estadoCorte.oy));
    ctx.drawImage(img, estadoCorte.ox, estadoCorte.oy, w, h);
  };
  const carregar = (src, urlOriginal) => {
    const img = new Image();
    if (/^https?:/.test(src)) img.crossOrigin = "anonymous";
    img.onload = () => { estadoCorte.img = img; estadoCorte.remover = false; estadoCorte.zoom = 1;
      const base = Math.max(320 / img.width, 320 / img.height);
      estadoCorte.ox = (320 - img.width * base) / 2; estadoCorte.oy = (320 - img.height * base) / 2;
      const z = $("corte-zoom"); if (z) z.value = "1";
      desenhar(); };
    img.onerror = () => {
      if (img.crossOrigin) { const img2 = new Image();
        img2.onload = () => { estadoCorte.img = img2; estadoCorte.contaminada = true; estadoCorte.remover = false; desenhar();
          status("Essa URL não permite corte aqui; ao salvar, guardo o endereço da imagem."); };
        img2.onerror = () => status("Não consegui carregar essa imagem.");
        img2.src = src; return; }
      status("Não consegui carregar essa imagem.");
    };
    estadoCorte.urlOriginal = urlOriginal || "";
    img.src = src;
  };
  if (f.dados.retrato) carregar(f.dados.retrato, /^https?:/.test(f.dados.retrato) ? f.dados.retrato : "");
  else desenhar();
  $("retrato-arquivo").onchange = e => {
    const arq = e.target.files[0]; if (!arq) return;
    const leitor = new FileReader();
    leitor.onload = () => carregar(leitor.result, "");
    leitor.readAsDataURL(arq);
  };
  $("retrato-carregar-url").onclick = () => {
    const url = $("retrato-url").value.trim();
    if (url) carregar(url, url); else status("Cole a URL da imagem primeiro.");
  };
  $("corte-zoom").oninput = e => {
    const novo = parseFloat(e.target.value) || 1, razao = novo / estadoCorte.zoom;
    estadoCorte.ox = 160 - (160 - estadoCorte.ox) * razao;
    estadoCorte.oy = 160 - (160 - estadoCorte.oy) * razao;
    estadoCorte.zoom = novo; desenhar();
  };
  $("retrato-remover").onclick = () => { estadoCorte.remover = true; estadoCorte.img = null; desenhar();
    status("Imagem marcada para remover. Confirme em Salvar imagem."); };
  let arrastando = null;
  canvas.addEventListener("pointerdown", e => { arrastando = { x: e.clientX, y: e.clientY, ox: estadoCorte.ox, oy: estadoCorte.oy };
    canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", e => { if (!arrastando) return;
    const escala = 320 / canvas.getBoundingClientRect().width;
    estadoCorte.ox = arrastando.ox + (e.clientX - arrastando.x) * escala;
    estadoCorte.oy = arrastando.oy + (e.clientY - arrastando.y) * escala;
    desenhar(); });
  ["pointerup", "pointercancel"].forEach(ev => canvas.addEventListener(ev, () => arrastando = null));
}

// Passar de nivel (generico correto com o que o app conhece das classes)
const ESPACOS_CONJURADOR_COMPLETO = [[2],[3],[4,2],[4,3],[4,3,2],[4,3,3],[4,3,3,1],[4,3,3,2],[4,3,3,3,1],[4,3,3,3,2],[4,3,3,3,2,1],[4,3,3,3,2,1],[4,3,3,3,2,1,1],[4,3,3,3,2,1,1],[4,3,3,3,2,1,1,1],[4,3,3,3,2,1,1,1],[4,3,3,3,2,1,1,1,1],[4,3,3,3,3,1,1,1,1],[4,3,3,3,3,2,1,1,1],[4,3,3,3,3,2,2,1,1]];
const ESPACOS_MEIO_CONJURADOR = [[2],[2],[3],[3],[4,2],[4,2],[4,3],[4,3],[4,3,2],[4,3,2],[4,3,3],[4,3,3],[4,3,3,1],[4,3,3,1],[4,3,3,2],[4,3,3,2],[4,3,3,3,1],[4,3,3,3,1],[4,3,3,3,2],[4,3,3,3,2]];
function espacosParaNivel(classe, nivel) {
  if (["Bardo","Clérigo","Druida","Feiticeiro","Mago"].includes(classe)) return ESPACOS_CONJURADOR_COMPLETO[nivel - 1] || [];
  if (["Paladino","Patrulheiro"].includes(classe)) return ESPACOS_MEIO_CONJURADOR[nivel - 1] || [];
  if (classe === "Bruxo") {
    const qtd = nivel >= 17 ? 4 : nivel >= 11 ? 3 : nivel >= 2 ? 2 : 1;
    const circulo = Math.min(5, Math.ceil(nivel / 2));
    return Array.from({ length: circulo }, (_, i) => i === circulo - 1 ? qtd : 0);
  }
  return null;
}
function modalPassarNivel(f) {
  if (!f) return;
  coletarFormFicha();
  const d = f.dados, nivelAtual = Math.min(20, Math.max(1, parseInt(d.nivel) || f.nivel || 1));
  if (nivelAtual >= 20) { status("Nível máximo (20) já alcançado."); return; }
  const novo = nivelAtual + 1, classe = d.classe || f.classe || "";
  const dadoConhecido = DADO_VIDA_CLASSE[classe] || parseInt(String(d.dado_vida || "").match(/d(\d+)/)?.[1]) || 8;
  const con = modNum(d.atributo_constituicao);
  const profNova = 2 + Math.floor((novo - 1) / 4), profAtual = bonusProficiencia(f);
  const espacosNovos = espacosParaNivel(classe, novo);
  let rolagem = null;
  abrirModal(`Passar para o nível ${novo}`, `<div class="campos">
    <label class="campo"><span>Classe</span><input value="${esc(classe || "—")}" disabled></label>
    <label class="campo"><span>Dado de vida</span><select name="dado_vida_nivel">
      ${[6,8,10,12].map(x => `<option value="${x}"${x === dadoConhecido ? " selected" : ""}>d${x}</option>`).join("")}</select></label>
    <label class="campo largo"><span>PV do novo nível</span><select name="modo_pv" id="nivel-modo-pv">
      <option value="media">Média do dado + Constituição (${fmtMod(con)})</option>
      <option value="rolagem">Rolar o dado + Constituição (${fmtMod(con)})</option></select></label></div>
    <div class="hub-acoes"><button type="button" class="btn" id="nivel-rolar">🎲 Rolar dado de vida</button>
      <b id="nivel-resultado" aria-live="polite"></b></div>
    <div class="nivel-resumo"><b>${esc(f.nome)} · nível ${nivelAtual} → ${novo}</b><ul>
      <li>PV máximos: ${parseInt(d.pv_maximo) || "—"} → <span id="nivel-pv-previa">calcular ao confirmar</span></li>
      <li>Bônus de proficiência: ${fmtMod(profAtual)} → ${fmtMod(profNova)}</li>
      ${espacosNovos ? `<li>Espaços de magia (${classe === "Bruxo" ? "pacto" : "tabela da classe"}): ${espacosNovos.map((t, i) => t ? `${i + 1}º: ${t}` : "").filter(Boolean).join(" · ") || "—"}</li>` : ""}
      ${novo === 3 ? "<li>Confira a subclasse da classe neste nível.</li>" : ""}
      ${[4,8,12,16,19].includes(novo) ? "<li>Nível de melhoria de atributo ou talento: escolha e anote na ficha (o app não aplica sozinho).</li>" : ""}
    </ul><p class="muted" style="margin:6px 0 0">Características novas da classe não são aplicadas automaticamente: o catálogo do app só conhece dado de vida e espaços. Anote em Características de classe.</p></div>`,
    async dados => {
      const dado = parseInt(dados.dado_vida_nivel) || dadoConhecido;
      const basePv = dados.modo_pv === "rolagem"
        ? (rolagem !== null && rolagem.dado === dado ? rolagem.valor : 1 + Math.floor(Math.random() * dado))
        : Math.floor(dado / 2) + 1;
      const ganho = Math.max(1, basePv + con) + efeitosTalentos(f).pvPorNivel;
      const antes = JSON.parse(JSON.stringify(f.dados));
      const nivelAntes = f.nivel;
      d.nivel = novo; f.nivel = novo;
      if (parseInt(d.pv_maximo) > 0) { d.pv_maximo = parseInt(d.pv_maximo) + ganho; d.pv_atual = (parseInt(d.pv_atual) || 0) + ganho; }
      else { d.pv_maximo = ganho; d.pv_atual = ganho; }
      d.bonus_proficiencia = profNova;
      d.dado_vida = `${novo}d${dado}`;
      if (espacosNovos) {
        const registro = jsonSeguro(d.auto_valores_json, {});
        delete registro.espacos_auto; d.auto_valores_json = JSON.stringify(registro);
        const atuais = espacosLista(d);
        d.espacos_json = JSON.stringify(Array.from({ length: 9 }, (_, i) => ({
          total: 0, usados: Math.min(parseInt(atuais[i].usados) || 0, 9) })));
        aplicarEspacosAutomaticos(f);
      }
      const historico = jsonSeguro(d.historico_niveis, []);
      historico.push({ de: nivelAtual, para: novo, ganhoPv: ganho, modo: dados.modo_pv, em: new Date().toISOString() });
      d.historico_niveis = JSON.stringify(historico);
      d.anotacoes = [d.anotacoes, `Subiu para o nível ${novo} (+${ganho} PV, proficiência ${fmtMod(profNova)}).`].filter(Boolean).join("\n");
      registrarLog(f, "nivel", `Passou para o nível ${novo} (+${ganho} PV, proficiência ${fmtMod(profNova)}, PV por ${dados.modo_pv === "rolagem" ? "rolagem" : "média"}).`);
      registrarDesfazer(`passar ${f.nome} para o nível ${novo}`, () => {
        f.dados = antes; f.nivel = nivelAntes; agendarAutosave(); renderConteudo();
      });
      agendarAutosave(); renderConteudo();
      mostrarToastDesfazer(`${f.nome} agora é nível ${novo} (+${ganho} PV).`, () => desfazerUltimaAcao());
    }, `Confirmar nível ${novo}`);
  const previa = () => {
    const dado = parseInt(document.querySelector("[name=dado_vida_nivel]").value) || dadoConhecido;
    const modo = $("nivel-modo-pv").value;
    const basePv = modo === "rolagem" ? (rolagem && rolagem.dado === dado ? rolagem.valor : null) : Math.floor(dado / 2) + 1;
    const el = $("nivel-pv-previa");
    if (el) el.textContent = basePv === null ? "role o dado" :
      `${(parseInt(d.pv_maximo) || 0) + Math.max(1, basePv + con)} (+${Math.max(1, basePv + con)})`;
  };
  $("nivel-rolar").onclick = () => {
    const dado = parseInt(document.querySelector("[name=dado_vida_nivel]").value) || dadoConhecido;
    rolagem = { dado, valor: 1 + Math.floor(Math.random() * dado) };
    $("nivel-modo-pv").value = "rolagem";
    $("nivel-resultado").textContent = `d${dado} = ${rolagem.valor} (${fmtMod(con)} CON → +${Math.max(1, rolagem.valor + con)} PV)`;
    previa();
  };
  $("nivel-modo-pv").onchange = previa;
  document.querySelector("[name=dado_vida_nivel]").onchange = previa;
  previa();
}


// ---------- pilha 7: configurações, atributos, perícias, lojinha, descanso, log ----------
// Catálogo parcial e genérico: o app só conhece classes/dado de vida; limites,
// ouro inicial e preços abaixo são os valores padrão usuais, declarados na tela.
const CONFIG_PADRAO = { metodoAtributos: "livre", limitePericias: true,
  pvInicial: "manual", equipamentoInicial: "livre", descansoCurtoModo: "rolagem",
  fontesPermitidas: [...FONTES_CONHECIDAS] };
const LIMITE_PERICIAS_CLASSE = {"Bárbaro":2,"Bardo":3,"Bruxo":2,"Clérigo":2,"Druida":2,"Feiticeiro":2,
  "Guerreiro":2,"Ladino":4,"Mago":2,"Monge":2,"Paladino":2,"Patrulheiro":3};
const OURO_INICIAL_CLASSE = {"Bárbaro":50,"Bardo":125,"Bruxo":100,"Clérigo":125,"Druida":50,"Feiticeiro":75,
  "Guerreiro":125,"Ladino":100,"Mago":100,"Monge":13,"Paladino":125,"Patrulheiro":125};
const CUSTO_COMPRA = {8:0,9:1,10:2,11:3,12:4,13:5,14:7,15:9};
const LOJA_ITENS = [
  ["Mochila",2],["Saco de dormir",1],["Rações (1 dia)",0.5],["Cantil",0.2],["Corda de cânhamo (15 m)",1],
  ["Tocha",0.01],["Kit de curandeiro",5],["Ferramentas de ladrão",25],["Símbolo sagrado",5],["Livro de magias",50],
  ["Adaga",2],["Espada curta",10],["Espada longa",15],["Machado de batalha",10],["Maça",5],["Cajado",0.2],
  ["Arco curto",25],["Arco longo",50],["Flechas (20)",1],["Armadura de couro",10],["Couro batido",45],
  ["Camisão de malha",50],["Escudo",10],["Poção de cura",50]];
const KITS_INICIAIS = [
  { nome: "Kit do explorador", preco: 10, itens: ["Mochila","Saco de dormir","Rações (10 dias)","Cantil","Corda de cânhamo (15 m)","Tochas (10)"] },
  { nome: "Kit do estudioso", preco: 40, itens: ["Mochila","Livro de conhecimento","Tinta e pena","Pergaminhos (10 folhas)","Saquinho de areia","Faca pequena"] },
  { nome: "Kit de sacerdote", preco: 19, itens: ["Mochila","Cobertor","Velas (10)","Caixa de esmolas","Incenso (2 blocos)","Vestimentas"] },
  { nome: "Kit de ladrão", preco: 16, itens: ["Mochila","Esferas de metal (1.000)","Cordão (3 m)","Sino","Velas (5)","Pé de cabra","Martelo e pitões (10)"] },
];
function configFicha(f) {
  const d = (f && f.dados) || {};
  return { ...CONFIG_PADRAO, ...jsonSeguro(d.config_json, {}) };
}
function logFicha(f) { const l = jsonSeguro(((f || {}).dados || {}).log_json, []); return Array.isArray(l) ? l : []; }
function registrarLog(f, tipo, texto) {
  if (!f) return;
  f.dados = f.dados || {};
  const log = logFicha(f);
  log.unshift({ em: new Date().toISOString(), tipo, texto });
  f.dados.log_json = JSON.stringify(log.slice(0, 200));
}
function classesFicha(f) {
  const d = f.dados || {};
  const l = jsonSeguro(d.classes_json, null);
  if (Array.isArray(l) && l.length) return l.map(c => ({ classe: c.classe, nivel: Math.max(1, parseInt(c.nivel) || 1),
    dado: DADO_VIDA_CLASSE[c.classe] || parseInt(c.dado) || 8 }));
  const classe = d.classe || f.classe || "";
  return classe ? [{ classe, nivel: Math.max(1, parseInt(d.nivel) || f.nivel || 1), dado: DADO_VIDA_CLASSE[classe] || 8 }] : [];
}
function periciasProficientes(d) { return PERICIAS.filter(p => d["pericia_" + p] === "sim"); }
function custoCompra(d) {
  return ATRIBUTOS.reduce((s, [k]) => {
    const v = parseInt(d["atributo_" + k]);
    return s + (CUSTO_COMPRA[v] !== undefined ? CUSTO_COMPRA[v] : 0);
  }, 0);
}
function pendenciasConfig(f) {
  const d = f.dados || {}, cfg = configFicha(f), classe = d.classe || f.classe || "";
  const pend = [];
  if (cfg.metodoAtributos === "compra") {
    const fora = ATRIBUTOS.filter(([k]) => { const v = parseInt(d["atributo_" + k]); return !(v >= 8 && v <= 15); });
    if (fora.length) pend.push({ aba: "ficha", campo: "", texto: `Compra de pontos: atributo fora de 8–15 (${fora.map(([,r]) => r).join(", ")}). Corrija na aba Ficha.` });
    else if (custoCompra(d) > 27) pend.push({ aba: "ficha", campo: "", texto: `Compra de pontos estourou: ${custoCompra(d)} de 27 pontos. Reduza atributos na aba Ficha.` });
  }
  if (cfg.metodoAtributos === "rolagem") {
    const rolados = jsonSeguro(d.atributos_rolagem_json, []);
    if (Array.isArray(rolados) && rolados.length === 6) {
      const atuais = ATRIBUTOS.map(([k]) => parseInt(d["atributo_" + k]) || 0).sort((a,b) => a-b).join(",");
      if (atuais !== [...rolados].sort((a,b) => a-b).join(","))
        pend.push({ aba: "ficha", campo: "", texto: `Atributos divergem dos valores rolados (${rolados.join(", ")}). Reatribua na aba Ficha.` });
    }
  }
  if (cfg.limitePericias && LIMITE_PERICIAS_CLASSE[classe]) {
    const marcadas = periciasProficientes(d).length, limite = LIMITE_PERICIAS_CLASSE[classe];
    if (marcadas > limite) pend.push({ aba: "ficha", campo: "", texto: `Perícias acima do limite da classe: ${marcadas} marcadas, limite ${limite} (${classe}). Desmarque ${marcadas - limite} na aba Ficha (antecedente pode conceder perícias extras).` });
  }
  if (cfg.pvInicial === "calculado" && (parseInt(d.nivel) || f.nivel || 1) === 1 && DADO_VIDA_CLASSE[classe]) {
    const esperado = DADO_VIDA_CLASSE[classe] + modNum(d.atributo_constituicao);
    if (!(parseInt(d.pv_maximo) > 0)) pend.push({ aba: "ficha", campo: "pv_maximo", texto: `PV inicial calculado ainda não aplicado: esperado ${esperado} (d${DADO_VIDA_CLASSE[classe]} máximo + Constituição).` });
    else if (parseInt(d.pv_maximo) !== esperado) pend.push({ aba: "ficha", campo: "pv_maximo", texto: `PV máximos divergem do cálculo inicial: ficha tem ${d.pv_maximo}, calculado é ${esperado}.` });
  }
  if ((cfg.equipamentoInicial === "kit" || cfg.equipamentoInicial === "ouro") &&
      !itensLista(d).some(i => String(i.nome || "").trim()))
    pend.push({ aba: "mochila", campo: "", texto: cfg.equipamentoInicial === "kit"
      ? "Equipamento inicial por kit ainda não escolhido: pegue um kit na lojinha da aba Mochila."
      : "Equipamento inicial por ouro ainda não comprado: use a lojinha da aba Mochila." });
  // conteudo ja na ficha de fonte desligada: avisa, nao apaga
  const fontes = fontesPermitidasFicha(f);
  const cobrarFonte = (fonte, oque, aba) => {
    if (fonte && !fontes.includes(fonte))
      pend.push({ aba, campo: "", texto: `${oque} é da fonte “${fonte}”, desligada nas Configurações. Reative a fonte ou troque o conteúdo.` });
  };
  if (classe) cobrarFonte(fonteDaClasse(classe), `A classe ${classe}`, "config");
  const especieAtual = especieCatalogo(d.raca || f.raca || "");
  if (especieAtual) cobrarFonte(especieAtual.fonte, `A espécie ${especieAtual.nome}`, "config");
  talentosFicha(f).forEach(t => cobrarFonte(t.fonte, `O talento ${t.nome}`, "config"));
  if (d.antecedente) { const ant = antecedenteCatalogo(d.antecedente);
    cobrarFonte(d.antecedente_fonte || (ant && ant.fonte), `O antecedente ${d.antecedente}`, "config"); }
  itensLista(d).forEach(i => { if (i.nome) cobrarFonte(i.fonte, `O item ${i.nome}`, "mochila"); });
  String(d.magias_preparadas || "").split("\n").map(x => x.trim()).filter(Boolean).forEach(nome => {
    const magia = CATALOGO_MAGIAS.find(m => m.nome === nome);
    if (magia) cobrarFonte(magia.fonte, `A magia ${nome}`, "magias");
  });
  const classes = classesFicha(f), soma = classes.reduce((s, c) => s + c.nivel, 0);
  const nivel = parseInt(d.nivel) || f.nivel || 1;
  if (classes.length > 1 && soma !== nivel)
    pend.push({ aba: "config", campo: "", texto: `Multiclasse soma ${soma} níveis, mas a ficha está no nível ${nivel}. Ajuste nas Configurações.` });
  return pend;
}
function pendenciasConfigHtml(f) {
  const pend = pendenciasConfig(f);
  if (!pend.length) return `<p class="muted">✓ Nada para corrigir com as configurações atuais.</p>`;
  return `<p><b>O que corrigir conforme as configurações:</b></p><ul>${pend.map(p =>
    `<li><button type="button" class="btn btn-mini" data-pendencia="${p.aba}:${p.campo}">${esc(p.texto)}</button></li>`).join("")}</ul>`;
}
function avisoPericiasHtml(f) {
  const d = f.dados || {}, cfg = configFicha(f), classe = d.classe || f.classe || "";
  const limite = LIMITE_PERICIAS_CLASSE[classe];
  if (!limite) return "";
  const marcadas = periciasProficientes(d).length;
  const acima = marcadas > limite;
  if (acima) d.pericias_aviso = `${marcadas} perícias proficientes, acima do limite ${limite} de ${classe}.`;
  else delete d.pericias_aviso;
  const esp = especializacoesEsperadas(f);
  const espMarcadas = PERICIAS.filter(p => flagsPericia(d, p).esp).length;
  return `<p class="${acima && cfg.limitePericias ? "aviso-regra" : "muted"}">Perícias proficientes: <b>${marcadas}</b> · limite da classe (${esc(classe)}): <b>${limite}</b>${cfg.limitePericias ? "" : " · limite desligado nas Configurações"}${acima ? " ⚠ acima do limite (antecedente pode conceder extras; fica registrado na ficha)" : ""} · Especializações: <b>${espMarcadas}</b> de <b>${esp.total}</b>${esp.fontes.length ? " (" + esc(esp.fontes.join("; ")) + ")" : ""}${versatilidadeBardo(f) ? " · Versatilidade do Bardo ativa: ½ Prof. nas sem proficiência" : ""}</p>`;
}
function metodoAtributosHtml(f) {
  const d = f.dados || {}, cfg = configFicha(f);
  const rolados = jsonSeguro(d.atributos_rolagem_json, []);
  let extra = "";
  if (cfg.metodoAtributos === "rolagem") extra = `<div class="metodo-atributos">
    <button type="button" class="btn btn-mini" data-rolar-atributos>🎲 Rolar 4d6 (descarta o menor) × 6</button>
    ${Array.isArray(rolados) && rolados.length ? `<span class="valores-rolados">${rolados.map(v => `<b>${v}</b>`).join("")}</span>
      <button type="button" class="btn btn-mini" data-aplicar-rolagem>Aplicar na ordem dos atributos</button>
      <p class="muted">Depois troque os valores entre os atributos editando os campos; o guia avisa se divergir do rolado.</p>` : ""}</div>`;
  if (cfg.metodoAtributos === "compra") extra = `<div class="metodo-atributos">
    <b id="compra-saldo">Pontos gastos: ${custoCompra(d)} de 27 · restantes: ${27 - custoCompra(d)}</b>
    <div class="compra-botoes">${ATRIBUTOS.map(([k, r]) => `<span>${r.slice(0,3).toUpperCase()}
      <button type="button" class="btn btn-mini" data-compra-delta="${k}:-1" aria-label="Diminuir ${r}">−</button>
      <button type="button" class="btn btn-mini" data-compra-delta="${k}:1" aria-label="Aumentar ${r}">+</button></span>`).join("")}</div>
    <p class="muted">Compra de pontos: 27 pontos, valores de 8 a 15 (custos 0,1,2,3,4,5,7,9).</p></div>`;
  return `<div class="metodo-atributos-topo"><label class="campo"><span>Método de atributos</span>
    <select data-cfg="metodoAtributos" name="cfg_metodoAtributos">
      <option value="livre"${cfg.metodoAtributos === "livre" ? " selected" : ""}>Livre</option>
      <option value="rolagem"${cfg.metodoAtributos === "rolagem" ? " selected" : ""}>Rolagem 4d6</option>
      <option value="compra"${cfg.metodoAtributos === "compra" ? " selected" : ""}>Compra de pontos</option>
    </select></label>${extra}</div>`;
}
function rolarAtributos(f) {
  const valores = Array.from({ length: 6 }, () => {
    const dados = Array.from({ length: 4 }, () => 1 + Math.floor(Math.random() * 6)).sort((a,b) => b-a);
    return dados[0] + dados[1] + dados[2];
  });
  f.dados.atributos_rolagem_json = JSON.stringify(valores);
  registrarLog(f, "atributos", `Atributos rolados (4d6 descarta o menor): ${valores.join(", ")}.`);
  agendarAutosave(); renderConteudo();
  status("Valores rolados: " + valores.join(", ") + ". Aplique e distribua entre os atributos.");
}
function aplicarRolagemAtributos(f) {
  const rolados = jsonSeguro(f.dados.atributos_rolagem_json, []);
  if (!Array.isArray(rolados) || rolados.length !== 6) return status("Role os atributos primeiro.");
  ATRIBUTOS.forEach(([k], i) => f.dados["atributo_" + k] = rolados[i]);
  registrarLog(f, "atributos", "Valores rolados aplicados na ordem dos atributos.");
  agendarAutosave(); renderConteudo(); status("Valores aplicados. Troque entre atributos editando os campos.");
}
function ajustarCompra(f, chave, delta) {
  const d = f.dados, atual = parseInt(d["atributo_" + chave]);
  const base = atual >= 8 && atual <= 15 ? atual : 8;
  const novo = Math.min(15, Math.max(8, base + delta));
  const antes = custoCompra(d);
  const custoNovo = antes - (CUSTO_COMPRA[base] || 0) + (CUSTO_COMPRA[novo] || 0);
  if (delta > 0 && custoNovo > 27) return status("Sem pontos: a compra é de 27 pontos no total.");
  d["atributo_" + chave] = novo;
  agendarAutosave(); renderConteudo();
}
function saldoPO(d) {
  return (parseInt(d.moeda_pc)||0)/100 + (parseInt(d.moeda_pp)||0)/10 + (parseInt(d.moeda_pe)||0)/2 +
    (parseInt(d.moeda_po)||0) + (parseInt(d.moeda_pl)||0)*10;
}
function debitarPO(d, valor) {
  let restante = Math.round((saldoPO(d) - valor) * 100) / 100;
  if (restante < 0) return false;
  // debita do ouro primeiro; se precisar das outras moedas, converte o troco para PO
  if ((parseInt(d.moeda_po) || 0) >= valor) { d.moeda_po = Math.round(((parseInt(d.moeda_po)||0) - valor) * 100) / 100; }
  else { d.moeda_pc = 0; d.moeda_pp = 0; d.moeda_pe = 0; d.moeda_pl = 0; d.moeda_po = restante; }
  return true;
}
LOJA_ITENS.forEach(item => { if (!item[2]) item[2] = FONTE_LIVRO_JOGADOR; });
KITS_INICIAIS.forEach(kit => { if (!kit.fonte) kit.fonte = FONTE_LIVRO_JOGADOR; });
function lojinhaHtml(f) {
  const d = f.dados || {}, cfg = configFicha(f);
  const meus = itensUsuario(f);
  const linhaLoja = (nome, preco, fonte, acao) => `<div class="magia-item" data-item-nome="${esc(nome.toLowerCase())}" data-item-fonte="${esc(fonte || "")}">
    <div><b>${esc(nome)}</b><span class="selo-fonte">${esc(fonte || FONTE_LIVRO_JOGADOR)}</span>
    <small>${preco === null ? "item criado por você" : String(preco).replace(".", ",") + " PO"}</small></div>
    <span class="hub-acoes">${acao}</span></div>`;
  return `<p class="muted">Saldo: <b>${saldoPO(d).toFixed(2).replace(".", ",")} PO</b> · equipamento inicial configurado: <b>${esc(cfg.equipamentoInicial)}</b>. Comprar debita das moedas e registra no log; sem saldo, o app pergunta se quer registrar sem pagar.</p>
  <div class="campos">
    <label class="campo"><span>Buscar item</span><input type="search" id="busca-item" placeholder="Nome do item…" aria-label="Buscar item"></label>
    <label class="campo"><span>Fonte</span><select id="filtro-fonte-item"><option value="">Todas</option>
      ${[...new Set([...LOJA_ITENS.map(i => i[2] || FONTE_LIVRO_JOGADOR), ...meus.map(i => i.fonte || "Meus conteúdos")])]
        .map(fonte => `<option value="${esc(fonte)}">${esc(fonte)}</option>`).join("")}</select></label>
    <label class="campo"><span>Quantidade</span><input id="loja-qtd" type="number" min="1" value="1"></label>
  </div>
  <div class="modal-catalogo" id="catalogo-itens">
    ${LOJA_ITENS.map(([nome, preco, fonte], i) => fontePermitida(f, fonte) ? linhaLoja(nome, preco, fonte,
      `<button type="button" class="btn btn-mini" data-comprar-item-modal="${i}:sim">Comprar</button>
       <button type="button" class="btn btn-mini" data-comprar-item-modal="${i}:nao">Sem pagar</button>`) : "").join("")}
    ${meus.map((item, i) => linhaLoja(item.nome, item.preco === "" || item.preco === undefined ? null : item.preco, item.fonte || "Meus conteúdos",
      `<button type="button" class="btn btn-mini" data-adicionar-item-usuario="${i}">+ Adicionar</button>
       <button type="button" class="btn btn-mini perigo" data-excluir-item-usuario="${i}" aria-label="Excluir item criado ${esc(item.nome)}">Excluir</button>`)).join("")}
  </div>
  <h4>Kits prontos (lojinha)</h4>
  <div class="hub-acoes">${KITS_INICIAIS.map((kit, i) => fontePermitida(f, kit.fonte) ?
    `<button type="button" class="btn btn-mini" data-comprar-kit="${i}" title="${esc(kit.itens.join(", "))}">${esc(kit.nome)} — ${kit.preco} PO</button>` : "").join("")}</div>
  <div class="hub-acoes" style="margin-top:12px">
    <button type="button" class="btn" data-novo-item>+ Criar item novo</button>
    <button type="button" class="btn" data-item-avulso>Item avulso (linha editável)</button>
  </div>`;
}
function itensUsuario(f) {
  const l = jsonSeguro(((f || {}).dados || {}).itens_usuario_json, []);
  return Array.isArray(l) ? l : [];
}
let retornoModalItens = false;
function modalAdicionarItem(f) {
  if (!f) return;
  retornoModalItens = true;
  abrirModal("Adicionar item", lojinhaHtml(f), async () => { retornoModalItens = false; }, "Fechar");
  const filtrar = () => {
    const q = (($("busca-item") || {}).value || "").toLowerCase();
    const fonte = ($("filtro-fonte-item") || {}).value || "";
    document.querySelectorAll("#catalogo-itens .magia-item").forEach(el => {
      el.style.display = el.dataset.itemNome.includes(q) &&
        (!fonte || el.dataset.itemFonte === fonte) ? "" : "none";
    });
  };
  ["busca-item", "filtro-fonte-item"].forEach(id => {
    const el = $(id); if (el) el.oninput = filtrar;
  });
  const busca = $("busca-item");
  if (busca) busca.onkeydown = e => { if (e.key === "Enter") e.preventDefault(); };
}
function modalNovoItem(f) {
  if (!f) return;
  abrirModal("Criar item novo", `<div class="campos">
    <label class="campo largo"><span>Nome do item *</span><input name="nome" required placeholder="Ex.: Corda de seda"></label>
    <label class="campo"><span>Preço (PO, opcional)</span><input name="preco" type="number" min="0" step="0.01"></label>
    <label class="campo"><span>Peso</span><input name="peso" type="number" min="0" step="0.1"></label>
    <label class="campo largo"><span>Observação</span><input name="observacao" placeholder="O que ele faz, estado, detalhes"></label>
    </div>
    <p class="muted">O item entra no catálogo desta ficha com fonte “Meus conteúdos” e você volta para o adicionar para colocá-lo na mochila.</p>`,
    async dados => {
      const nome = String(dados.nome || "").trim();
      if (!nome) throw new Error("Dê um nome ao item.");
      const meus = itensUsuario(f);
      if (meus.some(i => i.nome.toLowerCase() === nome.toLowerCase()) ||
          LOJA_ITENS.some(([n]) => n.toLowerCase() === nome.toLowerCase()))
        throw new Error("Já existe um item com esse nome no catálogo.");
      meus.push({ nome, preco: dados.preco === "" ? "" : parseFloat(dados.preco),
        peso: dados.peso || "", observacao: String(dados.observacao || "").trim(),
        fonte: "Meus conteúdos" });
      f.dados.itens_usuario_json = JSON.stringify(meus);
      registrarLog(f, "equipamento", `Item criado pelo usuário: ${nome} (fonte: Meus conteúdos).`);
      agendarAutosave(); renderConteudo();
      status(`Item “${nome}” criado.`);
      setTimeout(() => modalAdicionarItem(f), 0);
    }, "Criar item");
}
function adicionarItemLoja(f, nome, qtd, pago, valorPago, origem, fonte) {
  const itens = itensLista(f.dados);
  itens.push({ nome, qtd, peso: "", observacao: "", origem, pago, valor_pago: valorPago,
    fonte: fonte || FONTE_LIVRO_JOGADOR,
    data_aquisicao: new Date().toISOString().slice(0, 10) });
  f.dados.itens_json = JSON.stringify(itens);
}

function modalDescricaoItem(f, rotuloItem, aoConfirmar) {
  // descricao opcional de como o item foi adicionado; pular nao bloqueia
  abrirModal("Como esse item foi adicionado?",
    `<p class="muted">${esc(rotuloItem)} — descreva se quiser (comprado de quem, achado onde, presente de quem). Opcional; vai para o item e para o log.</p>
     <div class="campos"><label class="campo largo"><span>Descrição (opcional)</span>
     <textarea name="descricao_adicao" rows="3" placeholder="Ex.: comprado na feira de Havenloft com o ouro do saque"></textarea></label></div>`,
    async dados => { await aoConfirmar(String(dados.descricao_adicao || "").trim()); },
    "Adicionar item");
}
function registrarDescricaoItem(f, nomeItem, descricao) {
  if (!descricao) return;
  const itens = itensLista(f.dados);
  const alvoItem = [...itens].reverse().find(i => i.nome === nomeItem);
  if (alvoItem) { alvoItem.descricao_adicao = descricao;
    alvoItem.observacao = [alvoItem.observacao, descricao].filter(Boolean).join(" · ");
    f.dados.itens_json = JSON.stringify(itens); }
  registrarLog(f, "equipamento", `Como foi adicionado (${nomeItem}): ${descricao}`);
}
function comprarItemLoja(f, pagar, indice, qtdDireta) {
  const sel = $("loja-item"), qtdEl = $("loja-qtd");
  const idx = indice !== undefined ? indice : parseInt(sel && sel.value) || 0;
  if (!LOJA_ITENS[idx]) return;
  const [nome, preco, fonteItem] = LOJA_ITENS[idx];
  const qtd = Math.max(1, parseInt(qtdDireta || (qtdEl && qtdEl.value)) || 1);
  const total = Math.round(preco * qtd * 100) / 100;
  if (pagar && saldoPO(f.dados) < total) {
    abrirModal("Sem saldo para comprar", `<p>“${esc(nome)}” × ${qtd} custa <b>${String(total).replace(".", ",")} PO</b> e o saldo é <b>${saldoPO(f.dados).toFixed(2).replace(".", ",")} PO</b>.</p>
      <p class="muted">Você pode registrar o item sem pagar (fica marcado como não pago, com origem e data).</p>`,
      async () => {
        modalDescricaoItem(f, `${nome} × ${qtd} (sem pagar)`, async descricao => {
          adicionarItemLoja(f, nome, qtd, "nao", "", "Lojinha (registrado sem pagar, sem saldo)", fonteItem);
          registrarLog(f, "compra", `Item registrado sem pagar por falta de saldo: ${nome} × ${qtd} (${total} PO).`);
          registrarDescricaoItem(f, nome, descricao);
          agendarAutosave(); renderConteudo(); status(`“${nome}” registrado sem pagar.`);
          if (retornoModalItens) setTimeout(() => modalAdicionarItem(f), 0);
        });
      }, "Registrar sem pagar");
    return;
  }
  modalDescricaoItem(f, `${nome} × ${qtd}${pagar ? ` por ${String(total).replace(".", ",")} PO` : " (sem pagar)"}`, async descricao => {
    if (pagar) debitarPO(f.dados, total);
    adicionarItemLoja(f, nome, qtd, pagar ? "sim" : "nao", pagar ? total : "", pagar ? "Lojinha (comprado)" : "Lojinha (adicionado sem pagar)", fonteItem);
    registrarLog(f, "compra", pagar ? `Compra na lojinha: ${nome} × ${qtd} por ${total} PO.` : `Item adicionado sem pagar: ${nome} × ${qtd}.`);
    registrarDescricaoItem(f, nome, descricao);
    agendarAutosave(); renderConteudo();
    status(pagar ? `“${nome}” comprado por ${String(total).replace(".", ",")} PO.` : `“${nome}” adicionado sem pagar.`);
    if (retornoModalItens) setTimeout(() => modalAdicionarItem(f), 0);
  });
}
function comprarKit(f, indice) {
  const kit = KITS_INICIAIS[indice]; if (!kit) return;
  const aplicar = pago => {
    modalDescricaoItem(f, `${kit.nome} (${kit.itens.length} itens)`, async descricao => {
      kit.itens.forEach(nome => adicionarItemLoja(f, nome, 1, pago ? "sim" : "nao", "",
        `Kit: ${kit.nome}${pago ? ` (comprado por ${kit.preco} PO)` : " (sem pagar)"}`, kit.fonte));
      registrarLog(f, "compra", pago ? `Kit comprado: ${kit.nome} por ${kit.preco} PO (${kit.itens.length} itens).`
        : `Kit registrado sem pagar: ${kit.nome} (${kit.itens.length} itens).`);
      if (descricao) { const itens = itensLista(f.dados);
        itens.slice(-kit.itens.length).forEach(i => { i.descricao_adicao = descricao; });
        f.dados.itens_json = JSON.stringify(itens);
        registrarLog(f, "equipamento", `Como foi adicionado (${kit.nome}): ${descricao}`); }
      agendarAutosave(); renderConteudo(); status(`“${kit.nome}” entrou na mochila.`);
      if (retornoModalItens) setTimeout(() => modalAdicionarItem(f), 0);
    });
  };
  if (saldoPO(f.dados) < kit.preco) {
    abrirModal("Sem saldo para o kit", `<p>“${esc(kit.nome)}” custa <b>${kit.preco} PO</b> e o saldo é <b>${saldoPO(f.dados).toFixed(2).replace(".", ",")} PO</b>.</p>
      <p class="muted">Itens: ${esc(kit.itens.join(", "))}. Pode registrar sem pagar.</p>`,
      async () => aplicar(false), "Registrar sem pagar");
    return;
  }
  debitarPO(f.dados, kit.preco); aplicar(true);
}
function dadosVidaUsados(f) {
  const d = f.dados || {};
  const mapa = jsonSeguro(d.dados_vida_usados_json, null);
  if (mapa && typeof mapa === "object") return mapa;
  const classes = classesFicha(f);
  return classes.length ? { [classes[0].classe]: parseInt(d.dados_vida_usados) || 0 } : {};
}
function modalDescansoCurto(f) {
  if (!f) return;
  coletarFormFicha();
  const d = f.dados, cfg = configFicha(f), con = modNum(d.atributo_constituicao);
  const classes = classesFicha(f), usados = dadosVidaUsados(f);
  if (!classes.length) return status("Defina a classe da ficha para usar dados de vida.");
  const pools = classes.map((c, i) => ({ ...c, i, disponiveis: Math.max(0, c.nivel - (parseInt(usados[c.classe]) || 0)) }));
  abrirModal("Descanso curto — dados de vida", `<p class="muted">PV atuais: <b>${parseInt(d.pv_atual) || 0}/${d.pv_maximo || "—"}</b> · Constituição ${fmtMod(con)} por dado gasto. Escolha quantos dados de cada classe usar.</p>
    <div class="campos">
    ${pools.map(p => `<label class="campo"><span>${esc(p.classe)} — d${p.dado} (${p.disponiveis} disponível(is) de ${p.nivel})</span>
      <input name="dados_${p.i}" type="number" min="0" max="${p.disponiveis}" value="0"></label>`).join("")}
    <label class="campo"><span>Como curar</span><select name="modo_descanso">
      <option value="rolagem"${cfg.descansoCurtoModo === "rolagem" ? " selected" : ""}>Rolar os dados</option>
      <option value="media"${cfg.descansoCurtoModo === "media" ? " selected" : ""}>Média de cada dado</option></select></label>
    </div>`,
    async dados => {
      let cura = 0; const detalhes = [], novosUsados = { ...usados };
      pools.forEach(p => {
        const qtd = Math.min(p.disponiveis, Math.max(0, parseInt(dados["dados_" + p.i]) || 0));
        for (let k = 0; k < qtd; k++) {
          const rolado = dados.modo_descanso === "media" ? Math.floor(p.dado / 2) + 1 : 1 + Math.floor(Math.random() * p.dado);
          cura += Math.max(0, rolado + con);
          detalhes.push(`d${p.dado}=${rolado}`);
        }
        if (qtd) novosUsados[p.classe] = (parseInt(novosUsados[p.classe]) || 0) + qtd;
      });
      if (!detalhes.length) throw new Error("Escolha pelo menos um dado de vida para gastar.");
      const max = parseInt(d.pv_maximo) || Infinity;
      const antes = parseInt(d.pv_atual) || 0;
      d.pv_atual = Math.min(max, antes + cura);
      d.dados_vida_usados_json = JSON.stringify(novosUsados);
      d.dados_vida_usados = Object.values(novosUsados).reduce((s, v) => s + (parseInt(v) || 0), 0);
      registrarLog(f, "descanso", `Descanso curto: gastou ${detalhes.length} dado(s) de vida (${detalhes.join(", ")}${con ? `, Constituição ${fmtMod(con)} por dado` : ""}), curou ${d.pv_atual - antes} PV (${antes} → ${d.pv_atual}).`);
      agendarAutosave(); renderConteudo();
      status(`Descanso curto: +${d.pv_atual - antes} PV (agora ${d.pv_atual}/${d.pv_maximo || "—"}).`);
    }, "Descansar e curar");
}
function abaLogHtml(f) {
  const log = logFicha(f);
  const rotulos = { criacao: "Criação", compra: "Compra", equipamento: "Equipamento", descanso: "Descanso",
    nivel: "Nível", configuracao: "Configuração", atributos: "Atributos", talento: "Talento" };
  return `<div class="ficha-grade"><section class="ficha-painel"><h3>Log da ficha</h3>
    <p class="muted">Registro cronológico de compras, alterações relevantes, descansos, nível e configurações. Mais recente primeiro; fica salvo na ficha.</p>
    ${log.length ? `<ul class="log-ficha">${log.map(e => `<li><span class="log-quando">${esc(new Date(e.em).toLocaleString("pt-BR"))}</span>
      <span class="log-tipo">${esc(rotulos[e.tipo] || e.tipo || "Registro")}</span><span>${esc(e.texto)}</span></li>`).join("")}</ul>`
      : `<p class="muted">Nada registrado ainda. Compras, descansos e mudanças de configuração aparecem aqui.</p>`}
  </section></div>`;
}
function abaConfigHtml(f) {
  const d = f.dados || {}, cfg = configFicha(f), classe = d.classe || f.classe || "";
  const classes = classesFicha(f);
  const chave = (k, rotulo, ajuda) => `<label class="campo check-campo config-chave"><span>${rotulo}<small>${ajuda}</small></span>
    <input type="checkbox" data-cfg="${k}" name="cfg_${k}"${cfg[k] ? " checked" : ""}></label>`;
  return `<div class="ficha-grade">
    ${painel("Configurações da ficha", `<div class="campos">
      <label class="campo"><span>Método de atributos</span><select data-cfg="metodoAtributos" name="cfg_metodoAtributos">
        <option value="livre"${cfg.metodoAtributos === "livre" ? " selected" : ""}>Livre</option>
        <option value="rolagem"${cfg.metodoAtributos === "rolagem" ? " selected" : ""}>Rolagem 4d6 (descarta o menor)</option>
        <option value="compra"${cfg.metodoAtributos === "compra" ? " selected" : ""}>Compra de pontos (27)</option></select></label>
      ${chave("limitePericias", "Limite de perícias da classe", classe && LIMITE_PERICIAS_CLASSE[classe] ? `${classe}: até ${LIMITE_PERICIAS_CLASSE[classe]} perícias proficientes` : "Conforme a classe")}
      <label class="campo"><span>PV inicial</span><select data-cfg="pvInicial" name="cfg_pvInicial">
        <option value="manual"${cfg.pvInicial === "manual" ? " selected" : ""}>Manual</option>
        <option value="calculado"${cfg.pvInicial === "calculado" ? " selected" : ""}>Calculado (dado máximo + Constituição)</option></select></label>
      <label class="campo"><span>Equipamento inicial</span><select data-cfg="equipamentoInicial" name="cfg_equipamentoInicial">
        <option value="livre"${cfg.equipamentoInicial === "livre" ? " selected" : ""}>Livre</option>
        <option value="kit"${cfg.equipamentoInicial === "kit" ? " selected" : ""}>Kit pronto</option>
        <option value="ouro"${cfg.equipamentoInicial === "ouro" ? " selected" : ""}>Ouro inicial (comprar na lojinha)</option></select></label>
      <label class="campo"><span>Descanso curto</span><select data-cfg="descansoCurtoModo" name="cfg_descansoCurtoModo">
        <option value="rolagem"${cfg.descansoCurtoModo === "rolagem" ? " selected" : ""}>Rolar dados de vida</option>
        <option value="media"${cfg.descansoCurtoModo === "media" ? " selected" : ""}>Média dos dados</option></select></label>
      </div>
      <p class="muted">As escolhas ficam registradas nesta ficha e no log. Mudar uma configuração não apaga nada: abaixo aparece o que corrigir.</p>
      <div id="config-pendencias">${pendenciasConfigHtml(f)}</div>`)}
    ${painel("Fontes permitidas nesta ficha", `<div class="fontes-permitidas">
      ${FONTES_CONHECIDAS.map(fonte => `<label class="campo check-campo config-chave">
        <span>${esc(fonte)}<small>${fonte === "Meus conteúdos" ? "Talentos e itens criados por você" : "Talentos, classes, espécies, itens e magias desta fonte"}</small></span>
        <input type="checkbox" data-fonte-permitida="${esc(fonte)}" name="fonte_${esc(fonte)}"${fontesPermitidasFicha(f).includes(fonte) ? " checked" : ""}></label>`).join("")}
      </div><p class="muted">Catálogos e seletores mostram só as fontes ligadas. Conteúdo já na ficha de fonte desligada não é apagado: aparece em “O que corrigir”.</p>`)}
    ${painel("Classes (multiclasse)", `<div class="lista-estruturada">
      ${classes.map((c, i) => `<div class="linha-item" data-classe-linha>
        <select data-classe-nome aria-label="Classe">${opcoesClasses(c.classe, f)}</select>
        <input data-classe-nivel type="number" min="1" max="20" value="${c.nivel}" aria-label="Níveis nesta classe">
        <span class="muted">d${c.dado} de vida</span>
        ${classes.length > 1 ? `<button type="button" class="btn btn-mini perigo" data-remover-classe="${i}" aria-label="Remover classe">✕</button>` : ""}</div>`).join("")}
      </div><button type="button" class="btn btn-mini" data-adicionar-classe>+ Adicionar classe</button>
      <p class="muted">Soma dos níveis: <b>${classes.reduce((s, c) => s + c.nivel, 0)}</b> · nível da ficha: <b>${parseInt(d.nivel) || f.nivel || 1}</b>. O descanso curto usa os dados de cada classe.</p>`)}
  </div>`;
}


// ---------- pilha 6: combate automatico, talentos, fontes ----------
// Catalogo de talentos reaproveitado da ficha local do Muse
// (ts-spaces/fichas-de-rpg-d-d-5-5/client/src/feats.ts): 95 talentos com
// categoria, pre-requisito, nivel minimo, atributo/especie exigidos,
// repetivel, resumo em palavras proprias e efeitos em pericias. A descricao
// completa do livro nao entra; fica no livro do usuario.
const CATALOGO_TALENTOS = [{"nome":"Alerta","nomeEn":"Alert","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Soma o bônus de proficiência na Iniciativa e pode trocar de lugar na ordem com um aliado disposto.","pericias":0,"especializacoes":0},{"nome":"Artesão","nomeEn":"Crafter","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Proficiência com 3 ferramentas de artesão, desconto em itens não mágicos e fabricação rápida de itens simples.","pericias":0,"especializacoes":0},{"nome":"Atacante Selvagem","nomeEn":"Savage Attacker","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Uma vez por turno, ao acertar com uma arma, rola os dados de dano duas vezes e fica com o melhor total.","pericias":0,"especializacoes":0},{"nome":"Brigão de Taverna","nomeEn":"Tavern Brawler","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Ataque desarmado melhor (d4), rerrola 1 no dano desarmado, proficiência com armas improvisadas e empurrão ao acertar desarmado.","pericias":0,"especializacoes":0},{"nome":"Curandeiro","nomeEn":"Healer","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Com kit de curandeiro, gasta um dado de vida do alvo para curá-lo; rerrola 1 em curas que você conjura.","pericias":0,"especializacoes":0},{"nome":"Habilidoso","nomeEn":"Skilled","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":true,"resumo":"Proficiência em 3 perícias ou ferramentas, na combinação que quiser.","pericias":3,"especializacoes":0},{"nome":"Iniciado em Magia","nomeEn":"Magic Initiate","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":true,"resumo":"Dois truques e uma magia de 1º círculo da lista de Clérigo, Druida ou Mago; a de 1º círculo 1×/descanso longo sem espaço.","pericias":0,"especializacoes":0},{"nome":"Músico","nomeEn":"Musician","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Proficiência com 3 instrumentos e, ao fim de um descanso, Inspiração Heroica para aliados que ouvirem a música.","pericias":0,"especializacoes":0},{"nome":"Sortudo","nomeEn":"Lucky","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Pontos de sorte iguais ao bônus de proficiência: vantagem num teste seu ou desvantagem no ataque contra você.","pericias":0,"especializacoes":0},{"nome":"Vigoroso","nomeEn":"Tough","categoria":"Origem","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"PV máximo aumenta em 2 por nível (a ficha soma sozinha).","pericias":0,"especializacoes":0},{"nome":"Aumento de Atributo","nomeEn":"Ability Score Improvement","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":true,"resumo":"+2 num atributo ou +1 em dois, até o máximo de 20.","pericias":0,"especializacoes":0},{"nome":"Atirador de Elite","nomeEn":"Sharpshooter","categoria":"Geral","preRequisito":"Nível 4+, Destreza 13+","nivelMin":4,"atributosReq":["destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des. Ignora cobertura parcial, sem desvantagem por distância longa nem por atirar com inimigo colado.","pericias":0,"especializacoes":0},{"nome":"Atleta","nomeEn":"Athlete","categoria":"Geral","preRequisito":"Nível 4+, Força ou Destreza 13+","nivelMin":4,"atributosReq":["forca","destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Velocidade de escalada, levanta-se do chão com 1,5 m e salto com corrida curta.","pericias":0,"especializacoes":0},{"nome":"Ator","nomeEn":"Actor","categoria":"Geral","preRequisito":"Nível 4+, Carisma 13+","nivelMin":4,"atributosReq":["carisma"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Car. Vantagem em Enganação/Atuação para se passar por outra pessoa e imitar vozes e sons.","pericias":0,"especializacoes":0},{"nome":"Chef","nomeEn":"Chef","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Con ou Sab. Proficiência com utensílios de cozinheiro, refeição que ajuda na recuperação e petiscos com PV temporários.","pericias":0,"especializacoes":0},{"nome":"Combatente com Duas Armas","nomeEn":"Dual Wielder","categoria":"Geral","preRequisito":"Nível 4+, Força ou Destreza 13+","nivelMin":4,"atributosReq":["forca","destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Ataque extra com a segunda arma e sacar/guardar duas armas de uma vez.","pericias":0,"especializacoes":0},{"nome":"Combatente Montado","nomeEn":"Mounted Combatant","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For, Des ou Sab. Vantagem contra alvos menores a pé, protege a montaria e desvia ataques dela para você.","pericias":0,"especializacoes":0},{"nome":"Conjurador de Guerra","nomeEn":"War Caster","categoria":"Geral","preRequisito":"Nível 4+, característica Conjuração ou Magia de Pacto","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Vantagem para manter concentração, magia como ataque de oportunidade e componentes somáticos com as mãos ocupadas.","pericias":0,"especializacoes":0},{"nome":"Conjurador Ritual","nomeEn":"Ritual Caster","categoria":"Geral","preRequisito":"Nível 4+, Inteligência, Sabedoria ou Carisma 13+","nivelMin":4,"atributosReq":["inteligencia","sabedoria","carisma"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Aprende magias rituais de 1º círculo e conjura um ritual rápido 1×/descanso longo.","pericias":0,"especializacoes":0},{"nome":"Duelista Defensivo","nomeEn":"Defensive Duelist","categoria":"Geral","preRequisito":"Nível 4+, Destreza 13+","nivelMin":4,"atributosReq":["destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des. Com arma de acuidade, reação soma o bônus de proficiência à CA contra ataques corpo a corpo até seu próximo turno.","pericias":0,"especializacoes":0},{"nome":"Durável","nomeEn":"Durable","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Con. Vantagem em testes de morte e recupera PV com ação bônus gastando um dado de vida.","pericias":0,"especializacoes":0},{"nome":"Envenenador","nomeEn":"Poisoner","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des ou Int. Ignora resistência a veneno, aplica veneno como ação bônus e fabrica doses potentes.","pericias":0,"especializacoes":0},{"nome":"Esmagador","nomeEn":"Crusher","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Con. Ao acertar dano concussivo, empurra o alvo; crítico concussivo dá vantagem nos ataques contra ele.","pericias":0,"especializacoes":0},{"nome":"Especialista em Besta","nomeEn":"Crossbow Expert","categoria":"Geral","preRequisito":"Nível 4+, Destreza 13+","nivelMin":4,"atributosReq":["destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des. Ignora a propriedade de recarga da besta, sem desvantagem atirando colado e bônus com besta de mão.","pericias":0,"especializacoes":0},{"nome":"Especialista em Perícia","nomeEn":"Skill Expert","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo, proficiência numa perícia nova e Especialização (bônus dobrado) numa perícia que você já tinha.","pericias":1,"especializacoes":1},{"nome":"Furtivo","nomeEn":"Skulker","categoria":"Geral","preRequisito":"Nível 4+, Destreza 13+","nivelMin":4,"atributosReq":["destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des. Visão no escuro, esconder-se com cobertura leve e errar tiro não revela sua posição.","pericias":0,"especializacoes":0},{"nome":"Investida","nomeEn":"Charger","categoria":"Geral","preRequisito":"Nível 4+, Força ou Destreza 13+","nivelMin":4,"atributosReq":["forca","destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Disparada mais rápida e, ao investir, empurra o alvo ou causa dano extra.","pericias":0,"especializacoes":0},{"nome":"Levemente Armadurado","nomeEn":"Lightly Armored","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Treinamento com armaduras leves e escudos.","pericias":0,"especializacoes":0},{"nome":"Líder Inspirador","nomeEn":"Inspiring Leader","categoria":"Geral","preRequisito":"Nível 4+, Sabedoria ou Carisma 13+","nivelMin":4,"atributosReq":["sabedoria","carisma"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Sab ou Car. Discurso de 10 min dá PV temporários a até 6 aliados.","pericias":0,"especializacoes":0},{"nome":"Matador de Magos","nomeEn":"Mage Slayer","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Quem você machuca tem desvantagem para manter concentração; 1×/descanso longo, sucesso automático numa resistência contra magia.","pericias":0,"especializacoes":0},{"nome":"Mente Aguçada","nomeEn":"Keen Mind","categoria":"Geral","preRequisito":"Nível 4+, Inteligência 13+","nivelMin":4,"atributosReq":["inteligencia"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int. Proficiência — ou Especialização, se já tinha — em Arcanismo, História, Investigação, Natureza ou Religião; ação Estudar como bônus.","pericias":0,"especializacoes":1},{"nome":"Mestre em Armas","nomeEn":"Weapon Master","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Propriedade de maestria de um tipo de arma simples ou marcial.","pericias":0,"especializacoes":0},{"nome":"Mestre em Armas de Haste","nomeEn":"Polearm Master","categoria":"Geral","preRequisito":"Nível 4+, Força ou Destreza 13+","nivelMin":4,"atributosReq":["forca","destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Ataque bônus com a ponta da haste (d4) e ataque de oportunidade em quem entra no seu alcance.","pericias":0,"especializacoes":0},{"nome":"Mestre em Armas Grandes","nomeEn":"Great Weapon Master","categoria":"Geral","preRequisito":"Nível 4+, Força 13+","nivelMin":4,"atributosReq":["forca"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For. Dano extra (bônus de proficiência) com arma pesada e ataque bônus ao derrubar ou critar.","pericias":0,"especializacoes":0},{"nome":"Mestre em Armadura Média","nomeEn":"Medium Armor Master","categoria":"Geral","preRequisito":"Nível 4+, treinamento com armadura média","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Soma até +3 de Destreza na CA com armadura média.","pericias":0,"especializacoes":0},{"nome":"Mestre em Armadura Pesada","nomeEn":"Heavy Armor Master","categoria":"Geral","preRequisito":"Nível 4+, treinamento com armadura pesada","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For. Reduz dano concussivo, perfurante e cortante recebido usando armadura pesada.","pericias":0,"especializacoes":0},{"nome":"Mestre em Escudos","nomeEn":"Shield Master","categoria":"Geral","preRequisito":"Nível 4+, treinamento com escudo","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For. Ao acertar corpo a corpo, tenta derrubar ou empurrar com o escudo; escudo ajuda em resistências de Destreza.","pericias":0,"especializacoes":0},{"nome":"Moderadamente Armadurado","nomeEn":"Moderately Armored","categoria":"Geral","preRequisito":"Nível 4+, treinamento com armadura leve","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Treinamento com armaduras médias.","pericias":0,"especializacoes":0},{"nome":"Observador","nomeEn":"Observant","categoria":"Geral","preRequisito":"Nível 4+, Inteligência ou Sabedoria 13+","nivelMin":4,"atributosReq":["inteligencia","sabedoria"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int ou Sab. Proficiência — ou Especialização, se já tinha — em Intuição, Investigação ou Percepção; ação Procurar como bônus.","pericias":0,"especializacoes":1},{"nome":"Perfurador","nomeEn":"Piercer","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Rerrola um dado de dano perfurante por turno; crítico perfurante soma um dado extra.","pericias":0,"especializacoes":0},{"nome":"Pesadamente Armadurado","nomeEn":"Heavily Armored","categoria":"Geral","preRequisito":"Nível 4+, treinamento com armadura média","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Con. Treinamento com armaduras pesadas.","pericias":0,"especializacoes":0},{"nome":"Resiliente","nomeEn":"Resilient","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo e proficiência nos testes de resistência dele (marca a caixa em Atributos).","pericias":0,"especializacoes":0},{"nome":"Sentinela","nomeEn":"Sentinel","categoria":"Geral","preRequisito":"Nível 4+, Força ou Destreza 13+","nivelMin":4,"atributosReq":["forca","destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Ataque de oportunidade zera o deslocamento, ignora Desengajar e pune quem ataca seu aliado.","pericias":0,"especializacoes":0},{"nome":"Telecinético","nomeEn":"Telekinetic","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Mãos Mágicas invisível e empurrão telecinético como ação bônus.","pericias":0,"especializacoes":0},{"nome":"Telepático","nomeEn":"Telepathic","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Fala telepática a 18 m e Detectar Pensamentos 1×/descanso longo.","pericias":0,"especializacoes":0},{"nome":"Tocado pelas Fadas","nomeEn":"Fey-Touched","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Passo Nebuloso e uma magia de 1º círculo de adivinhação ou encantamento, 1×/descanso longo cada.","pericias":0,"especializacoes":0},{"nome":"Tocado pelas Sombras","nomeEn":"Shadow-Touched","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Invisibilidade e uma magia de 1º círculo de ilusão ou necromancia, 1×/descanso longo cada.","pericias":0,"especializacoes":0},{"nome":"Treinamento em Armas Marciais","nomeEn":"Martial Weapon Training","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Proficiência com armas marciais.","pericias":0,"especializacoes":0},{"nome":"Adepto Elemental","nomeEn":"Elemental Adept","categoria":"Geral","preRequisito":"Nível 4+, característica Conjuração ou Magia de Pacto","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":true,"resumo":"+1 Int, Sab ou Car. Suas magias de um tipo de dano ignoram resistência e tratam 1 como 2 nos dados.","pericias":0,"especializacoes":0},{"nome":"Agarrador","nomeEn":"Grappler","categoria":"Geral","preRequisito":"Nível 4+, Força ou Destreza 13+","nivelMin":4,"atributosReq":["forca","destreza"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Ao acertar desarmado, pode agarrar junto; vantagem contra quem você agarra e move-se rápido carregando o alvo.","pericias":0,"especializacoes":0},{"nome":"Atirador de Magias","nomeEn":"Spell Sniper","categoria":"Geral","preRequisito":"Nível 4+, característica Conjuração ou Magia de Pacto","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car. Ignora cobertura parcial nas magias, sem desvantagem conjurando colado e alcance maior.","pericias":0,"especializacoes":0},{"nome":"Cortante","nomeEn":"Slasher","categoria":"Geral","preRequisito":"Nível 4+","nivelMin":4,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des. Dano cortante reduz o deslocamento do alvo; crítico cortante impõe desvantagem nos ataques dele.","pericias":0,"especializacoes":0},{"nome":"Veloz","nomeEn":"Speedy","categoria":"Geral","preRequisito":"Nível 4+, Destreza ou Constituição 13+","nivelMin":4,"atributosReq":["destreza","constituicao"],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des ou Con. +3 m de deslocamento, disparada ignora terreno difícil e ataques de oportunidade têm desvantagem contra você.","pericias":0,"especializacoes":0},{"nome":"Arquearia","nomeEn":"Archery","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+2 nas jogadas de ataque com armas à distância.","pericias":0,"especializacoes":0},{"nome":"Defesa","nomeEn":"Defense","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 de CA usando armadura leve, média ou pesada.","pericias":0,"especializacoes":0},{"nome":"Duelo","nomeEn":"Dueling","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+2 de dano com arma corpo a corpo numa mão e nenhuma outra arma na outra.","pericias":0,"especializacoes":0},{"nome":"Interceptação","nomeEn":"Interception","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Reação com escudo ou arma reduz o dano que um aliado próximo recebe.","pericias":0,"especializacoes":0},{"nome":"Luta às Cegas","nomeEn":"Blind Fighting","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Percepção às cegas num raio de 3 m.","pericias":0,"especializacoes":0},{"nome":"Luta com Armas de Arremesso","nomeEn":"Thrown Weapon Fighting","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Saca arma de arremesso como parte do ataque e +2 de dano com elas.","pericias":0,"especializacoes":0},{"nome":"Luta com Armas Grandes","nomeEn":"Great Weapon Fighting","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Dados de dano 1 ou 2 viram 3 com arma de duas mãos ou versátil.","pericias":0,"especializacoes":0},{"nome":"Luta com Duas Armas","nomeEn":"Two-Weapon Fighting","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Soma o modificador de atributo ao dano do ataque extra com a segunda arma leve.","pericias":0,"especializacoes":0},{"nome":"Luta Desarmada","nomeEn":"Unarmed Fighting","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Ataque desarmado causa d6 (d8 com as duas mãos livres) e dano extra em quem você agarra.","pericias":0,"especializacoes":0},{"nome":"Proteção","nomeEn":"Protection","categoria":"Estilo de Luta","preRequisito":"Característica Estilo de Luta","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"Reação com escudo impõe desvantagem no ataque contra um aliado próximo.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Ofensa Irresistível","nomeEn":"Boon of Irresistible Offense","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des (até 30). Seu dano físico ignora resistência e crítico causa dano extra.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Perícia","nomeEn":"Boon of Skill","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo (até 30). Proficiência em todas as perícias e Especialização numa delas.","pericias":-1,"especializacoes":1},{"nome":"Dádiva da Proeza em Combate","nomeEn":"Boon of Combat Prowess","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 For ou Des (até 30). Uma vez por turno, um ataque que erraria acerta.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Recuperação","nomeEn":"Boon of Recovery","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Con (até 30). Ao cair a 0 PV, volta com metade dos PV 1×/descanso longo; reserva de dados de cura.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Recordação de Magias","nomeEn":"Boon of Spell Recall","categoria":"Dádiva Épica","preRequisito":"Nível 19+, característica Conjuração","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car (até 30). Ao conjurar com espaço de 1º a 4º círculo, pode não gastar o espaço.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Resistência a Energia","nomeEn":"Boon of Energy Resistance","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo (até 30). Resistência a dois tipos de dano de energia e reação que redireciona esse dano.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Velocidade","nomeEn":"Boon of Speed","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Des (até 30). +9 m de deslocamento e ação bônus para se livrar de agarrões e imobilização.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Viagem Dimensional","nomeEn":"Boon of Dimensional Travel","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo (até 30). Ao usar ação Atacar ou Magia, teleporta-se até 9 m.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Visão Verdadeira","nomeEn":"Boon of Truesight","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo (até 30). Visão verdadeira num raio de 18 m.","pericias":0,"especializacoes":0},{"nome":"Dádiva do Destino","nomeEn":"Boon of Fate","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Int, Sab ou Car (até 30). Soma ou subtrai 2d4 de um teste de d20 próximo, 1× por iniciativa.","pericias":0,"especializacoes":0},{"nome":"Dádiva do Espírito da Noite","nomeEn":"Boon of the Night Spirit","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 num atributo (até 30). Fica invisível na penumbra/escuridão e atravessa sombras.","pericias":0,"especializacoes":0},{"nome":"Dádiva da Fortitude","nomeEn":"Boon of Fortitude","categoria":"Dádiva Épica","preRequisito":"Nível 19+","nivelMin":19,"atributosReq":[],"especiesReq":[],"fonte":"Livro do Jogador","repetivel":false,"resumo":"+1 Con (até 30). PV máximo aumenta em 40.","pericias":0,"especializacoes":0},{"nome":"Agilidade Compacta","nomeEn":"Squat Nimbleness","categoria":"Racial","preRequisito":"Anão ou espécie Pequena","nivelMin":1,"atributosReq":[],"especiesReq":["anão","gnomo","halfling"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 For ou Des, +1,5 m de deslocamento, proficiência em Acrobacia ou Atletismo e vantagem para escapar de agarrão.","pericias":1,"especializacoes":0},{"nome":"Alta Magia Drow","nomeEn":"Drow High Magic","categoria":"Racial","preRequisito":"Elfo drow","nivelMin":1,"atributosReq":[],"especiesReq":["drow"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"Detectar Magia à vontade, Levitação e Dissipar Magia 1×/descanso longo cada.","pericias":0,"especializacoes":0},{"nome":"Chamas de Flegetos","nomeEn":"Flames of Phlegethos","categoria":"Racial","preRequisito":"Tiferino","nivelMin":1,"atributosReq":[],"especiesReq":["tiferino","tiefling"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Int ou Car. Rerrola 1 em dano de fogo e chamas envolvem você ao conjurar magia de fogo.","pericias":0,"especializacoes":0},{"nome":"Constituição Infernal","nomeEn":"Infernal Constitution","categoria":"Racial","preRequisito":"Tiferino","nivelMin":1,"atributosReq":[],"especiesReq":["tiferino","tiefling"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Con, resistência a frio e veneno e vantagem contra envenenamento.","pericias":0,"especializacoes":0},{"nome":"Couro Dracônico","nomeEn":"Dragon Hide","categoria":"Racial","preRequisito":"Draconato","nivelMin":1,"atributosReq":[],"especiesReq":["draconato"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 For, Con ou Car. Garras que causam dano cortante e CA natural 13 + Destreza sem armadura.","pericias":0,"especializacoes":0},{"nome":"Desvanecer","nomeEn":"Fade Away","categoria":"Racial","preRequisito":"Gnomo","nivelMin":1,"atributosReq":[],"especiesReq":["gnomo"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Des ou Int. Ao sofrer dano, reação para ficar invisível até o fim do próximo turno, 1×/descanso curto ou longo.","pericias":0,"especializacoes":0},{"nome":"Fortitude Anã","nomeEn":"Dwarven Fortitude","categoria":"Racial","preRequisito":"Anão","nivelMin":1,"atributosReq":[],"especiesReq":["anão"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Con. Ao usar Esquiva em combate, gasta um dado de vida para se curar.","pericias":0,"especializacoes":0},{"nome":"Fúria Orc","nomeEn":"Orcish Fury","categoria":"Racial","preRequisito":"Meio-orc","nivelMin":1,"atributosReq":[],"especiesReq":["meio-orc","orc"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 For ou Con. Dano extra ao acertar com arma 1×/descanso curto ou longo e ataque ao cair a 0 PV.","pericias":0,"especializacoes":0},{"nome":"Magia do Elfo da Floresta","nomeEn":"Wood Elf Magic","categoria":"Racial","preRequisito":"Elfo da floresta","nivelMin":1,"atributosReq":[],"especiesReq":["elfo"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"Truque de Druida à escolha, Passos sem Pegadas e Passar sem Rastro 1×/descanso longo cada.","pericias":0,"especializacoes":0},{"nome":"Medo Dracônico","nomeEn":"Dragon Fear","categoria":"Racial","preRequisito":"Draconato","nivelMin":1,"atributosReq":[],"especiesReq":["draconato"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 For, Con ou Car. Troca o sopro por um rugido que amedronta inimigos próximos.","pericias":0,"especializacoes":0},{"nome":"Precisão Élfica","nomeEn":"Elven Accuracy","categoria":"Racial","preRequisito":"Elfo ou meio-elfo","nivelMin":1,"atributosReq":[],"especiesReq":["elfo"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Des, Int, Sab ou Car. Com vantagem num ataque desses atributos, rerrola um dos dados.","pericias":0,"especializacoes":0},{"nome":"Prodígio","nomeEn":"Prodigy","categoria":"Racial","preRequisito":"Meio-elfo, meio-orc ou humano","nivelMin":1,"atributosReq":[],"especiesReq":["humano","meio-elfo","meio-orc"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"Uma perícia, uma ferramenta e um idioma novos, e Especialização (bônus dobrado) numa perícia que você já tinha.","pericias":1,"especializacoes":1},{"nome":"Segunda Chance","nomeEn":"Second Chance","categoria":"Racial","preRequisito":"Halfling","nivelMin":1,"atributosReq":[],"especiesReq":["halfling"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Des, Con ou Car. Reação força quem te acertou a rerrolar o ataque, 1× por iniciativa.","pericias":0,"especializacoes":0},{"nome":"Sorte Abundante","nomeEn":"Bountiful Luck","categoria":"Racial","preRequisito":"Halfling","nivelMin":1,"atributosReq":[],"especiesReq":["halfling"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"Reação deixa um aliado próximo rerrolar um 1 natural num teste de d20.","pericias":0,"especializacoes":0},{"nome":"Teletransporte Feérico","nomeEn":"Fey Teleportation","categoria":"Racial","preRequisito":"Elfo alto","nivelMin":1,"atributosReq":[],"especiesReq":["elfo"],"fonte":"Guia de Xanathar para Todas as Coisas","repetivel":false,"resumo":"+1 Int ou Car, aprende silvano e Passo Nebuloso 1×/descanso curto ou longo.","pericias":0,"especializacoes":0},{"nome":"Adepto em Metamagia","nomeEn":"Metamagic Adept","categoria":"Geral","preRequisito":"Característica Conjuração ou Magia de Pacto","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Caldeirão de Tasha para Tudo","repetivel":false,"resumo":"Duas opções de Metamagia de Feiticeiro e 2 pontos de feitiçaria por descanso longo.","pericias":0,"especializacoes":0},{"nome":"Adepto Místico","nomeEn":"Eldritch Adept","categoria":"Geral","preRequisito":"Característica Conjuração ou Magia de Pacto","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Caldeirão de Tasha para Tudo","repetivel":false,"resumo":"Uma Invocação Mística de Bruxo cujos pré-requisitos você atenda.","pericias":0,"especializacoes":0},{"nome":"Iniciado em Artífice","nomeEn":"Artificer Initiate","categoria":"Geral","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Caldeirão de Tasha para Tudo","repetivel":false,"resumo":"Um truque e uma magia de 1º círculo de Artífice (1×/descanso longo) e proficiência com uma ferramenta de artesão.","pericias":0,"especializacoes":0},{"nome":"Iniciado em Combate","nomeEn":"Fighting Initiate","categoria":"Geral","preRequisito":"Proficiência com uma arma marcial","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Caldeirão de Tasha para Tudo","repetivel":false,"resumo":"Um talento de Estilo de Luta à escolha; pode trocar ao subir de nível.","pericias":0,"especializacoes":0},{"nome":"Pistoleiro","nomeEn":"Gunner","categoria":"Geral","preRequisito":"","nivelMin":1,"atributosReq":[],"especiesReq":[],"fonte":"Caldeirão de Tasha para Tudo","repetivel":false,"resumo":"+1 Des. Proficiência com armas de fogo, ignora recarga e sem desvantagem atirando colado.","pericias":0,"especializacoes":0}];
const CAMPOS_AUTOMATICOS = ["classe_armadura", "iniciativa", "deslocamento",
  "bonus_proficiencia", "percepcao_passiva", "dado_vida",
  "atributo_conjuracao", "cd_magia", "bonus_ataque_magia"];
const ATRIBUTO_CONJURACAO_CLASSE = { "Bardo": "carisma", "Bruxo": "carisma",
  "Clérigo": "sabedoria", "Druida": "sabedoria", "Feiticeiro": "carisma",
  "Mago": "inteligencia", "Paladino": "carisma", "Patrulheiro": "sabedoria" };
function talentosUsuario(f) {
  const l = jsonSeguro(((f || {}).dados || {}).talentos_usuario_json, []);
  return Array.isArray(l) ? l : [];
}
function catalogoTalentos(f) {
  return [...CATALOGO_TALENTOS, ...talentosUsuario(f).map(t => ({ ...t, fonte: t.fonte || "Meus conteúdos", doUsuario: true }))];
}
function talentosFicha(f) {
  const d = (f && f.dados) || {};
  const l = jsonSeguro(d.talentos_json, null);
  if (Array.isArray(l)) return l;
  // ficha antiga: talentos em texto livre, casa nomes com o catalogo
  return String(d.talentos || "").split(/[\n;]/).map(x => x.trim()).filter(Boolean)
    .map(nome => CATALOGO_TALENTOS.find(t => t.nome.toLowerCase() === nome.toLowerCase()) ||
      { nome, categoria: "Geral", fonte: FONTE_LIVRO_JOGADOR, resumo: "", pericias: 0, especializacoes: 0 });
}
function salvarTalentos(f, lista) {
  f.dados.talentos_json = JSON.stringify(lista);
  f.dados.talentos = lista.map(t => t.nome).join("\n");
}
function efeitosTalentos(f) {
  const ef = { ca: 0, iniciativa: 0, deslocamento: 0, pvPorNivel: 0,
    pericias: 0, especializacoes: 0, alerta: false };
  talentosFicha(f).forEach(t => {
    const e = t.efeito || {};
    ef.ca += parseInt(e.ca) || 0;
    ef.iniciativa += parseInt(e.iniciativa) || 0;
    ef.deslocamento += parseFloat(e.deslocamento) || 0;
    ef.pvPorNivel += parseInt(e.pvPorNivel) || (t.nome === "Vigoroso" ? 2 : 0);
    ef.pericias += Math.max(0, parseInt(t.pericias) || 0);
    ef.especializacoes += Math.max(0, parseInt(t.especializacoes) || 0);
    if (t.nome === "Alerta") ef.alerta = true;
  });
  return ef;
}
function avisosPreRequisitoTalento(f, t) {
  const d = f.dados || {}, avisos = [];
  const nivel = parseInt(d.nivel) || f.nivel || 1;
  if ((t.nivelMin || 1) > nivel) avisos.push(`exige nível ${t.nivelMin}+ (ficha no nível ${nivel})`);
  if (Array.isArray(t.atributosReq) && t.atributosReq.length &&
      !t.atributosReq.some(k => (parseInt(d["atributo_" + k]) || 0) >= 13))
    avisos.push("exige " + t.atributosReq.map(k =>
      (ATRIBUTOS.find(([a]) => a === k) || [k, k])[1]).join(" ou ") + " 13+");
  if (Array.isArray(t.especiesReq) && t.especiesReq.length) {
    const especie = String(d.raca || f.raca || "").toLowerCase();
    if (!t.especiesReq.some(e => especie.includes(String(e).toLowerCase())))
      avisos.push("exige espécie: " + t.especiesReq.join(", "));
  }
  if (t.preRequisito && /conjura|magia de pacto/i.test(t.preRequisito) &&
      !CONJURADORES.includes(d.classe || f.classe || ""))
    avisos.push("exige característica de conjuração");
  return avisos;
}
function talentosHtml(f) {
  const escolhidos = talentosFicha(f);
  const ef = efeitosTalentos(f);
  const linhaEscolhido = (t, i) => {
    const avisos = avisosPreRequisitoTalento(f, t);
    return `<div class="talento-escolhido"><div>
      <b>${esc(t.nome)}</b><span class="selo-fonte">${esc(t.fonte || FONTE_LIVRO_JOGADOR)}</span>
      <small>${esc(t.categoria || "Geral")}${t.preRequisito ? " · Pré-requisito: " + esc(t.preRequisito) : ""}</small>
      ${t.resumo ? `<small>${esc(t.resumo)}</small>` : ""}
      <small class="talento-origem">Origem: ${t.origem ? esc([t.origem.quando, t.origem.nivel ? "nível " + t.origem.nivel : "", t.origem.porque, t.origem.data].filter(Boolean).join(" · ")) : "não registrada"}</small>
      ${avisos.length ? `<small class="aviso-regra">⚠ Pré-requisito não atendido: ${esc(avisos.join("; "))}. Fica na ficha; confira com o mestre.</small>` : ""}
      </div><span class="hub-acoes"><button type="button" class="btn btn-mini" data-origem-talento="${i}">Origem</button>
      <button type="button" class="btn btn-mini perigo" data-remover-talento="${i}" aria-label="Remover talento ${esc(t.nome)}">✕</button></span></div>`;
  };
  return `<div class="talentos-escolhidos">
      ${escolhidos.length ? escolhidos.map(linhaEscolhido).join("") :
        '<p class="muted">Nenhum talento ainda. Adicione pelo catálogo (comece pelo talento de origem do antecedente).</p>'}
    </div>
    ${ef.pericias || ef.especializacoes ? `<p class="muted">Talentos concedem <b>${ef.pericias}</b> perícia(s) proficiente(s) e <b>${ef.especializacoes}</b> especialização(ões) para marcar no bloco Perícias.</p>` : ""}
    <div class="hub-acoes"><button type="button" class="btn" data-abrir-adicionar-talento>+ Adicionar talento</button></div>
    <div class="campos">${campoFicha(f.dados || {}, "talentos_anotacoes", "Anotações de talentos", "textarea")}</div>`;
}
function filtrarCatalogoTalentos() {
  const q = (($("busca-talento") || {}).value || "").toLowerCase();
  const cat = ($("filtro-categoria-talento") || {}).value || "";
  const fonte = ($("filtro-fonte-talento") || {}).value || "";
  document.querySelectorAll(".talento-item").forEach(el => {
    el.style.display = el.dataset.talentoNome.includes(q) &&
      (!cat || el.dataset.talentoCategoria === cat) &&
      (!fonte || el.dataset.talentoFonte === fonte) ? "" : "none";
  });
}
function adicionarTalento(f, chave, origem, silencioso) {
  if (!f) return;
  aplicarCombateAutomatico(f);
  const [nome, fonte] = String(chave || "").split("|");
  const talento = catalogoTalentos(f).find(t => t.nome === nome && (t.fonte || "") === (fonte || ""));
  if (!talento) return status("Talento não encontrado no catálogo das fontes permitidas.");
  const lista = talentosFicha(f);
  if (!talento.repetivel && lista.some(t => t.nome === nome)) return status(`“${nome}” já está na ficha.`);
  const entrada = { ...talento, efeitoAplicado: {},
    origem: origem || { tipo: "manual", quando: (parseInt(f.dados.nivel) || f.nivel || 1) <= 1 ? "criação" : "nível",
      nivel: parseInt(f.dados.nivel) || f.nivel || 1,
      porque: "Adicionado pelo catálogo de talentos", data: new Date().toISOString().slice(0, 10) } };
  const d = f.dados, nivel = parseInt(d.nivel) || f.nivel || 1;
  const efeito = talento.efeito || {};
  if (efeito.atributo && d["atributo_" + efeito.atributo] !== undefined && d["atributo_" + efeito.atributo] !== "") {
    const antes = parseInt(d["atributo_" + efeito.atributo]) || 10;
    const depois = Math.min(20, antes + 1);
    d["atributo_" + efeito.atributo] = depois;
    entrada.efeitoAplicado.atributo = { chave: efeito.atributo, valor: depois - antes };
  }
  const pvPorNivel = parseInt(efeito.pvPorNivel) || (nome === "Vigoroso" ? 2 : 0);
  if (pvPorNivel && parseInt(d.pv_maximo) > 0) {
    const ganho = pvPorNivel * nivel;
    d.pv_maximo = parseInt(d.pv_maximo) + ganho;
    d.pv_atual = (parseInt(d.pv_atual) || 0) + ganho;
    entrada.efeitoAplicado.pv = ganho;
  }
  lista.push(entrada);
  salvarTalentos(f, lista);
  const avisos = avisosPreRequisitoTalento(f, talento);
  registrarLog(f, "talento", `Talento adicionado: ${nome} (${talento.fonte || FONTE_LIVRO_JOGADOR}) — origem: ${entrada.origem.quando}${entrada.origem.porque ? ", " + entrada.origem.porque : ""}${avisos.length ? " — ⚠ pré-requisito não atendido: " + avisos.join("; ") : ""}.`);
  aplicarCombateAutomatico(f);
  if (!silencioso) {
    agendarAutosave(); renderConteudo();
    status(avisos.length ? `“${nome}” entrou na ficha, mas ⚠ ${avisos.join("; ")}.`
      : `Talento “${nome}” adicionado.`);
  }
}
function removerTalento(f, indice, silencioso) {
  if (!f) return;
  const lista = talentosFicha(f);
  const fora = lista.splice(indice, 1)[0];
  if (!fora) return;
  const d = f.dados, aplicado = fora.efeitoAplicado || {};
  if (aplicado.atributo && aplicado.atributo.valor)
    d["atributo_" + aplicado.atributo.chave] = Math.max(1,
      (parseInt(d["atributo_" + aplicado.atributo.chave]) || 10) - aplicado.atributo.valor);
  if (aplicado.pv && parseInt(d.pv_maximo) > 0) {
    d.pv_maximo = Math.max(1, parseInt(d.pv_maximo) - aplicado.pv);
    d.pv_atual = Math.min(parseInt(d.pv_atual) || 0, d.pv_maximo);
  }
  salvarTalentos(f, lista);
  registrarLog(f, "talento", `Talento removido: ${fora.nome}.`);
  aplicarCombateAutomatico(f);
  if (!silencioso) { agendarAutosave(); renderConteudo(); status(`Talento “${fora.nome}” removido.`); }
}
function modalNovoTalento(f, aoVoltar) {
  if (!f) return;
  abrirModal("Criar talento meu", `<div class="campos">
    <label class="campo largo"><span>Nome do talento *</span><input name="nome" required placeholder="Ex.: Coração de Pedra"></label>
    <label class="campo"><span>Categoria</span><select name="categoria">
      <option>Origem</option><option selected>Geral</option><option>Estilo de Luta</option>
      <option>Dádiva Épica</option><option>Racial</option><option>Do meu pacote</option></select></label>
    <label class="campo"><span>Pré-requisito (texto)</span><input name="preRequisito" placeholder="Ex.: Nível 4+, Força 13+"></label>
    <label class="campo"><span>Nível mínimo</span><input name="nivelMin" type="number" min="1" max="20" value="1"></label>
    <label class="campo"><span>Atributo exigido (13+)</span><select name="atributoReq">
      <option value="">Nenhum</option>${ATRIBUTOS.map(([k, r]) => `<option value="${k}">${r}</option>`).join("")}</select></label>
    <label class="campo check-campo"><span>Pode repetir</span><input type="checkbox" name="repetivel"></label>
    <label class="campo largo"><span>Resumo do que faz</span><textarea name="resumo" rows="3" placeholder="Descreva o efeito em palavras suas"></textarea></label>
    </div>
    <h3 class="lateral-h3">Propriedades que o talento altera</h3>
    <div class="campos">
    <label class="campo"><span>+1 em atributo</span><select name="efeitoAtributo">
      <option value="">Nenhum</option>${ATRIBUTOS.map(([k, r]) => `<option value="${k}">${r}</option>`).join("")}</select></label>
    <label class="campo"><span>Perícias proficientes que concede</span><input name="pericias" type="number" min="0" max="18" value="0"></label>
    <label class="campo"><span>Especializações que concede</span><input name="especializacoes" type="number" min="0" max="18" value="0"></label>
    <label class="campo"><span>PV máximos por nível</span><input name="pvPorNivel" type="number" min="0" max="10" value="0"></label>
    <label class="campo"><span>Bônus de CA</span><input name="ca" type="number" min="-5" max="10" value="0"></label>
    <label class="campo"><span>Bônus de iniciativa</span><input name="iniciativa" type="number" min="-5" max="10" value="0"></label>
    <label class="campo"><span>Deslocamento extra (m)</span><input name="deslocamento" type="number" min="0" max="30" step="0.5" value="0"></label>
    </div>
    <p class="muted">O talento entra no catálogo desta ficha com fonte “Meus conteúdos” e fica salvo nela (vai junto no exportar JSON). Perícias e especializações você marca no bloco Perícias; os outros bônus o app soma sozinho.</p>`,
    async dados => {
      const nome = String(dados.nome || "").trim();
      if (!nome) throw new Error("Dê um nome ao talento.");
      const meus = talentosUsuario(f);
      if (meus.some(t => t.nome.toLowerCase() === nome.toLowerCase()) ||
          CATALOGO_TALENTOS.some(t => t.nome.toLowerCase() === nome.toLowerCase()))
        throw new Error("Já existe um talento com esse nome no catálogo.");
      meus.push({ nome, nomeEn: "", categoria: dados.categoria || "Geral",
        preRequisito: String(dados.preRequisito || "").trim(),
        nivelMin: Math.min(20, Math.max(1, parseInt(dados.nivelMin) || 1)),
        atributosReq: dados.atributoReq ? [dados.atributoReq] : [], especiesReq: [],
        fonte: "Meus conteúdos", repetivel: dados.repetivel === "on" || dados.repetivel === "sim",
        resumo: String(dados.resumo || "").trim(),
        pericias: Math.max(0, parseInt(dados.pericias) || 0),
        especializacoes: Math.max(0, parseInt(dados.especializacoes) || 0),
        efeito: { atributo: dados.efeitoAtributo || "",
          pvPorNivel: parseInt(dados.pvPorNivel) || 0, ca: parseInt(dados.ca) || 0,
          iniciativa: parseInt(dados.iniciativa) || 0,
          deslocamento: parseFloat(dados.deslocamento) || 0 },
        doUsuario: true });
      f.dados.talentos_usuario_json = JSON.stringify(meus);
      registrarLog(f, "talento", `Talento criado pelo usuário: ${nome} (fonte: Meus conteúdos).`);
      agendarAutosave(); renderConteudo();
      status(`Talento “${nome}” criado. Adicione pelo catálogo para usar na ficha.`);
      if (aoVoltar) setTimeout(aoVoltar, 0);
    }, "Criar talento");
}
function excluirTalentoUsuario(f, nome) {
  if (!f) return;
  const meus = talentosUsuario(f).filter(t => t.nome !== nome);
  f.dados.talentos_usuario_json = JSON.stringify(meus);
  registrarLog(f, "talento", `Talento criado excluído do catálogo: ${nome} (cópias já na ficha ficam).`);
  agendarAutosave(); renderConteudo(); status(`Talento “${nome}” excluído do catálogo.`);
}
function marcarCampoManual(f, campo, valor) {
  if (!f) return;
  const d = f.dados = f.dados || {};
  const manual = jsonSeguro(d.auto_manual_json, {});
  const autoValores = jsonSeguro(d.auto_valores_json, {});
  if (valor === "" || valor === undefined || valor === null) {
    delete manual[campo]; delete autoValores[campo];
  } else {
    manual[campo] = true; delete autoValores[campo];
  }
  d.auto_manual_json = JSON.stringify(manual);
  d.auto_valores_json = JSON.stringify(autoValores);
}
function aplicarCombateAutomatico(f) {
  if (!f) return;
  const d = f.dados = f.dados || {};
  const classe = d.classe || f.classe || "";
  const nivel = Math.min(20, Math.max(1, parseInt(d.nivel) || f.nivel || 1));
  const prof = 2 + Math.floor((nivel - 1) / 4);
  aplicarResistenciasAutomaticas(f);
  const ef = efeitosTalentos(f);
  const especie = especieCatalogo(d.raca || f.raca || "");
  const dex = modNum(d.atributo_destreza);
  const caCalc = calcularCA(f);
  const ca = caCalc.total;
  d.ca_conta = caCalc.conta || "";
  aplicarEspacosAutomaticos(f);
  const atributoConj = d.atributo_conjuracao || ATRIBUTO_CONJURACAO_CLASSE[classe] || "";
  const classes = classesFicha(f);
  const calculados = {
    classe_armadura: ca,
    iniciativa: (d.atributo_destreza === undefined || d.atributo_destreza === "") ? null
      : dex + (ef.alerta ? prof : 0) + ef.iniciativa,
    deslocamento: especie ? String(especie.deslocamento + ef.deslocamento).replace(".", ",") + " m" : null,
    bonus_proficiencia: prof,
    percepcao_passiva: 10 + modNum(d.atributo_sabedoria) +
      bonusPericia(d, "Percepção", prof),
    dado_vida: classes.length ? classes.map(c => `${c.nivel}d${c.dado}`).join(" + ") : null,
    atributo_conjuracao: ATRIBUTO_CONJURACAO_CLASSE[classe] || null,
    cd_magia: atributoConj ? 8 + prof + modNum(d["atributo_" + atributoConj]) : null,
    bonus_ataque_magia: atributoConj ? prof + modNum(d["atributo_" + atributoConj]) : null,
  };
  const manual = jsonSeguro(d.auto_manual_json, {});
  const autoValores = jsonSeguro(d.auto_valores_json, {});
  let mudouRegistro = false;
  CAMPOS_AUTOMATICOS.forEach(campo => {
    const calculado = calculados[campo];
    if (calculado === null || calculado === undefined) return;
    const atual = d[campo];
    if (manual[campo]) {
      if (atual === "" || atual === undefined) { delete manual[campo]; mudouRegistro = true; }
      else return;
    }
    if (atual === "" || atual === undefined || String(atual) === String(autoValores[campo]) ||
        String(atual) === String(calculado)) {
      d[campo] = calculado;
      if (String(autoValores[campo]) !== String(calculado)) { autoValores[campo] = calculado; mudouRegistro = true; }
    } else if (autoValores[campo] === undefined) {
      // valor preexistente sem registro: foi digitado pelo usuario, nao sobrescreve
      manual[campo] = true; mudouRegistro = true;
    } else {
      d[campo] = calculado; autoValores[campo] = calculado; mudouRegistro = true;
    }
  });
  if (mudouRegistro) {
    d.auto_manual_json = JSON.stringify(manual);
    d.auto_valores_json = JSON.stringify(autoValores);
  }
  // PV inicial calculado preenche quando vazio (configuracao da ficha)
  const cfg = configFicha(f);
  if (cfg.pvInicial === "calculado" && nivel === 1 && DADO_VIDA_CLASSE[classe]) {
    const esperado = DADO_VIDA_CLASSE[classe] + modNum(d.atributo_constituicao) + ef.pvPorNivel;
    const registrado = jsonSeguro(d.auto_valores_json, {});
    if (!(parseInt(d.pv_maximo) > 0) || parseInt(d.pv_maximo) === registrado.pv_maximo_calc) {
      const estavaCheio = !(parseInt(d.pv_atual) > 0) || parseInt(d.pv_atual) === parseInt(d.pv_maximo);
      d.pv_maximo = esperado;
      if (estavaCheio) d.pv_atual = esperado;
      registrado.pv_maximo_calc = esperado;
      d.auto_valores_json = JSON.stringify(registrado);
    }
  }
}



// ---------- pilha 11: pericias Prof./Esp./1/2 Prof. (checkboxes
// somaveis independentes) e resistencias automaticas da classe ----------
// Regras 2024 (catalogo local App.tsx/rules.ts): proficiencia soma o
// bonus; Especializacao dobra numa pericia proficiente (Ladino 1 e 6,
// Bardo 2 e 9, Patrulheiro 2 e 9, Erudito do Mago 2, talento
// Especialista em Pericia); metade do bonus e o Faz-Tudo/Versatilidade
// do Bardo nivel 2, so em teste sem proficiencia. Nao existe maestria
// triplicada: dado antigo nivel 3 / maestria_ migra para Prof.+Esp.+1/2
// marcado, e o 1/2 so conta sem proficiencia.
function flagsPericia(d, p) {
  d = d || {};
  const nivelAntigo = parseInt(d["nivel_pericia_" + p]);
  return {
    prof: d["pericia_" + p] === "sim" || nivelAntigo >= 1,
    esp: d["especializacao_" + p] === "sim" || nivelAntigo >= 2,
    meio: d["meio_bonus_" + p] === "sim" || d["maestria_" + p] === "sim" || nivelAntigo >= 3,
  };
}
function nivelPericia(d, p) { const f = flagsPericia(d, p); return f.esp ? 2 : f.prof ? 1 : 0; }
function definirFlagPericia(d, p, tipo, ligado) {
  const f = flagsPericia(d, p);
  f[tipo] = !!ligado;
  d["pericia_" + p] = f.prof ? "sim" : "";
  d["especializacao_" + p] = f.esp ? "sim" : "";
  d["meio_bonus_" + p] = f.meio ? "sim" : "";
  d["nivel_pericia_" + p] = f.esp ? 2 : f.prof ? 1 : 0;
  delete d["maestria_" + p];
  return f;
}
function definirNivelPericia(d, p, nivel) {
  const n = Math.min(2, Math.max(0, parseInt(nivel) || 0));
  definirFlagPericia(d, p, "prof", n >= 1);
  definirFlagPericia(d, p, "esp", n >= 2);
  return n;
}
const bonusPericia = (d, p, prof) => {
  // checkboxes somaveis de verdade: cada circulo marcado soma o seu
  // valor, sem um desmarcar nem anular o outro (Prof. + Esp. + 1/2).
  const f = flagsPericia(d, p);
  return (f.prof ? prof : 0) + (f.esp ? prof : 0) +
    (f.meio ? Math.floor(prof / 2) : 0);
};
function especializacoesEsperadas(f) {
  let total = 0; const fontes = [];
  classesFicha(f).forEach(c => {
    const q = c.classe === "Ladino" ? (c.nivel >= 6 ? 4 : 2)
      : c.classe === "Bardo" ? (c.nivel >= 9 ? 4 : c.nivel >= 2 ? 2 : 0)
      : c.classe === "Patrulheiro" ? (c.nivel >= 9 ? 3 : c.nivel >= 2 ? 1 : 0)
      : c.classe === "Mago" && c.nivel >= 2 ? 1 : 0;
    if (q) { total += q; fontes.push(c.classe === "Mago"
      ? "Erudito (Mago nível 2): 1 entre Arcanismo, História, Investigação, Medicina, Natureza ou Religião"
      : `${c.classe} nível ${c.nivel}: ${q}`); }
  });
  talentosFicha(f).forEach(t => {
    const q = Math.max(0, parseInt(t.especializacoes) || 0);
    if (q) { total += q; fontes.push(`${t.nome}: +${q}`); }
  });
  return { total, fontes };
}
const versatilidadeBardo = f => classesFicha(f).some(c => c.classe === "Bardo" && c.nivel >= 2);
// 7. resistencias proficientes da classe (rules.ts local), ajuste manual
const RESISTENCIAS_CLASSE = { "Bárbaro": ["forca", "constituicao"],
  "Bardo": ["destreza", "carisma"], "Bruxo": ["sabedoria", "carisma"],
  "Clérigo": ["sabedoria", "carisma"], "Druida": ["inteligencia", "sabedoria"],
  "Feiticeiro": ["constituicao", "carisma"], "Guerreiro": ["forca", "constituicao"],
  "Ladino": ["destreza", "inteligencia"], "Mago": ["inteligencia", "sabedoria"],
  "Monge": ["forca", "destreza"], "Paladino": ["sabedoria", "carisma"],
  "Patrulheiro": ["forca", "destreza"] };
function aplicarResistenciasAutomaticas(f) {
  if (!f) return;
  const d = f.dados = f.dados || {};
  const classe = d.classe || f.classe || "";
  const daClasse = RESISTENCIAS_CLASSE[classe];
  if (!daClasse || d.resistencias_auto_classe === classe) return;
  const manuais = jsonSeguro(d.resistencias_manuais_json, {});
  const anterior = RESISTENCIAS_CLASSE[d.resistencias_auto_classe] || [];
  // troca de classe: desmarca as da classe anterior que nao foram ajuste
  // manual nem sao da nova; marca as da nova. Primeira vez (sem registro)
  // so marca, sem apagar o que ja estava na ficha.
  anterior.forEach(k => { if (!daClasse.includes(k) && !manuais[k]) d["salvaguarda_" + k] = ""; });
  daClasse.forEach(k => { if (!manuais[k]) d["salvaguarda_" + k] = "sim"; });
  d.resistencias_auto_classe = classe;
}

// Armaduras do Livro do Jogador: base e teto de Destreza (null = soma
// toda a Des; 0 = nao soma Des). Reaproveita a tabela do rules.ts local.
const ARMADURAS_CATALOGO = [
  { nome: "Acolchoada", base: 11, tetoDes: null, tipo: "leve", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Couro", base: 11, tetoDes: null, tipo: "leve", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Couro batido", base: 12, tetoDes: null, tipo: "leve", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Gibão de peles", base: 12, tetoDes: 2, tipo: "média", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Camisão de malha", base: 13, tetoDes: 2, tipo: "média", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Brunea", base: 14, tetoDes: 2, tipo: "média", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Peitoral", base: 14, tetoDes: 2, tipo: "média", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Meia-armadura", base: 15, tetoDes: 2, tipo: "média", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Cota de anéis", base: 14, tetoDes: 0, tipo: "pesada", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Cota de malha", base: 16, tetoDes: 0, tipo: "pesada", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Cota de talas", base: 17, tetoDes: 0, tipo: "pesada", fonte: FONTE_LIVRO_JOGADOR },
  { nome: "Placas", base: 18, tetoDes: 0, tipo: "pesada", fonte: FONTE_LIVRO_JOGADOR },
];
const semAcento = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function armaduraEquipada(d) {
  const texto = semAcento([d.armaduras, d.equipamentos,
    ...itensLista(d).filter(i => i.equipado !== "nao").map(i => i.nome)].join(" ; "));
  // a mais especifica primeiro (couro batido antes de couro, etc.)
  const ordem = [...ARMADURAS_CATALOGO].sort((a, b) => b.nome.length - a.nome.length);
  return ordem.find(a => texto.includes(semAcento(a.nome))) ||
    (/placa|plate/.test(texto) ? ARMADURAS_CATALOGO.find(a => a.nome === "Placas") : null) ||
    (/chain shirt/.test(texto) ? ARMADURAS_CATALOGO.find(a => a.nome === "Camisão de malha") : null) ||
    (/chain mail/.test(texto) ? ARMADURAS_CATALOGO.find(a => a.nome === "Cota de malha") : null) ||
    (/studded/.test(texto) ? ARMADURAS_CATALOGO.find(a => a.nome === "Couro batido") : null) ||
    (/leather/.test(texto) ? ARMADURAS_CATALOGO.find(a => a.nome === "Couro") : null);
}
function calcularCA(f) {
  const d = f.dados || {}, classe = d.classe || f.classe || "";
  const classes = classesFicha(f).map(c => c.classe);
  const dex = modNum(d.atributo_destreza);
  const ef = efeitosTalentos(f);
  const textoEquip = semAcento([d.armaduras, d.equipamentos, d.armas,
    ...itensLista(d).map(i => i.nome)].join(" ; "));
  const temEscudo = /escudo|shield/.test(textoEquip);
  const armadura = armaduraEquipada(d);
  const partes = [];
  let base = null;
  if (armadura) {
    const somaDes = armadura.tetoDes === null ? dex : Math.min(armadura.tetoDes, dex);
    base = armadura.base + somaDes;
    partes.push(`${armadura.nome} ${armadura.base}` +
      (armadura.tetoDes === 0 ? " (pesada: sem Destreza)"
        : ` ${somaDes >= 0 ? "+" : "−"} ${Math.abs(somaDes)} Des${armadura.tetoDes === 2 ? " (média: teto +2)" : ""}`));
  } else if (classes.includes("Bárbaro") || classe === "Bárbaro") {
    base = 10 + dex + modNum(d.atributo_constituicao);
    partes.push(`Defesa sem armadura (Bárbaro) 10 ${dex >= 0 ? "+" : "−"} ${Math.abs(dex)} Des + ${modNum(d.atributo_constituicao)} Con`);
  } else if (classes.includes("Monge") || classe === "Monge") {
    base = 10 + dex + modNum(d.atributo_sabedoria);
    partes.push(`Defesa sem armadura (Monge) 10 ${dex >= 0 ? "+" : "−"} ${Math.abs(dex)} Des + ${modNum(d.atributo_sabedoria)} Sab`);
    if (temEscudo) partes.push("escudo não soma na Defesa sem armadura do Monge");
  } else if (d.atributo_destreza !== undefined && d.atributo_destreza !== "") {
    base = 10 + dex;
    partes.push(`Sem armadura 10 ${dex >= 0 ? "+" : "−"} ${Math.abs(dex)} Des`);
  }
  if (base === null) return { total: null, conta: "" };
  let total = base;
  const mongeSemArmadura = !armadura && (classes.includes("Monge") || classe === "Monge") &&
    !(classes.includes("Bárbaro") || classe === "Bárbaro");
  if (temEscudo && !mongeSemArmadura) { total += 2; partes.push("+2 escudo"); }
  // itens registrados que somam CA (campo ca no item ou "+N CA" no nome)
  itensLista(d).forEach(i => {
    const bonus = parseInt(i.ca) || parseInt((String(i.nome || "").match(/\+(\d+)\s*(?:de\s*)?CA/i) || [])[1]) || 0;
    if (bonus && i.nome) { total += bonus; partes.push(`+${bonus} ${i.nome}`); }
  });
  if (ef.ca) { total += ef.ca; partes.push(`+${ef.ca} talentos`); }
  return { total, conta: partes.join(" · ") + ` = ${total}` };
}

// Espacos de magia automaticos: conjurador completo, meio conjurador e
// pacto do Bruxo separado. Multiclasse de conjuradores usa a tabela
// combinada (nivel de conjurador = completo + metade do meio, arredondado
// para cima conforme o Livro do Jogador 2024); pacto fica fora da tabela.
const TIPO_CONJURADOR = { "Bardo": "completo", "Clérigo": "completo", "Druida": "completo",
  "Feiticeiro": "completo", "Mago": "completo", "Paladino": "meio",
  "Patrulheiro": "meio", "Bruxo": "pacto" };
function espacosAutomaticos(f) {
  const classes = classesFicha(f);
  const conjuradoras = classes.filter(c => TIPO_CONJURADOR[c.classe]);
  if (!conjuradoras.length) return null;
  const porClasse = conjuradoras.map(c => {
    const tipo = TIPO_CONJURADOR[c.classe];
    const atributo = ATRIBUTO_CONJURACAO_CLASSE[c.classe] || "";
    const prof = bonusProficiencia(f);
    const modAtr = atributo ? modNum((f.dados || {})["atributo_" + atributo]) : 0;
    return { classe: c.classe, nivel: c.nivel, tipo, atributo,
      cd: atributo ? 8 + prof + modAtr : null,
      ataque: atributo ? prof + modAtr : null,
      espacos: espacosParaNivel(c.classe, c.nivel) || [] };
  });
  const nivelConjurador = conjuradoras.reduce((s, c) =>
    s + (TIPO_CONJURADOR[c.classe] === "completo" ? c.nivel
      : TIPO_CONJURADOR[c.classe] === "meio" ? Math.ceil(c.nivel / 2) : 0), 0);
  const naoPacto = conjuradoras.filter(c => TIPO_CONJURADOR[c.classe] !== "pacto");
  let espacos = Array(9).fill(0), conta = "";
  if (naoPacto.length === 1 && conjuradoras.length === 1) {
    const linha = espacosParaNivel(naoPacto[0].classe, naoPacto[0].nivel) || [];
    linha.forEach((n, i) => espacos[i] = n || 0);
    conta = `Tabela de ${naoPacto[0].classe} nível ${naoPacto[0].nivel}`;
  } else if (naoPacto.length) {
    const linha = ESPACOS_CONJURADOR_COMPLETO[Math.min(20, Math.max(1, nivelConjurador)) - 1] || [];
    linha.forEach((n, i) => espacos[i] = n || 0);
    conta = `Multiclasse: nível de conjurador ${nivelConjurador} ` +
      `(${naoPacto.map(c => `${c.classe} ${c.nivel}`).join(" + ")}) na tabela combinada`;
  }
  const bruxo = conjuradoras.find(c => c.classe === "Bruxo");
  let pacto = null;
  if (bruxo) {
    const linha = espacosParaNivel("Bruxo", bruxo.nivel) || [];
    const circulo = linha.findIndex(n => n > 0) + 1;
    pacto = { qtd: circulo ? linha[circulo - 1] : 0, circulo: circulo || 1, nivel: bruxo.nivel };
    conta += (conta ? " · " : "") + `Pacto do Bruxo ${bruxo.nivel}: ${pacto.qtd} espaço(s) de ${pacto.circulo}º círculo (descanso curto)`;
  }
  return { espacos, pacto, porClasse, conta, nivelConjurador };
}
function aplicarEspacosAutomaticos(f) {
  const auto = espacosAutomaticos(f);
  if (!auto) return null;
  const d = f.dados;
  const atuais = espacosLista(d);
  const registro = jsonSeguro(d.auto_valores_json, {});
  const ultimoAuto = Array.isArray(registro.espacos_auto) ? registro.espacos_auto : null;
  const totaisAtuais = atuais.map(e => parseInt(e.total) || 0);
  const vazio = totaisAtuais.every(n => !n);
  const igualAuto = ultimoAuto && JSON.stringify(totaisAtuais) === JSON.stringify(ultimoAuto);
  if (vazio || igualAuto) {
    d.espacos_json = JSON.stringify(auto.espacos.map((total, i) => ({
      total, usados: Math.min(parseInt(atuais[i].usados) || 0, total) })));
    registro.espacos_auto = auto.espacos;
    d.auto_valores_json = JSON.stringify(registro);
  }
  // pacto sempre registrado a parte (nao mistura com a tabela)
  d.espacos_pacto_json = JSON.stringify(auto.pacto || {});
  return auto;
}

// Antecedentes do Livro do Jogador 2024 (16). O catalogo local do Muse
// so tinha 4 do SRD 5.2; os demais entram com atributos/pericias/
// ferramenta/talento de origem conhecidos; equipamento item a item
// do pacote do Livro do Jogador 2024, com fonte em cada item.
// Equipamento: pacote do antecedente ou 50 PO no lugar dele.
const PACOTES_ANTECEDENTE = {"Acólito": "Suprimentos de caligrafia|1,Livro de orações|1,Símbolo sagrado|1,Pergaminho (folha)|10,Manto|1", "Artesão": "Ferramenta de artesão (a escolhida)|1,Bolsa|2,Roupas de viajante|1", "Artista": "Instrumento musical (o escolhido)|1,Fantasia|2,Espelho|1,Perfume (frasco)|1,Roupas de viajante|1", "Camponês": "Foice|1,Ferramentas de carpinteiro|1,Panela de ferro|1,Pá|1,Roupas de viajante|1", "Charlatão": "Kit de falsificação|1,Fantasia|1,Roupas finas|1", "Criminoso": "Adaga|2,Ferramentas de ladrão|1,Pé de cabra|1,Bolsa|2,Roupas de viajante|1", "Eremita": "Cajado|1,Kit de herbalismo|1,Lamparina|1,Livro (filosofia)|1,Pergaminho (folha)|5,Roupas de viajante|1", "Escriba": "Suprimentos de caligrafia|1,Lamparina|1,Óleo (frasco)|3,Pergaminho (folha)|12,Roupas finas|1", "Guarda": "Lança|1,Besta leve|1,Virote|20,Conjunto de jogos (o escolhido)|1,Lanterna coberta|1,Algemas|1,Aljava|1,Roupas de viajante|1", "Guia": "Arco curto|1,Flecha|20,Ferramentas de cartógrafo|1,Saco de dormir|1,Tenda|1,Aljava|1,Roupas de viajante|1", "Marinheiro": "Adaga|1,Ferramentas de navegador|1,Corda (15 m)|1,Roupas de viajante|1", "Mercador": "Ferramentas de navegador|1,Bolsa|2,Roupas de viajante|1", "Nobre": "Conjunto de jogos (o escolhido)|1,Perfume (frasco)|1,Roupas finas|1", "Sábio": "Cajado|1,Suprimentos de caligrafia|1,Livro (história)|1,Pergaminho (folha)|8,Manto|1", "Soldado": "Lança|1,Arco curto|1,Flecha|20,Conjunto de jogos (o escolhido)|1,Kit de curandeiro|1,Aljava|1,Roupas de viajante|1", "Andarilho": "Adaga|2,Ferramentas de ladrão|1,Conjunto de jogos|1,Saco de dormir|1,Bolsa|2,Roupas de viajante|1"};
const ANTECEDENTES_CATALOGO = [
  ["Acólito", ["inteligencia","sabedoria","carisma"], ["Intuição","Religião"], "Suprimentos de caligrafia", "Iniciado em Magia", "Suprimentos de caligrafia, livro de orações, símbolo sagrado, pergaminhos, manto, 8 PO"],
  ["Artesão", ["forca","destreza","inteligencia"], ["Investigação","Persuasão"], "Uma ferramenta de artesão", "Artesão", "Ferramenta de artesão, 2 bolsas, roupas de viajante, 32 PO"],
  ["Artista", ["forca","destreza","carisma"], ["Acrobacia","Atuação"], "Um instrumento musical", "Músico", "Instrumento musical, 2 fantasias, espelho, perfume, roupas de viajante, 11 PO"],
  ["Camponês", ["forca","constituicao","sabedoria"], ["Adestrar Animais","Natureza"], "Ferramentas de carpinteiro", "Vigoroso", "Foice, ferramentas de carpinteiro, panela de ferro, pá, roupas de viajante, 30 PO"],
  ["Charlatão", ["destreza","constituicao","carisma"], ["Enganação","Prestidigitação"], "Kit de falsificação", "Habilidoso", "Kit de falsificação, fantasia, roupas finas, 15 PO"],
  ["Criminoso", ["destreza","constituicao","inteligencia"], ["Furtividade","Prestidigitação"], "Ferramentas de ladrão", "Alerta", "Ferramentas de ladrão, 2 adagas, pé de cabra, bolsa, roupas de viajante, 16 PO"],
  ["Eremita", ["constituicao","sabedoria","carisma"], ["Medicina","Religião"], "Kit de herbalismo", "Curandeiro", "Cajado, kit de herbalismo, lamparina, livro, pergaminho, roupas de viajante, 16 PO"],
  ["Escriba", ["destreza","inteligencia","sabedoria"], ["Investigação","Percepção"], "Suprimentos de caligrafia", "Habilidoso", "Suprimentos de caligrafia, lamparina, óleo, pergaminhos, roupas finas, 23 PO"],
  ["Guarda", ["forca","inteligencia","sabedoria"], ["Atletismo","Percepção"], "Um conjunto de jogos", "Alerta", "Lança, besta leve e virotes, conjunto de jogos, algemas, lanterna, roupas de viajante, 12 PO"],
  ["Guia", ["destreza","constituicao","sabedoria"], ["Furtividade","Sobrevivência"], "Ferramentas de cartógrafo", "Iniciado em Magia", "Arco curto e flechas, ferramentas de cartógrafo, saco de dormir, tenda, roupas de viajante, 3 PO"],
  ["Marinheiro", ["forca","destreza","sabedoria"], ["Acrobacia","Percepção"], "Ferramentas de navegador", "Brigão de Taverna", "Adaga, ferramentas de navegador, corda, roupas de viajante, 20 PO"],
  ["Mercador", ["constituicao","inteligencia","carisma"], ["Adestrar Animais","Persuasão"], "Ferramentas de navegador", "Sortudo", "Ferramentas de navegador, 2 bolsas, roupas de viajante, 22 PO"],
  ["Nobre", ["forca","inteligencia","carisma"], ["História","Persuasão"], "Um conjunto de jogos", "Habilidoso", "Conjunto de jogos, perfume, roupas finas, 29 PO"],
  ["Sábio", ["constituicao","inteligencia","sabedoria"], ["Arcanismo","História"], "Suprimentos de caligrafia", "Iniciado em Magia", "Cajado, suprimentos de caligrafia, livro, pergaminhos, manto, 8 PO"],
  ["Soldado", ["forca","destreza","constituicao"], ["Atletismo","Intimidação"], "Um conjunto de jogos", "Atacante Selvagem", "Lança, arco curto e flechas, conjunto de jogos, kit de curandeiro, roupas de viajante, 14 PO"],
  ["Andarilho", ["destreza","sabedoria","carisma"], ["Intuição","Furtividade"], "Ferramentas de ladrão", "Sortudo", "Adagas, ferramentas de ladrão, conjunto de jogos, saco de dormir, bolsa, roupas de viajante, 16 PO"],
].map(([nome, atributos, pericias, ferramenta, talento, equipamento]) => {
  // escolhas reais que o antecedente concede (ferramenta, talento,
  // itens do pacote): o modal deixa selecionar e aplica o escolhido
  const FERRAMENTAS_ARTESAO = ["Ferramentas de alquimista","Suprimentos de cervejeiro","Suprimentos de caligrafia","Ferramentas de carpinteiro","Ferramentas de cartógrafo","Ferramentas de sapateiro","Utensílios de cozinheiro","Ferramentas de soprador de vidro","Ferramentas de joalheiro","Ferramentas de coureiro","Ferramentas de pedreiro","Suprimentos de pintor","Ferramentas de oleiro","Ferramentas de ferreiro","Ferramentas de funileiro","Ferramentas de tecelão","Ferramentas de entalhador"];
  const INSTRUMENTOS = ["Alaúde","Flauta","Gaita de foles","Lira","Tambor","Trombeta","Viola","Charamela","Dulcimer","Flauta de Pan"];
  const JOGOS = ["Conjunto de dados","Baralho","Xadrez do dragão","Três dragões (cartas)"];
  const ferramentaOpcoes = /ferramenta de artesão/i.test(ferramenta) ? FERRAMENTAS_ARTESAO
    : /instrumento musical/i.test(ferramenta) ? INSTRUMENTOS
    : /conjunto de jogos/i.test(ferramenta) ? JOGOS : [];
  const talentoOpcoes = talento === "Iniciado em Magia"
    ? ["Iniciado em Magia (Clérigo)", "Iniciado em Magia (Druida)", "Iniciado em Magia (Mago)"]
    : talento === "Artesão" ? FERRAMENTAS_ARTESAO
    : talento === "Músico" ? INSTRUMENTOS
    : talento === "Habilidoso" ? [...PERICIAS, ...FERRAMENTAS_ARTESAO, ...INSTRUMENTOS, ...JOGOS]
    : [];
  const talentoEscolhas = talento === "Artesão" || talento === "Músico" || talento === "Habilidoso" ? 3 : 1;
  const partesEquip = equipamento.split(",").map(x => x.trim()).filter(Boolean);
  const poParte = partesEquip.find(x => /^\d+ PO$/i.test(x));
  const equipamentoPO = poParte ? parseInt(poParte) : 0;
  // pacote item a item do Livro do Jogador 2024: nome, quantidade e
  // fonte em cada item (fontes permitidas filtram item a item)
  const equipamentoItens = (PACOTES_ANTECEDENTE[nome] || "").split(",").filter(Boolean)
    .map(parte => { const [nomeItem, qtd] = parte.split("|");
      return { nome: nomeItem.trim(), qtd: parseInt(qtd) || 1, fonte: FONTE_LIVRO_JOGADOR }; });
  return { nome, atributos, pericias, ferramenta, ferramentaOpcoes, talento,
    talentoOpcoes, talentoEscolhas, equipamento, equipamentoItens, equipamentoPO,
    fonte: FONTE_LIVRO_JOGADOR };
});
const antecedenteCatalogo = nome =>
  ANTECEDENTES_CATALOGO.find(a => a.nome === nome) || null;

function modalAntecedente(f) {
  if (!f) return;
  coletarFormFicha();
  const d = f.dados;
  const permitidos = ANTECEDENTES_CATALOGO.filter(a => fontePermitida(f, a.fonte));
  const atual = antecedenteCatalogo(d.antecedente) || permitidos[0] || ANTECEDENTES_CATALOGO[0];
  const opcoes = permitidos.map(a =>
    `<option value="${esc(a.nome)}"${a.nome === atual.nome ? " selected" : ""}>${esc(a.nome)} · ${esc(a.fonte)}</option>`).join("");
  const blocoDetalhe = a => `
    <p><b>${esc(a.nome)}</b><span class="selo-fonte">${esc(a.fonte)}</span></p>
    <ul class="antecedente-detalhe">
      <li>Atributos: ${a.atributos.map(k => (ATRIBUTOS.find(([x]) => x === k) || [k, k])[1]).join(", ")}</li>
      <li>Perícias: ${a.pericias.join(" e ")}</li>
      <li>Ferramenta: ${esc(a.ferramenta)}</li>
      <li>Talento de origem: ${esc(a.talento)}</li>
      <li>Equipamento: ${esc(a.equipamento)} (ou 50 PO no lugar do pacote)</li>
    </ul>
    <div class="campos">
      <label class="campo"><span>Aumentos de atributo</span><select name="modo_aumento" id="ant-modo">
        <option value="2-1">+2 em um e +1 em outro</option>
        <option value="1-1-1">+1 nos três</option></select></label>
      <label class="campo"><span>+2 em</span><select name="aumento_dois" id="ant-dois">
        ${a.atributos.map(k => `<option value="${k}">${(ATRIBUTOS.find(([x]) => x === k) || [k, k])[1]}</option>`).join("")}</select></label>
      <label class="campo"><span>+1 em</span><select name="aumento_um" id="ant-um">
        ${a.atributos.map((k, i) => `<option value="${k}"${i === 1 ? " selected" : ""}>${(ATRIBUTOS.find(([x]) => x === k) || [k, k])[1]}</option>`).join("")}</select></label>
      <label class="campo"><span>Equipamento inicial</span><select name="equipamento_modo">
        <option value="pacote">Pacote do antecedente (itens abaixo)</option>
        <option value="ouro">50 PO no lugar do pacote</option>
        <option value="nenhum">Não adicionar equipamento</option></select></label>
      ${a.ferramentaOpcoes.length ? `<label class="campo"><span>Ferramenta do antecedente (escolha)</span>
        <select name="ferramenta_escolha">${a.ferramentaOpcoes.map(o => `<option>${esc(o)}</option>`).join("")}</select></label>` : ""}
      ${a.talento === "Iniciado em Magia" ? `<label class="campo"><span>Talento de origem (lista)</span>
        <select name="talento_escolha_1">${a.talentoOpcoes.map(o =>
          `<option${(a.nome === "Acólito" && o.includes("Clérigo")) || (a.nome === "Guia" && o.includes("Druida")) || (a.nome === "Sábio" && o.includes("Mago")) ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>` : ""}
      ${a.talentoEscolhas === 3 ? [1,2,3].map(i => `<label class="campo"><span>${esc(a.talento)}: escolha ${i} de 3</span>
        <select name="talento_escolha_${i}"><option value="">— não escolher agora —</option>
        ${a.talentoOpcoes.map(o => `<option>${esc(o)}</option>`).join("")}</select></label>`).join("") : ""}
    </div>
    <h4>Perícias do antecedente</h4>
    <div class="antecedente-escolhas">
      ${a.pericias.map((pericia, i) => `<label class="antecedente-escolha">
        <input type="checkbox" name="pericia_${i}" checked>
        <span><b>${esc(pericia)}</b> proficiente${flagsPericia(d, pericia).prof ? " (já proficiente: pode trocar abaixo)" : ""}</span>
        <select name="pericia_sub_${i}" aria-label="Trocar ${esc(pericia)} por outra perícia">
          <option value="">Manter ${esc(pericia)}</option>
          ${PERICIAS.filter(x => x !== pericia).map(x => `<option value="${esc(x)}">Trocar por ${esc(x)}</option>`).join("")}
        </select></label>`).join("")}
    </div>
    <h4>Itens do pacote</h4>
    <div class="antecedente-escolhas">
      ${a.equipamentoItens.filter(item => fontePermitida(f, item.fonte)).map(item => { const i = a.equipamentoItens.indexOf(item); return `<label class="antecedente-escolha">
        <input type="checkbox" name="equip_item_${i}" checked><span><b>${item.qtd}×</b> ${esc(item.nome)}</span><span class="selo-fonte">${esc(item.fonte)}</span></label>`; }).join("")}
      ${a.equipamentoPO ? `<label class="antecedente-escolha">
        <input type="checkbox" name="equip_po" checked><span>${a.equipamentoPO} PO do pacote</span></label>` : ""}
    </div>
    <p class="muted">Ao confirmar: só o escolhido entra — perícias marcadas, ferramenta escolhida, talento de origem com origem registrada, itens marcados um a um na mochila e aumentos somados (teto 20). Reaplicar ou trocar de antecedente desfaz as concessões anteriores registradas.</p>`;
  abrirModal("Antecedente", `<div class="campos">
      <label class="campo largo"><span>Antecedente (${permitidos.length} das fontes permitidas)</span>
      <select name="antecedente_nome" id="ant-nome">${opcoes}</select></label></div>
    <div id="ant-detalhe">${blocoDetalhe(atual)}</div>`,
    async dados => {
      const a = antecedenteCatalogo(dados.antecedente_nome);
      if (!a) throw new Error("Escolha um antecedente do catálogo.");
      aplicarAntecedente(f, a, dados);
    }, "Aplicar antecedente");
  const seletor = $("ant-nome");
  if (seletor) seletor.onchange = () => {
    const a = antecedenteCatalogo(seletor.value);
    if (a) { $("ant-detalhe").innerHTML = blocoDetalhe(a); melhorarInputsNumero($("hub-modal")); }
  };
}
function aplicarAntecedente(f, a, dados) {
  const d = f.dados;
  // desfaz concessoes do antecedente anterior registradas na ficha
  const aumentosAntigos = jsonSeguro(d.antecedente_aumentos_json, {});
  Object.entries(aumentosAntigos).forEach(([k, v]) => {
    const atual = parseInt(d["atributo_" + k]);
    if (atual > 0) d["atributo_" + k] = Math.max(1, atual - (parseInt(v) || 0));
  });
  jsonSeguro(d.antecedente_pericias_json, []).forEach(pericia => {
    if (!flagsPericia(d, pericia).esp) definirFlagPericia(d, pericia, "prof", false);
  });
  const ferramentaAntiga = d.antecedente_ferramenta || "";
  if (ferramentaAntiga && d.proficiencias)
    d.proficiencias = String(d.proficiencias).split("\n")
      .filter(l => !l.includes(ferramentaAntiga)).join("\n");
  const talentosAntes = talentosFicha(f);
  const idxTalentoAntigo = talentosAntes.findIndex(t => t.origem && t.origem.tipo === "antecedente");
  if (idxTalentoAntigo >= 0) removerTalento(f, idxTalentoAntigo, true);
  const poAntigo = parseInt(d.antecedente_po_aplicado) || 0;
  if (poAntigo) d.moeda_po = Math.max(0, (parseInt(d.moeda_po) || 0) - poAntigo);
  d.itens_json = JSON.stringify(itensLista(d).filter(i => !i.origemAntecedente));

  d.antecedente = a.nome;
  d.antecedente_fonte = a.fonte;
  const aumentos = {};
  if (dados.modo_aumento === "1-1-1") a.atributos.forEach(k => aumentos[k] = 1);
  else {
    const dois = a.atributos.includes(dados.aumento_dois) ? dados.aumento_dois : a.atributos[0];
    let um = a.atributos.includes(dados.aumento_um) ? dados.aumento_um : a.atributos[1];
    if (um === dois) um = a.atributos.find(k => k !== dois);
    aumentos[dois] = 2; aumentos[um] = 1;
  }
  const aplicados = [];
  Object.entries(aumentos).forEach(([k, v]) => {
    const atual = parseInt(d["atributo_" + k]);
    if (atual > 0) {
      const novo = Math.min(20, atual + v);
      d["atributo_" + k] = novo;
      aplicados.push(`+${novo - atual} ${(ATRIBUTOS.find(([x]) => x === k) || [k, k])[1]}`);
    } else aplicados.push(`+${v} ${(ATRIBUTOS.find(([x]) => x === k) || [k, k])[1]} (atributo ainda vazio: some ao preencher)`);
  });
  d.antecedente_aumentos_json = JSON.stringify(aumentos);
  // pericias escolhidas (com troca opcional)
  const periciasAplicadas = [];
  a.pericias.forEach((pericia, i) => {
    if (dados["pericia_" + i] === undefined) return; // desmarcada no modal
    const escolhida = PERICIAS.includes(dados["pericia_sub_" + i]) ? dados["pericia_sub_" + i] : pericia;
    definirFlagPericia(d, escolhida, "prof", true);
    periciasAplicadas.push(escolhida);
  });
  d.antecedente_pericias_json = JSON.stringify(periciasAplicadas);
  // ferramenta escolhida
  const ferramenta = a.ferramentaOpcoes.includes(dados.ferramenta_escolha)
    ? dados.ferramenta_escolha : a.ferramenta;
  d.antecedente_ferramenta = ferramenta;
  const profs = String(d.proficiencias || "").trim();
  if (!profs.toLowerCase().includes(ferramenta.toLowerCase()))
    d.proficiencias = (profs ? profs + "\n" : "") + ferramenta + ` (antecedente ${a.nome})`;
  // talento de origem com a escolha dele
  const escolhasTalento = [1, 2, 3].map(i => String(dados["talento_escolha_" + i] || "").trim()).filter(Boolean);
  const talentoBase = a.talento;
  const talento = catalogoTalentos(f).find(t => t.nome === talentoBase);
  if (talento) adicionarTalento(f, `${talento.nome}|${talento.fonte || ""}`,
    { tipo: "antecedente", quando: "criação",
      porque: `Talento de origem do antecedente ${a.nome}` +
        (escolhasTalento.length ? `: ${escolhasTalento.join(", ")}` : "") }, true);
  // escolhas do talento que viram proficiencia (Habilidoso: pericia ou
  // ferramenta; Artesao/Musico: ferramentas/instrumentos)
  const extrasAplicados = [];
  escolhasTalento.forEach(escolha => {
    if (a.talento === "Habilidoso" && PERICIAS.includes(escolha)) {
      definirFlagPericia(d, escolha, "prof", true); extrasAplicados.push(escolha);
    } else if (a.talento !== "Iniciado em Magia") {
      const atual = String(d.proficiencias || "").trim();
      if (!atual.toLowerCase().includes(escolha.toLowerCase()))
        d.proficiencias = (atual ? atual + "\n" : "") + escolha + ` (talento ${a.talento})`;
      extrasAplicados.push(escolha);
    }
  });
  // equipamento: itens marcados um a um, ou 50 PO, ou nada
  let poAplicado = 0; const itensAplicados = [];
  if (dados.equipamento_modo === "pacote") {
    const itens = itensLista(d);
    a.equipamentoItens.forEach((itemPacote, i) => {
      if (dados["equip_item_" + i] === undefined) return;
      if (!fontePermitida(f, itemPacote.fonte)) return;
      itens.push({ nome: itemPacote.nome, qtd: itemPacote.qtd, peso: "", observacao: "",
        origem: `Antecedente ${a.nome} (pacote)`, origemAntecedente: true, pago: "nao",
        valor_pago: "", fonte: itemPacote.fonte, data_aquisicao: new Date().toISOString().slice(0, 10) });
      itensAplicados.push(`${itemPacote.qtd}× ${itemPacote.nome}`);
    });
    if (a.equipamentoPO && dados.equip_po !== undefined) {
      poAplicado = a.equipamentoPO;
      d.moeda_po = (parseInt(d.moeda_po) || 0) + poAplicado;
    }
    d.itens_json = JSON.stringify(itens);
  } else if (dados.equipamento_modo === "ouro") {
    poAplicado = 50;
    d.moeda_po = (parseInt(d.moeda_po) || 0) + 50;
  }
  d.antecedente_po_aplicado = poAplicado;
  d.antecedente_escolhas_json = JSON.stringify({ ferramenta, escolhasTalento,
    pericias: periciasAplicadas, itens: itensAplicados, po: poAplicado,
    equipamentoModo: dados.equipamento_modo || "pacote" });
  registrarLog(f, "antecedente",
    `Antecedente aplicado: ${a.nome} (${a.fonte}). Aumentos: ${aplicados.join(", ")}. ` +
    `Perícias: ${periciasAplicadas.join(" e ") || "nenhuma"}. Ferramenta: ${ferramenta}. ` +
    `Talento de origem: ${a.talento}${escolhasTalento.length ? " (" + escolhasTalento.join(", ") + ")" : ""}. ` +
    `Equipamento: ${dados.equipamento_modo === "ouro" ? "50 PO" : dados.equipamento_modo === "pacote"
      ? (itensAplicados.join(", ") || "nenhum item") + (poAplicado ? ` + ${poAplicado} PO` : "") : "não adicionado"}.`);
  aplicarCombateAutomatico(f);
  agendarAutosave(); renderConteudo();
  status(`Antecedente ${a.nome} aplicado na ficha.`);
}
function modalOrigemTalento(f, indice) {
  const lista = talentosFicha(f), t = lista[indice];
  if (!t) return;
  const o = t.origem || {};
  abrirModal(`Origem do talento: ${esc(t.nome)}`, `<div class="campos">
    <label class="campo"><span>Quando pegou</span><select name="quando">
      ${["criação", "nível", "antecedente", "manual"].map(x =>
        `<option value="${x}"${o.quando === x ? " selected" : ""}>${x}</option>`).join("")}</select></label>
    <label class="campo"><span>Nível em que pegou</span>
      <input name="nivel" type="number" min="1" max="20" value="${esc(o.nivel || "")}"></label>
    <label class="campo largo"><span>Por que pegou (fonte da concessão)</span>
      <input name="porque" value="${esc(o.porque || "")}" placeholder="Ex.: talento de origem do antecedente Soldado"></label>
    <label class="campo"><span>Data</span><input name="data" type="date" value="${esc(o.data || "")}"></label>
    </div>`,
    async dados => {
      lista[indice].origem = { tipo: dados.quando, quando: dados.quando,
        nivel: dados.nivel || "", porque: String(dados.porque || "").trim(),
        data: dados.data || "" };
      salvarTalentos(f, lista);
      registrarLog(f, "talento", `Origem do talento ${t.nome} registrada: ${dados.quando}${dados.porque ? " — " + dados.porque : ""}.`);
      agendarAutosave(); renderConteudo();
    }, "Salvar origem");
}


// ---------- pilha 11: adicionar/criar em modal (talentos, magias,
// itens), notas com data/hora e rolador em modal ----------
const modalAberto = () => !$("hub-modal").classList.contains("hidden");
function modalAdicionarTalento(f, busca) {
  if (!f) return;
  const escolhidos = talentosFicha(f);
  const catalogo = catalogoTalentos(f).filter(t => fontePermitida(f, t.fonte));
  const categorias = [...new Set(catalogo.map(t => t.categoria))];
  const fontes = [...new Set(catalogo.map(t => t.fonte || FONTE_LIVRO_JOGADOR))];
  const linha = t => {
    const jaTem = escolhidos.some(x => x.nome === t.nome && (x.fonte || "") === (t.fonte || ""));
    const avisos = avisosPreRequisitoTalento(f, t);
    return `<div class="talento-item" data-talento-nome="${esc(t.nome.toLowerCase())}" data-talento-categoria="${esc(t.categoria || "")}" data-talento-fonte="${esc(t.fonte || "")}">
      <div><b>${esc(t.nome)}</b><span class="selo-fonte">${esc(t.fonte || FONTE_LIVRO_JOGADOR)}</span>
      <small>${esc(t.categoria || "Geral")}${t.preRequisito ? " · Pré-requisito: " + esc(t.preRequisito) : " · Sem pré-requisito"}${t.repetivel ? " · pode repetir" : ""}</small>
      ${t.resumo ? `<small>${esc(t.resumo)}</small>` : ""}
      ${avisos.length ? `<small class="aviso-regra">⚠ ${esc(avisos.join("; "))}</small>` : ""}</div>
      <span class="hub-acoes">
        <button type="button" class="btn btn-mini" data-adicionar-talento="${esc(t.nome)}|${esc(t.fonte || "")}"${jaTem && !t.repetivel ? " disabled" : ""}>${jaTem && !t.repetivel ? "Na ficha" : "+ Adicionar"}</button>
        ${t.doUsuario ? `<button type="button" class="btn btn-mini perigo" data-excluir-talento-usuario="${esc(t.nome)}">Excluir</button>` : ""}
      </span></div>`;
  };
  abrirModal("Adicionar talento", `<div class="campos">
      <label class="campo"><span>Buscar talento</span><input type="search" id="busca-talento" value="${esc(busca || "")}" placeholder="Nome do talento…" aria-label="Buscar talento"></label>
      <label class="campo"><span>Categoria</span><select id="filtro-categoria-talento"><option value="">Todas</option>
        ${categorias.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select></label>
      <label class="campo"><span>Fonte</span><select id="filtro-fonte-talento"><option value="">Todas</option>
        ${fontes.map(fonte => `<option value="${esc(fonte)}">${esc(fonte)}</option>`).join("")}</select></label>
    </div>
    <div class="modal-catalogo" id="catalogo-talentos">${catalogo.map(linha).join("")}</div>
    <div class="hub-acoes" style="margin-top:12px">
      <button type="button" class="btn" data-novo-talento>+ Criar talento novo</button></div>
    <p class="muted">Catálogo: ${catalogo.length} talentos das fontes permitidas (resumo próprio; descrição completa no livro).</p>`,
    async () => {}, "Fechar");
  ["busca-talento", "filtro-categoria-talento", "filtro-fonte-talento"].forEach(id => {
    const el = $(id); if (el) el.oninput = filtrarCatalogoTalentos;
  });
  const b = $("busca-talento");
  if (b) { b.onkeydown = e => { if (e.key === "Enter") e.preventDefault(); }; filtrarCatalogoTalentos(); }
}
function magiasUsuario(f) {
  const l = jsonSeguro(((f || {}).dados || {}).magias_usuario_json, []);
  return Array.isArray(l) ? l : [];
}
function catalogoMagias(f) {
  return [...CATALOGO_MAGIAS, ...magiasUsuario(f).map(m => ({ ...m, fonte: m.fonte || "Meus conteúdos", doUsuario: true }))];
}
const CAMPOS_MAGIA = [["truques", "Truque"], ["magias_preparadas", "Preparada"], ["magias_conhecidas", "Conhecida"]];
function magiasDaFicha(f) {
  const d = (f && f.dados) || {}, mapa = new Map();
  CAMPOS_MAGIA.forEach(([campo, rotulo]) => {
    String(d[campo] || "").split("\n").map(x => x.trim()).filter(Boolean).forEach(nome => {
      if (!mapa.has(nome)) mapa.set(nome, { nome, onde: [] });
      mapa.get(nome).onde.push(rotulo);
    });
  });
  return [...mapa.values()];
}
function magiasHtml(f) {
  const lista = magiasDaFicha(f), catalogo = catalogoMagias(f);
  const linha = m => {
    const def = catalogo.find(x => x.nome === m.nome);
    return `<div class="magia-item"><div><b>${esc(m.nome)}</b>${def ? `<span class="selo-fonte">${esc(def.fonte)}</span>` : ""}
      <small>${def ? (def.nivel === 0 ? "Truque" : def.nivel + "º nível") + " · " + esc(def.escola || "") + " · " : ""}${esc(m.onde.join(" · "))}</small>
      ${def && def.resumo ? `<small>${esc(def.resumo)}</small>` : ""}</div>
      <span class="hub-acoes"><button type="button" class="btn btn-mini perigo" data-remover-magia="${esc(m.nome)}" aria-label="Remover magia ${esc(m.nome)}">✕</button></span></div>`;
  };
  return `<div class="magias-escolhidas">
      ${lista.length ? lista.map(linha).join("") : '<p class="muted">Nenhuma magia ainda. Adicione pelo catálogo.</p>'}
    </div>
    <div class="hub-acoes"><button type="button" class="btn" data-abrir-adicionar-magia>+ Adicionar magia</button></div>
    <p class="muted">Catálogo resumido embutido (nome/nível/escola) mais as magias que você criar. O catálogo completo do espaço (489 magias) não veio para o HUB ainda.</p>`;
}
function adicionarMagia(f, nome, destino) {
  const d = f.dados;
  const def = catalogoMagias(f).find(m => m.nome === nome);
  const campo = destino || (def && def.nivel === 0 ? "truques" : "magias_preparadas");
  const atuais = String(d[campo] || "").split("\n").map(x => x.trim()).filter(Boolean);
  if (!atuais.includes(nome)) atuais.push(nome);
  d[campo] = atuais.join("\n");
  registrarLog(f, "magia", `Magia adicionada: ${nome} (${campo === "truques" ? "truque" : campo === "magias_conhecidas" ? "conhecida" : "preparada"}${def ? ", fonte: " + def.fonte : ""}).`);
  agendarAutosave(); renderConteudo();
  status(`“${nome}” entrou nas magias.`);
}
function removerMagia(f, nome) {
  const d = f.dados;
  CAMPOS_MAGIA.forEach(([campo]) => {
    d[campo] = String(d[campo] || "").split("\n").map(x => x.trim()).filter(x => x && x !== nome).join("\n");
  });
  registrarLog(f, "magia", `Magia removida: ${nome}.`);
  agendarAutosave(); renderConteudo(); status(`Magia “${nome}” removida.`);
}
function modalAdicionarMagia(f, busca) {
  if (!f) return;
  const naFicha = new Set(magiasDaFicha(f).map(m => m.nome));
  const catalogo = catalogoMagias(f).filter(m => fontePermitida(f, m.fonte));
  const fontes = [...new Set(catalogo.map(m => m.fonte))];
  const linha = m => `<div class="magia-item" data-magia-nome="${esc(m.nome.toLowerCase())}" data-magia-nivel="${m.nivel}" data-magia-fonte="${esc(m.fonte)}">
    <div><b>${esc(m.nome)}</b><span class="selo-fonte">${esc(m.fonte)}</span>
    <small>${m.nivel === 0 ? "Truque" : m.nivel + "º nível"} · ${esc(m.escola || "")}</small>
    ${m.resumo ? `<small>${esc(m.resumo)}</small>` : ""}</div>
    <span class="hub-acoes">
      <button type="button" class="btn btn-mini" data-adicionar-magia="${esc(m.nome)}"${naFicha.has(m.nome) ? " disabled" : ""}>${naFicha.has(m.nome) ? "Na ficha" : "+ Adicionar"}</button>
      ${m.doUsuario ? `<button type="button" class="btn btn-mini perigo" data-excluir-magia-usuario="${esc(m.nome)}">Excluir</button>` : ""}
    </span></div>`;
  abrirModal("Adicionar magia", `<div class="campos">
      <label class="campo"><span>Buscar magia</span><input type="search" id="busca-magia" value="${esc(busca || "")}" placeholder="Nome da magia…" aria-label="Buscar magia"></label>
      <label class="campo"><span>Nível</span><select id="filtro-nivel-magia"><option value="">Todos</option>
        <option value="0">Truques</option>${[1,2,3,4,5,6,7,8,9].map(n => `<option value="${n}">${n}º nível</option>`).join("")}</select></label>
      <label class="campo"><span>Fonte</span><select id="filtro-fonte-magia"><option value="">Todas</option>
        ${fontes.map(fonte => `<option value="${esc(fonte)}">${esc(fonte)}</option>`).join("")}</select></label>
      <label class="campo"><span>Adicionar como</span><select id="destino-magia">
        <option value="">Automático (truque/preparada)</option>
        <option value="magias_preparadas">Preparada</option>
        <option value="magias_conhecidas">Conhecida</option>
        <option value="truques">Truque</option></select></label>
    </div>
    <div class="modal-catalogo" id="catalogo-magias">${catalogo.map(linha).join("")}</div>
    <div class="hub-acoes" style="margin-top:12px">
      <button type="button" class="btn" data-nova-magia>+ Criar magia nova</button></div>`,
    async () => {}, "Fechar");
  const filtrar = () => {
    const q = (($("busca-magia") || {}).value || "").toLowerCase();
    const nivel = ($("filtro-nivel-magia") || {}).value || "";
    const fonte = ($("filtro-fonte-magia") || {}).value || "";
    document.querySelectorAll("#catalogo-magias .magia-item").forEach(el => {
      el.style.display = el.dataset.magiaNome.includes(q) &&
        (nivel === "" || el.dataset.magiaNivel === nivel) &&
        (!fonte || el.dataset.magiaFonte === fonte) ? "" : "none";
    });
  };
  ["busca-magia", "filtro-nivel-magia", "filtro-fonte-magia"].forEach(id => {
    const el = $(id); if (el) el.oninput = filtrar;
  });
  const b = $("busca-magia");
  if (b) { b.onkeydown = e => { if (e.key === "Enter") e.preventDefault(); }; filtrar(); }
}
function modalNovaMagia(f) {
  if (!f) return;
  abrirModal("Criar magia nova", `<div class="campos">
    <label class="campo largo"><span>Nome da magia *</span><input name="nome" required placeholder="Ex.: Muralha de Espinhos"></label>
    <label class="campo"><span>Nível</span><select name="nivel"><option value="0">Truque</option>
      ${[1,2,3,4,5,6,7,8,9].map(n => `<option value="${n}">${n}º nível</option>`).join("")}</select></label>
    <label class="campo"><span>Escola</span><select name="escola">
      ${["Abjuração","Adivinhação","Conjuração","Encantamento","Evocação","Ilusão","Necromancia","Transmutação"].map(e => `<option>${e}</option>`).join("")}</select></label>
    <label class="campo largo"><span>Resumo</span><textarea name="resumo" rows="3" placeholder="O que ela faz, em palavras suas"></textarea></label>
    <label class="campo check-campo"><span>Permite conjurar em nível superior<small>Magia de nível menor usando espaço de nível maior</small></span>
      <input type="checkbox" name="permite_nivel_superior" checked></label>
    </div>
    <p class="muted">A magia entra no catálogo desta ficha com fonte “Meus conteúdos” e você volta para o adicionar.</p>`,
    async dados => {
      const nome = String(dados.nome || "").trim();
      if (!nome) throw new Error("Dê um nome à magia.");
      const minhas = magiasUsuario(f);
      if (minhas.some(m => m.nome.toLowerCase() === nome.toLowerCase()) ||
          CATALOGO_MAGIAS.some(m => m.nome.toLowerCase() === nome.toLowerCase()))
        throw new Error("Já existe uma magia com esse nome no catálogo.");
      minhas.push({ nome, nivel: parseInt(dados.nivel) || 0, escola: dados.escola || "",
        resumo: String(dados.resumo || "").trim(), fonte: "Meus conteúdos",
        permiteNivelSuperior: dados.permite_nivel_superior !== undefined });
      f.dados.magias_usuario_json = JSON.stringify(minhas);
      registrarLog(f, "magia", `Magia criada pelo usuário: ${nome} (fonte: Meus conteúdos).`);
      agendarAutosave(); renderConteudo();
      status(`Magia “${nome}” criada.`);
      setTimeout(() => modalAdicionarMagia(f, nome), 0);
    }, "Criar magia");
}

function permiteNivelSuperiorMagia(def) {
  if (!def || !def.nivel) return false;
  if (def.permiteNivelSuperior !== undefined) return !!def.permiteNivelSuperior;
  return !MAGIAS_SEM_NIVEL_SUPERIOR.includes(def.nome);
}
function modalConjurar(f, nivelEspaco, pacto) {
  if (!f) return;
  coletarFormFicha();
  const d = f.dados, catalogo = catalogoMagias(f);
  const espacos = espacosLista(d);
  const pactoAtual = jsonSeguro(d.espacos_pacto_json, {});
  const total = pacto ? (parseInt(pactoAtual.qtd) || 0) : (parseInt(espacos[nivelEspaco-1].total) || 0);
  const usados = pacto ? (parseInt(d.pacto_usados) || 0) : (parseInt(espacos[nivelEspaco-1].usados) || 0);
  const disponiveis = Math.max(0, total - usados);
  const elegiveis = magiasDaFicha(f).map(m => catalogo.find(x => x.nome === m.nome) || { nome: m.nome, nivel: null })
    .filter(def => def.nivel === nivelEspaco ||
      (def.nivel >= 1 && def.nivel < nivelEspaco && permiteNivelSuperiorMagia(def)))
    .sort((a,b) => a.nivel - b.nivel || a.nome.localeCompare(b.nome));
  abrirModal(`Conjurar com espaço de ${nivelEspaco}º nível${pacto ? " (pacto)" : ""}`,
    `<p class="muted">Espaços de ${nivelEspaco}º nível: <b>${disponiveis} disponível(is)</b> de ${total} (${usados} usado(s)).${disponiveis ? "" : " <b>Sem espaço disponível neste nível.</b>"}</p>
     <div class="modal-catalogo">${elegiveis.length ? elegiveis.map(def => `<div class="magia-item">
       <div><b>${esc(def.nome)}</b>${def.fonte ? `<span class="selo-fonte">${esc(def.fonte)}</span>` : ""}
       <small>${def.nivel}º nível${def.nivel < nivelEspaco ? ` · conjurada como ${nivelEspaco}º (nível superior)` : ""}${def.escola ? " · " + esc(def.escola) : ""}</small></div>
       <span class="hub-acoes"><button type="button" class="btn btn-mini" data-conjurar-magia="${esc(def.nome)}" data-conjurar-espaco="${nivelEspaco}" data-pacto-conjuracao="${pacto ? 1 : 0}"${disponiveis ? "" : " disabled"}>Conjurar</button></span></div>`).join("")
       : `<p class="muted">Nenhuma magia da ficha pode usar espaço de ${nivelEspaco}º nível. Adicione magias desse nível ou de níveis inferiores que permitam nível superior.</p>`}</div>`,
    async () => {}, "Fechar");
}
function conjurarMagia(f, nome, nivelEspaco, pacto) {
  const d = f.dados;
  const espacos = espacosLista(d);
  const pactoAtual = jsonSeguro(d.espacos_pacto_json, {});
  const total = pacto ? (parseInt(pactoAtual.qtd) || 0) : (parseInt(espacos[nivelEspaco-1].total) || 0);
  const usados = pacto ? (parseInt(d.pacto_usados) || 0) : (parseInt(espacos[nivelEspaco-1].usados) || 0);
  if (usados >= total) { status(`Sem espaço de ${nivelEspaco}º nível disponível para conjurar ${nome}.`); return false; }
  if (pacto) d.pacto_usados = usados + 1;
  else { espacos[nivelEspaco-1].usados = usados + 1; d.espacos_json = JSON.stringify(espacos); }
  const def = catalogoMagias(f).find(x => x.nome === nome);
  const quando = new Date().toLocaleString("pt-BR");
  registrarLog(f, "magia", `Magia conjurada: ${nome}${def && def.nivel < nivelEspaco ? ` (magia de ${def.nivel}º nível em espaço de ${nivelEspaco}º nível)` : ` com espaço de ${nivelEspaco}º nível`}${pacto ? " de pacto" : ""}, em ${quando}. Espaços restantes neste nível: ${total - usados - 1} de ${total}.`);
  agendarAutosave(); renderConteudo();
  status(`“${nome}” conjurada com espaço de ${nivelEspaco}º nível.`);
  fecharModal();
  return true;
}
function anotacoesLista(f) {
  const d = (f && f.dados) || {};
  const l = jsonSeguro(d.anotacoes_json, null);
  if (Array.isArray(l)) return l;
  const texto = String(d.anotacoes || "").trim();
  return texto ? [{ id: "anotacao-antiga", titulo: "Anotação antiga", texto,
    criadaEm: d.criada_em || new Date().toISOString(), migrada: true }] : [];
}
function salvarAnotacoes(f, lista) {
  f.dados.anotacoes_json = JSON.stringify(lista);
  f.dados.anotacoes = lista.map(a => (a.titulo ? a.titulo + ": " : "") + a.texto).join("\n\n");
}
let filtroAnotacoes = { modo: "", data: "", de: "", ate: "" };
function anotacoesFiltradas(lista) {
  const { modo, data, de, ate } = filtroAnotacoes;
  if (!modo) return lista;
  const agora = new Date(); const inicioDia = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  return lista.filter(a => {
    const t = new Date(a.criadaEm).getTime(); if (isNaN(t)) return false;
    if (modo === "hoje") return t >= inicioDia.getTime();
    if (modo === "7dias") return t >= inicioDia.getTime() - 6 * 86400000;
    if (modo === "mes") { const d = new Date(t); return d.getFullYear() === agora.getFullYear() && d.getMonth() === agora.getMonth(); }
    if (modo === "data" && data) { const d = new Date(t);
      return d.toISOString().slice(0,10) === data || d.toLocaleDateString("sv-SE") === data; }
    if (modo === "periodo") {
      if (de && t < new Date(de + "T00:00:00").getTime()) return false;
      if (ate && t > new Date(ate + "T23:59:59").getTime()) return false;
      return true;
    }
    return true;
  });
}
function anotacoesHtml(f) {
  const listaCompleta = anotacoesLista(f);
  if (listaCompleta.length && !(f.dados || {}).anotacoes_json) salvarAnotacoes(f, listaCompleta); // migra o texto unico
  const lista = anotacoesFiltradas(listaCompleta);
  const sel = m => filtroAnotacoes.modo === m ? " selected" : "";
  return `<div class="campos anotacoes-filtro">
      <label class="campo"><span>Filtrar por data</span><select id="filtro-anotacoes-modo">
        <option value=""${sel("")}>Todas</option><option value="hoje"${sel("hoje")}>Hoje</option>
        <option value="7dias"${sel("7dias")}>Últimos 7 dias</option><option value="mes"${sel("mes")}>Este mês</option>
        <option value="data"${sel("data")}>Data específica</option><option value="periodo"${sel("periodo")}>Período</option></select></label>
      <label class="campo"><span>Data</span><input type="date" id="filtro-anotacoes-data" value="${esc(filtroAnotacoes.data)}"></label>
      <label class="campo"><span>De</span><input type="date" id="filtro-anotacoes-de" value="${esc(filtroAnotacoes.de)}"></label>
      <label class="campo"><span>Até</span><input type="date" id="filtro-anotacoes-ate" value="${esc(filtroAnotacoes.ate)}"></label>
      <span class="hub-acoes"><button type="button" class="btn btn-mini" data-limpar-filtro-anotacoes>Limpar filtro</button></span>
    </div>
    <p class="muted">Mostrando ${lista.length} de ${listaCompleta.length} anotação(ões).</p>
    <div class="anotacoes-lista">
      ${lista.length ? lista.map(a => `<article class="anotacao-item">
        <header><div><b>${esc(a.titulo || "Anotação")}</b>
        <div class="anotacao-quando">Criada em ${esc(new Date(a.criadaEm).toLocaleString("pt-BR"))}${a.editadaEm ? " · editada em " + esc(new Date(a.editadaEm).toLocaleString("pt-BR")) : ""}</div></div>
        <span class="hub-acoes">
          <button type="button" class="btn btn-mini" data-editar-anotacao="${esc(a.id)}">Editar</button>
          <button type="button" class="btn btn-mini perigo" data-excluir-anotacao="${esc(a.id)}" aria-label="Excluir anotação ${esc(a.titulo || "")}">✕</button>
        </span></header>
        <p>${esc(a.texto)}</p></article>`).join("")
        : `<p class="muted">${listaCompleta.length ? "Nenhuma anotação neste filtro de data." : "Nenhuma anotação ainda."}</p>`}
    </div>
    <div class="hub-acoes"><button type="button" class="btn" data-nova-anotacao>+ Nova anotação</button></div>`;
}
function modalAnotacao(f, id) {
  if (!f) return;
  const lista = anotacoesLista(f);
  const atual = id ? lista.find(a => a.id === id) : null;
  abrirModal(atual ? "Editar anotação" : "Nova anotação", `<div class="campos">
    <label class="campo largo"><span>Título</span><input name="titulo" value="${esc(atual ? atual.titulo || "" : "")}" placeholder="Ex.: O que o cultista disse"></label>
    <label class="campo largo"><span>Anotação *</span><textarea name="texto" rows="6" required placeholder="Escreva a anotação…">${esc(atual ? atual.texto || "" : "")}</textarea></label>
    </div>${atual ? `<p class="muted">Criada em ${esc(new Date(atual.criadaEm).toLocaleString("pt-BR"))}.</p>` : ""}`,
    async dados => {
      const texto = String(dados.texto || "").trim();
      if (!texto) throw new Error("Escreva a anotação.");
      if (atual) {
        atual.titulo = String(dados.titulo || "").trim(); atual.texto = texto;
        atual.editadaEm = new Date().toISOString();
      } else {
        lista.unshift({ id: uid("anotacao"), titulo: String(dados.titulo || "").trim(),
          texto, criadaEm: new Date().toISOString() });
      }
      salvarAnotacoes(f, lista);
      registrarLog(f, "nota", atual ? `Anotação editada: ${atual.titulo || "sem título"}.`
        : `Nova anotação: ${String(dados.titulo || "").trim() || "sem título"}.`);
      agendarAutosave(); renderConteudo();
      status(atual ? "Anotação salva." : "Anotação criada.");
    }, atual ? "Salvar anotação" : "Criar anotação");
}
function modalRolador(jogoId) {
  abrirModal("🎲 Rolador de dados",
    `${seletorModoRolagem()}${painelRolador(jogoId)}`,
    async () => {}, "Fechar");
  const formula = $("rolag-formula");
  if (formula) formula.onkeydown = e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const btn = document.querySelector("[data-rolar-formula]");
    if (btn) btn.click();
  };
}

// Guia flutuante: posicao/tamanho lembrados; fechar minimiza para o botao flutuante.
const GUIA_PREFS_CHAVE = "fichas-guia-flutuante";
function guiaPrefs() {
  try { return JSON.parse(localStorage.getItem(GUIA_PREFS_CHAVE) || "{}"); }
  catch (e) { return {}; }
}
function salvarGuiaPrefs(p) {
  try { localStorage.setItem(GUIA_PREFS_CHAVE, JSON.stringify(p)); } catch (e) {}
}
function ligarGuiaFlutuante() {
  const guia = $("guia-criacao");
  if (!guia) return;
  const prefs = guiaPrefs();
  const mobile = window.innerWidth <= 760;
  if (prefs.fechado) guia.classList.add("guia-fechado");
  if (!mobile) {
    if (prefs.largura) guia.style.width = Math.min(prefs.largura, window.innerWidth - 24) + "px";
    if (prefs.altura) guia.style.height = Math.min(prefs.altura, window.innerHeight - 24) + "px";
    if (prefs.x !== undefined && prefs.y !== undefined) {
      guia.style.left = Math.max(0, Math.min(prefs.x, window.innerWidth - 120)) + "px";
      guia.style.top = Math.max(0, Math.min(prefs.y, window.innerHeight - 80)) + "px";
      guia.style.right = "auto"; guia.style.bottom = "auto";
    }
  } else if (prefs.alturaMobile) {
    guia.style.height = Math.min(prefs.alturaMobile, window.innerHeight * 0.85) + "px";
  }
  const cabecalho = guia.querySelector(".guia-cabecalho");
  const arrastar = (inicio, mover, fim) => {
    const aoMover = e => { e.preventDefault(); mover(e); };
    const aoSoltar = e => {
      document.removeEventListener("pointermove", aoMover);
      document.removeEventListener("pointerup", aoSoltar);
      if (fim) fim(e);
    };
    document.addEventListener("pointermove", aoMover);
    document.addEventListener("pointerup", aoSoltar);
  };
  if (cabecalho && !mobile) {
    cabecalho.addEventListener("pointerdown", e => {
      if (e.target.closest("button")) return;
      const r = guia.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      guia.style.right = "auto"; guia.style.bottom = "auto";
      arrastar(e, ev => {
        guia.style.left = Math.max(0, Math.min(ev.clientX - dx, window.innerWidth - 120)) + "px";
        guia.style.top = Math.max(0, Math.min(ev.clientY - dy, window.innerHeight - 60)) + "px";
      }, () => {
        const p = guiaPrefs(), r2 = guia.getBoundingClientRect();
        p.x = Math.round(r2.left); p.y = Math.round(r2.top); salvarGuiaPrefs(p);
      });
    });
  }
  guia.querySelectorAll("[data-guia-redimensionar]").forEach(alca => {
    alca.addEventListener("pointerdown", e => {
      e.preventDefault(); e.stopPropagation();
      const modo = alca.dataset.guiaRedimensionar;
      const r = guia.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      arrastar(e, ev => {
        if (mobile || modo.includes("largura"))
          if (!mobile) guia.style.width = Math.max(280, Math.min(r.width + ev.clientX - x0, window.innerWidth - 16)) + "px";
        if (modo.includes("altura") || mobile) {
          const delta = mobile ? y0 - ev.clientY : ev.clientY - y0;
          guia.style.height = Math.max(140, Math.min(r.height + delta, window.innerHeight * 0.92)) + "px";
        }
      }, () => {
        const p = guiaPrefs(), r2 = guia.getBoundingClientRect();
        if (mobile) p.alturaMobile = Math.round(r2.height);
        else { p.largura = Math.round(r2.width); p.altura = Math.round(r2.height); }
        salvarGuiaPrefs(p);
      });
    });
  });
}
function alternarGuiaFlutuante(acao) {
  const p = guiaPrefs();
  if (acao === "fechar") p.fechado = true;
  if (acao === "abrir") p.fechado = false;
  delete p.minimizado;
  salvarGuiaPrefs(p);
  renderConteudo();
}


// ---------- entrada / login (padrão existente) ----------
async function mostrarApp() {
  document.body.classList.add("app-aberto");
  $("modal-login").classList.add("hidden");
  $("gate").classList.add("hidden");
  const nav = $("nav-landing"); if (nav) nav.classList.add("hidden");
  const topo = $("topo-landing"); if (topo) topo.classList.add("hidden");
  const video = document.querySelector(".hero-video"); if (video) video.pause();
  $("app").classList.remove("hidden");
  window.scrollTo({ top: 0 });
  loading("Rolando os dados…");
  try { await carregarEstado(); processarConviteLink(); if (!(await aplicarRota())) { renderConteudo(); sincronizarRota(true); } }
  catch (e) { status("Não consegui carregar sua biblioteca: " + e.message); }
  finally { pararLoading(); }
}
$("sair").onclick = () => {
  localStorage.removeItem("fichas_google_autorizado");
  localStorage.removeItem("fichas_google_token");
  if (renovacaoTimer) clearTimeout(renovacaoTimer);
  if (token && window.google) google.accounts.oauth2.revoke(token);
  token = null; location.href = location.pathname;
};
$("alternar-sidebar").onclick = () => {
  const recolhida = document.body.classList.toggle("sidebar-recolhida");
  const btn = $("alternar-sidebar");
  btn.title = recolhida ? "Expandir menu" : "Recolher menu";
  btn.setAttribute("aria-label", btn.title);
  btn.querySelector(".rotulo").textContent = btn.title;
};
$("abrir-sidebar").onclick = () => document.body.classList.toggle("sidebar-aberta");
function agendarRenovacao(expiraEm) {
  if (renovacaoTimer) clearTimeout(renovacaoTimer);
  const ms = Math.max(60 * 1000, (expiraEm || Date.now() + 3600 * 1000) - Date.now() - 5 * 60 * 1000);
  renovacaoTimer = setTimeout(() => { if (tokenClient) tokenClient.requestAccessToken({ prompt: "" }); }, ms);
}
function tokenSalvoValido() {
  try {
    const t = JSON.parse(localStorage.getItem("fichas_google_token") || "null");
    if (t && t.access_token && t.expira_em > Date.now() + 2 * 60 * 1000) return t;
  } catch (e) {}
  return null;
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
          const expiraEm = Date.now() + (parseInt(r.expires_in) || 3600) * 1000;
          localStorage.setItem("fichas_google_autorizado", "1");
          localStorage.setItem("fichas_google_token", JSON.stringify({ access_token: token, expira_em: expiraEm }));
          agendarRenovacao(expiraEm);
          if ($("app").classList.contains("hidden")) mostrarApp();
        } else if (!token) $("gate-msg").textContent = "Não consegui reconectar automaticamente. Toque em Entrar com Google.";
      },
      error_callback: () => { pararLoading(); $("entrar").disabled = false;
        if (!token) $("gate-msg").textContent = "Login não concluído. Tente de novo."; },
    });
    const salvo = tokenSalvoValido();
    if (salvo) {
      token = salvo.access_token;
      agendarRenovacao(salvo.expira_em);
      mostrarApp();
    } else if (localStorage.getItem("fichas_google_autorizado") === "1") {
      loading("Reconectando sua conta…");
      tokenClient.requestAccessToken({ prompt: "" });
    }
  });
  $("entrar").onclick = () => { $("entrar").disabled = true; loading("Abrindo o login do Google…"); tokenClient.requestAccessToken(); };
}
