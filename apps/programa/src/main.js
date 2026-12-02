const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, powerSaveBlocker, session, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Motor } = require("./motor.js");
const { Atualizador } = require("./atualizador.js");

const { base, recursos, servidor, teste, versao, instalada } = global.HOTEL; // ver boot.js
app.setAppUserModelId("br.com.projetoh.programa");
// Endereço das atualizações (vazio = só por arquivo).
const fonte = (teste && process.env.HOTEL_TESTE_FONTE) || require("./fonte.json").url;
const escolhaFile = path.join(app.getPath("userData"), "escolha.json");
const telas = path.join(__dirname, "..", "telas");
let win, tray, rotina;
let saindo = false;
let origem = null;
let ligando = false;

const log = (...a) => {
  const t = a.map((x) => (x instanceof Error ? x.stack : String(x))).join(" ").replace(/postgresql:\/\/[^@\s]+@/g, "postgresql://***@");
  try {
    const f = path.join(app.getPath("userData"), "programa.log");
    if (fs.existsSync(f) && fs.statSync(f).size > 2e6) fs.renameSync(f, f + ".1");
    fs.appendFileSync(f, `${new Date().toISOString()} ${t}\n`);
  } catch { /* sem registro */ }
};
const motor = new Motor({ base, recursos, servidor, log, versao });
// Cópia que falha precisa aparecer (no máximo um aviso a cada 12 horas).
let avisouCopia = 0;
motor.aviso = (texto) => {
  if (Date.now() - avisouCopia < 12 * 3600e3) return;
  avisouCopia = Date.now();
  mensagem({ type: "warning", title: "Cópia de segurança", message: texto });
};
const atualizador = new Atualizador({ base, instalada, log });

const escolha = () => { try { return JSON.parse(fs.readFileSync(escolhaFile, "utf8")); } catch { return null; } };
const salva = (v) => fs.writeFileSync(escolhaFile, JSON.stringify(v));
const tela = (nome, query) => { origem = null; return win.loadFile(path.join(telas, nome), { query }); };
const principal = () => escolha()?.modo === "principal" && Boolean(motor.servidor);
const enderecos = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i.family === "IPv4" && !i.internal && !i.address.startsWith("169.254."))
  .map((i) => `http://${i.address}:${motor.porta}`);

function janela() {
  win = new BrowserWindow({
    width: 1366, height: 850, minWidth: 380, minHeight: 600, show: false, title: "SHM Hotel", backgroundColor: "#f4f4f5",
    icon: path.join(telas, "icone.png"),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.js") },
  });
  win.once("ready-to-show", () => { win.maximize(); win.show(); });
  win.on("page-title-updated", (e) => e.preventDefault());
  win.on("close", (e) => {
    // No principal, fechar a janela não derruba os outros computadores.
    if (saindo || !principal()) return;
    e.preventDefault();
    win.hide();
    if (!escolha().avisou) {
      tray?.displayBalloon({ title: "O sistema continua ligado", content: "Os outros computadores dependem dele. Para desligar: ícone perto do relógio, botão direito, Sair." });
      salva({ ...escolha(), avisou: true });
    }
  });
  const dentro = (url) => { try { return Boolean(origem) && new URL(url).origin === origem; } catch { return false; } };
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" || dentro(url)) return { action: "allow" };
    if (/^(https?|mailto|tel):/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (dentro(url)) return;
    e.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  });
  win.webContents.on("did-fail-load", (_e, code, _d, url, isMain) => {
    if (isMain && code !== -3 && /^http/.test(url)) tela("erro.html", { m: "Não consegui falar com o computador principal. Confira se ele está ligado e na mesma rede." });
  });
}

function abre(url) {
  origem = new URL(url).origin;
  return win.loadURL(url).catch(() => {});
}

