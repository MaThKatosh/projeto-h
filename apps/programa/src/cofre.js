// Cópias de segurança com senha (AES-256-GCM; chave tirada da senha por scrypt).
// Arquivo: marca + sal (16) + iv (12) + conteúdo + selo (16).
const crypto = require("node:crypto");
const fs = require("node:fs");
const { pipeline } = require("node:stream/promises");

const MARCA = Buffer.from("SHMB1\n");
const TOPO = MARCA.length + 28;

function chaveDe(senha, sal) {
  return new Promise((ok, fail) =>
    crypto.scrypt(String(senha).normalize("NFC"), sal, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 2 ** 26 }, (e, k) => (e ? fail(e) : ok(k)))
  );
}
async function novaSenha(senha) {
  const sal = crypto.randomBytes(16);
  return { sal: sal.toString("hex"), chave: (await chaveDe(senha, sal)).toString("hex") };
}

function topo(arquivo) {
  const b = Buffer.alloc(TOPO);
  const f = fs.openSync(arquivo, "r");
  try { fs.readSync(f, b, 0, TOPO, 0); } finally { fs.closeSync(f); }
  return b;
}
const trancado = (arquivo) => topo(arquivo).subarray(0, MARCA.length).equals(MARCA);
const salDe = (arquivo) => topo(arquivo).subarray(MARCA.length, MARCA.length + 16);

async function tranca(de, para, { sal, chave }) {
  const iv = crypto.randomBytes(12);
  const cab = Buffer.concat([MARCA, Buffer.from(sal, "hex"), iv]);
  const c = crypto.createCipheriv("aes-256-gcm", Buffer.from(chave, "hex"), iv);
  c.setAAD(cab);
  fs.writeFileSync(para, cab);
  await pipeline(fs.createReadStream(de), c, fs.createWriteStream(para, { flags: "a" }));
  fs.appendFileSync(para, c.getAuthTag());
}

// O selo só é conferido no fim: se não bater, o que foi aberto é apagado.
async function destranca(de, para, chave) {
  const tam = fs.statSync(de).size;
  try {
    if (tam < TOPO + 17) throw new Error("curto");
    const cab = topo(de);
    const selo = Buffer.alloc(16);
    const f = fs.openSync(de, "r");
    try { fs.readSync(f, selo, 0, 16, tam - 16); } finally { fs.closeSync(f); }
    const d = crypto.createDecipheriv("aes-256-gcm", chave, cab.subarray(MARCA.length + 16));
    d.setAAD(cab);
    d.setAuthTag(selo);
    await pipeline(fs.createReadStream(de, { start: TOPO, end: tam - 17 }), d, fs.createWriteStream(para));
  } catch (e) {
    fs.rmSync(para, { force: true });
    if (e.code === "ENOSPC" || e.code === "EACCES" || e.code === "ENOENT") throw e;
    throw Object.assign(new Error("A senha está errada ou o arquivo está estragado."), { senhaErrada: true });
  }
}

module.exports = { chaveDe, novaSenha, trancado, salDe, tranca, destranca };
