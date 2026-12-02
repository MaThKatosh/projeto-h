// Ponte só para as telas do próprio programa (nunca para o sistema aberto).
const { contextBridge, ipcRenderer } = require("electron");
if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld("programa", {
    principal: (dados) => ipcRenderer.invoke("principal", dados),
    conectar: (endereco) => ipcRenderer.invoke("conectar", endereco),
    senhaCopia: (s) => ipcRenderer.invoke("senhaCopia", s),
    tentar: () => ipcRenderer.invoke("tentar"),
    trocar: () => ipcRenderer.invoke("trocar"),
    aoEtapa: (fn) => ipcRenderer.on("etapa", (_e, t) => fn(t)),
  });
}