async function iniciaPrincipal(senha) {
  if (ligando) return;
  ligando = true;
  try {
    await tela("abrindo.html");
    // a atualização anterior falhou: repõe os dados de antes dela
    const { restaurar } = atualizador.estado;
    if (restaurar) {
      win.webContents.send("etapa", "Voltando à versão anterior...");
      await motor.restaura(restaurar);
      atualizador.estado = { ...atualizador.estado, restaurar: null };
    }
    await motor.liga((t) => win.webContents.send("etapa", t), senha);
    atualizador.confirma();
    salva({ ...escolha(), modo: "principal" });
    bandeja();
    powerSaveBlocker.start("prevent-app-suspension");
    await abre(`http://localhost:${motor.porta}`);
    rotinaBackup();
    menu();
  } catch (e) {
    log(e);
    await motor.desliga().catch(() => {});
    const txt = String(e.saida || e.message || e);
    const est = atualizador.estado;
    if (est.atual === versao && !est.confirmada && !/SEM_SENHA/.test(txt)) {
      atualizador.volta(txt);
      return reabre();
    }
    if (/SEM_SENHA/.test(txt)) await tela("inicio.html");
    else if (/EACCES|EPERM|Access is denied|Acesso negado|Permission denied/i.test(txt + e.message)) await tela("erro.html", { m: "Este usuário do Windows não tem acesso aos dados. Entre no Windows com o usuário que instalou o sistema." });
    else await tela("erro.html", { m: /VERSAO_ANTIGA: ([^\n]*)/.exec(txt)?.[1] || (e.saida ? "Não consegui preparar o banco de dados. Nada foi apagado. O motivo está no menu Ajuda, Abrir o registro de erros." : txt.slice(0, 300)) });
  } finally {
    ligando = false;
  }
}

// Janela escondida perto do relógio: o aviso aparece solto na tela.
const mensagem = (o) => (win?.isVisible() ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o));

// Fecha tudo e abre de novo (já na versão nova).
function reabre() {
  app.relaunch();
  app.quit();
}

async function trocaVersao(nova) {
  const { response } = await mensagem({ type: "info", title: "Atualização pronta", message: `A versão ${nova} está pronta.`, detail: "O sistema fecha e volta em menos de um minuto. Uma cópia de segurança é feita antes. Se preferir, ela entra sozinha na próxima vez que o programa abrir.", buttons: ["Atualizar agora", "Na próxima vez"], defaultId: 1, cancelId: 1 });
  if (response === 0) reabre();
}

let procurando = false;
let avisada = null;
async function procuraAtualizacao(manual) {
  if (procurando) return;
  procurando = true;
  try {
    if (!fonte) {
      if (manual) await mensagem({ message: `Você usa a versão ${versao}.`, detail: "As atualizações automáticas ainda não foram ligadas. Use “Atualizar por arquivo”." });
      return;
    }
    await motor.preparaPasta();
    const nova = await atualizador.procura(fonte, versao);
    if (nova && (manual || avisada !== nova)) {
      avisada = nova;
      await trocaVersao(nova);
    } else if (!nova && manual) await mensagem({ message: `Você já tem a versão mais nova (${versao}).` });
  } catch (e) {
    log("atualização", e);
    if (manual) dialog.showErrorBox("Não consegui procurar atualizações", e.message);
  } finally {
    procurando = false;
  }
}

async function atualizaPorArquivo() {
  const r = await dialog.showOpenDialog(win, { title: "Escolha o arquivo da atualização", filters: [{ name: "Atualização do sistema", extensions: ["zip"] }], properties: ["openFile"] });
  if (r.canceled) return;
  try {
    await motor.preparaPasta();
    await trocaVersao(await atualizador.prepara(r.filePaths[0], versao));
  } catch (e) {
    log("atualização", e);
    dialog.showErrorBox("Não consegui atualizar", e.message);
  }
}

