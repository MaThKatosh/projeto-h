// Servidor do sistema, filho do programa: se o programa fechar, ele fecha junto.
process.on("disconnect", () => process.exit(0));
require("./server.js");
