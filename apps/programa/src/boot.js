// Primeira coisa a rodar: decide qual versão do sistema abrir (a que veio no
// instalador ou uma atualização baixada depois) e abre o main.js dela.
const { app } = require("electron");
const path = require("node:path");

const teste = process.env.HOTEL_TESTE_DIR; // só testes: pasta separada
// O nome antigo da pasta fica: guarda a escolha de quem já instalou.
app.setPath("userData", teste ? path.join(teste, "janela") : path.join(app.getPath("appData"), "Sistema do Hotel"));

if (!app.requestSingleInstanceLock()) app.exit();
else {
  const base = teste ? path.join(teste, "hotel") : path.join(process.env.ProgramData || "C:\\ProgramData", "SistemaDoHotel");
  const recursos = app.isPackaged ? process.resourcesPath : path.join(__dirname, "..", "montado");
  const { Atualizador } = require("./atualizador.js");
  const atualizador = new Atualizador({ base, instalada: app.getVersion() });
  const dir = atualizador.escolhe();

  global.HOTEL = {
    base,
    recursos,
    teste,
    instalada: app.getVersion(),
    versao: dir ? atualizador.estado.atual : app.getVersion(),
    servidor: path.join(dir ?? recursos, "servidor"),
  };
  if (!dir) require("./main.js");
  else {
    try {
      require(path.join(dir, "app", "src", "main.js"));
    } catch (e) {
      console.error(e);
      atualizador.volta(String(e));
      app.relaunch();
      app.exit();
    }
  }
}