// Avisa uma vez se a última atualização não deu certo.
function avisaFalha() {
  const { falha } = atualizador.estado;
  if (!falha || falha.versao === versao) return; // quem avisa é a versão boa
  atualizador.estado = { ...atualizador.estado, falha: null };
  log("atualização voltou atrás", falha.versao, falha.motivo);
  mensagem({ type: "warning", title: "Atualização desfeita", message: `A versão ${falha.versao} não abriu direito.`, detail: `O sistema voltou para a versão ${versao}, com os mesmos dados.` });
}

function rotinaBackup() {
  clearInterval(rotina);
  const roda = () => {
    if (principal() && Date.now() - motor.ultimoBackup() > 20 * 3600e3) motor.backup().catch((e) => {
      log("cópia falhou", e);
      motor.aviso("Não consegui fazer a cópia de segurança de hoje. Confira o espaço no disco.");
    });
  };
  setTimeout(roda, 60e3);
  rotina = setInterval(roda, 3600e3);
}

function mostra() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function bandeja() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(path.join(telas, "icone.png")).resize({ width: 16, height: 16 }));
  tray.setToolTip("SHM Hotel (ligado)");
  tray.on("click", mostra);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir", click: mostra },
    { label: "Outros computadores...", click: outros },
    { type: "separator" },
    { label: "Sair e desligar o sistema", click: sair },
  ]));
}

function outros() {
  mostra();
  mensagem({
    type: "info", title: "Outros computadores", buttons: ["Entendi"],
    message: "Para usar em outro computador ou celular da mesma rede:",
    detail: `No outro computador, instale este mesmo programa, escolha "Conectar" e digite:\n\n${enderecos().join("\nou  ") || "(este computador está sem rede)"}\n\nNo celular, abra esse endereço no navegador.\n\nSe não conectar, libere o programa no Firewall do Windows (redes privadas). Este computador precisa ficar ligado.`,
  });
}

async function fazBackup() {
  try {
    const f = await motor.backup("manual");
    const { response } = await mensagem({ type: "info", title: "Cópia pronta", message: "Cópia de segurança criada.", detail: f, buttons: ["Ok", "Abrir a pasta"] });
    if (response === 1) shell.showItemInFolder(f);
  } catch (e) {
    log(e);
    dialog.showErrorBox("Não consegui fazer a cópia", e.message);
  }
}

async function restaurar() {
  const r = await dialog.showOpenDialog(win, { title: "Escolha a cópia de segurança", defaultPath: motor.backups, filters: [{ name: "Cópia do sistema", extensions: ["shm", "zip"] }], properties: ["openFile"] });
  if (r.canceled) return;
  const { response } = await mensagem({ type: "warning", title: "Voltar para esta cópia?", message: "O sistema volta a ser como era no momento da cópia.", detail: "O que foi feito depois dela deixa de aparecer. Os dados atuais ficam guardados na pasta do sistema.", buttons: ["Cancelar", "Voltar para a cópia"], defaultId: 0, cancelId: 0 });
  if (response !== 1) return;
  await tela("abrindo.html");
  try {
    await motor.restaura(r.filePaths[0], (erro) => pedeSenha("abrir", erro));
  } catch (e) {
    log(e);
    dialog.showErrorBox("Não consegui voltar a cópia", e.message);
  }
  await motor.desliga();
  await iniciaPrincipal();
}

let respondeSenha = null;
// Janelinha de senha. Devolve a senha, ou null se a pessoa fechou.
function pedeSenha(modo, erro = "") {
  return new Promise((ok) => {
    const w = new BrowserWindow({
      parent: win, modal: true, width: 460, height: 560, resizable: false, minimizable: false, title: "Senha das cópias", backgroundColor: "#f4f4f5", icon: path.join(telas, "icone.png"),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.js") },
    });
    w.setMenu(null);
    let senha = null;
    respondeSenha = (id, s) => {
      if (id !== w.webContents.id) return;
      senha = s;
      w.close();
    };
    w.on("closed", () => ok(senha));
    w.loadFile(path.join(telas, "senha.html"), { query: { modo, erro } });
  });
}

async function senhaCopias() {
  mostra();
  try {
    if (motor.cfg.copiaSenha) {
      const { response } = await mensagem({ type: "question", title: "Senha das cópias", message: "As cópias de segurança estão com senha.", detail: "Trocar ou tirar vale para as próximas cópias. As antigas continuam com a senha de quando foram feitas.", buttons: ["Cancelar", "Trocar a senha", "Tirar a senha"], defaultId: 0, cancelId: 0 });
      if (response === 0) return;
      if (response === 2) {
        const c = await mensagem({ type: "warning", title: "Tirar a senha?", message: "Quem pegar uma cópia vai poder ler os dados dos hóspedes.", buttons: ["Cancelar", "Tirar a senha"], defaultId: 0, cancelId: 0 });
        if (c.response !== 1) return;
        await motor.senhaCopia(null);
        return mensagem({ message: "Pronto: as próximas cópias saem sem senha." });
      }
    }
    const senha = await pedeSenha("criar");
    if (!senha) return;
    await motor.senhaCopia(senha);
    await motor.backup("manual");
    await mensagem({ type: "info", title: "Senha das cópias", message: "Pronto: as cópias agora saem com senha.", detail: "Uma cópia já foi feita com ela. Anote a senha fora deste computador: sem ela não dá para abrir as cópias em outro.\n\nAs cópias antigas continuam como eram. Se elas estiverem em um lugar que outras pessoas acessam, apague-as." });
  } catch (e) {
    log(e);
    dialog.showErrorBox("Não consegui concluir", e.message);
  }
}

async function pastaExtra() {
  const r = await dialog.showOpenDialog(win, { title: "Pasta para uma segunda cópia (OneDrive, HD externo...)", properties: ["openDirectory", "createDirectory"] });
  if (r.canceled) return;
  motor.cfg = { ...motor.cfg, copiaExtra: r.filePaths[0] };
  mensagem({ message: "Pronto: cada cópia diária também vai para essa pasta.", detail: r.filePaths[0] });
}

async function sair() {
  if (saindo) return;
  if (principal()) {
    mostra();
    const { response } = await mensagem({ type: "warning", title: "Desligar o sistema?", message: "Os outros computadores e celulares vão perder a conexão.", buttons: ["Cancelar", "Desligar"], defaultId: 0, cancelId: 0 });
    if (response !== 1) return;
  }
  app.quit();
}

function menu() {
  const so = (fn) => () => (principal() ? fn() : mensagem({ message: "Isso é feito no computador principal." }));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Sistema", submenu: [
      { label: "Voltar", accelerator: "Alt+Left", click: () => win.webContents.navigationHistory.goBack() },
      { label: "Atualizar a tela", accelerator: "F5", click: () => win.webContents.reload() },
      { label: "Imprimir...", accelerator: "Ctrl+P", click: () => win.webContents.print({}) },
      { type: "separator" },
      { label: "Abrir junto com o Windows", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin, enabled: app.isPackaged, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked }) },
      { label: "Sair", click: sair },
    ] },
    { label: "Editar", submenu: [{ role: "undo", label: "Desfazer" }, { role: "cut", label: "Recortar" }, { role: "copy", label: "Copiar" }, { role: "paste", label: "Colar" }, { role: "selectAll", label: "Selecionar tudo" }] },
    { label: "Ver", submenu: [{ role: "zoomIn", label: "Aumentar", accelerator: "Ctrl+=" }, { role: "zoomOut", label: "Diminuir" }, { role: "resetZoom", label: "Tamanho normal" }, { role: "togglefullscreen", label: "Tela cheia" }] },
    { label: "Computador principal", submenu: [
      { label: "Outros computadores...", click: so(outros) },
      { type: "separator" },
      { label: "Fazer cópia de segurança agora", click: so(fazBackup) },
      { label: "Voltar uma cópia de segurança...", click: so(restaurar) },
      { label: "Pasta da segunda cópia...", click: so(pastaExtra) },
      { label: "Senha das cópias de segurança...", click: so(senhaCopias) },
      { label: "Abrir a pasta das cópias", click: so(() => shell.openPath(motor.backups)) },
    ] },
    { label: "Ajuda", submenu: [
      { label: "Procurar atualização", click: () => procuraAtualizacao(true) },
      { label: "Atualizar por arquivo...", click: atualizaPorArquivo },
      { type: "separator" },
      { label: "Trocar de servidor...", enabled: escolha()?.modo !== "principal", click: trocar },
      { label: "Abrir o registro de erros", click: () => shell.openPath(path.join(app.getPath("userData"), "programa.log")) },
      { label: `Versão ${versao}`, enabled: false },
    ] },
  ]));
}

function inicio() {
  return tela("inicio.html", motor.novo ? undefined : { existe: "1" });
}
function trocar() {
  fs.rmSync(escolhaFile, { force: true });
  inicio();
}

// Só as telas do próprio programa podem dar ordens a ele.
const daCasa = (e) => Boolean(e.senderFrame?.url.toLowerCase().startsWith(pathToFileURL(telas).href.toLowerCase() + "/"));
ipcMain.handle("principal", async (e, d) => {
  if (!daCasa(e)) return { erro: "negado" };
  const senha = String(d?.senha ?? "");
  if (motor.novo && (senha.length < 8 || senha.length > 128)) return { erro: "A senha precisa ter pelo menos 8 caracteres." };
  if (d?.junto && app.isPackaged && !teste) app.setLoginItemSettings({ openAtLogin: true });
  iniciaPrincipal(senha);
  return {};
});
ipcMain.handle("conectar", async (e, texto) => {
  if (!daCasa(e)) return { erro: "negado" };
  let s = String(texto).trim();
  if (!/^https?:\/\//i.test(s)) s = (/^(localhost|\d+\.\d+\.\d+\.\d+)/.test(s) ? "http://" : "https://") + s;
  let alvo;
  try { alvo = new URL(s).origin; } catch { return { erro: "Endereço inválido." }; }
  try {
    const r = await fetch(alvo + "/api/saude", { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("resposta " + r.status);
  } catch (err) {
    log(err);
    return { erro: "Não achei o sistema nesse endereço. Confira se o computador principal está ligado." };
  }
  atualizador.confirma();
  salva({ modo: "conectar", endereco: alvo });
  menu();
  abre(alvo);
  return {};
});
ipcMain.handle("senhaCopia", (e, s) => { if (daCasa(e) && typeof s === "string" && s.length <= 128) respondeSenha?.(e.sender.id, s); });
ipcMain.handle("tentar", (e) => { if (daCasa(e)) comeca(); });
ipcMain.handle("trocar", (e) => { if (daCasa(e) && escolha()?.modo !== "principal") trocar(); });

function comeca() {
  const c = escolha();
  if (c?.modo === "principal") return principal() ? abre(`http://localhost:${motor.porta}`) : iniciaPrincipal();
  if (c?.modo === "conectar") {
    atualizador.confirma(); // o programa abriu; os dados ficam no principal
    return abre(c.endereco);
  }
  return inicio();
}

{
  app.on("second-instance", mostra);
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_w, p, cb) => cb(p === "notifications" || p === "clipboard-sanitized-write"));
    janela();
    // Windows desligando: fecha o banco direito.
    win.on("session-end", () => { saindo = true; motor.desliga(); });
    menu();
    Promise.resolve(comeca()).then(avisaFalha);
    setTimeout(() => procuraAtualizacao(false), teste ? 4000 : 120000);
    setInterval(() => procuraAtualizacao(false), 6 * 3600e3);
  });
  app.on("window-all-closed", () => app.quit());
  let desligado = false;
  app.on("before-quit", (e) => {
    saindo = true;
    if (desligado) return;
    e.preventDefault();
    clearInterval(rotina);
    motor.desliga().finally(() => { desligado = true; app.quit(); });
  });
}
