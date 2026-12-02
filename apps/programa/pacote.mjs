// Gera o pacote de atualização assinado (saida/atualizacao/). Rode depois do
// montar. A chave secreta fica FORA do projeto; sem ela não há atualização.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { version, minInstalador } = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8"));
const publica = path.join(here, "src/chave-publica.txt");
const secreta = path.join(os.homedir(), ".sistema-do-hotel", "chave-atualizacao.pem");

if (!fs.existsSync(secreta)) {
  if (fs.existsSync(publica)) throw new Error(`Falta a chave secreta das atualizações: ${secreta}. Recupere da cópia de segurança.`);
  const par = crypto.generateKeyPairSync("ed25519");
  fs.mkdirSync(path.dirname(secreta), { recursive: true });
  fs.writeFileSync(secreta, par.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  fs.writeFileSync(publica, par.publicKey.export({ type: "spki", format: "pem" }));
  console.log("Chave criada. Guarde uma cópia segura de:", secreta);
}
if (process.argv.includes("--so-chave")) process.exit(0);

const tmp = path.join(here, "montado", "pacote");
fs.rmSync(tmp, { recursive: true, force: true });
fs.cpSync(path.join(here, "src"), path.join(tmp, "app/src"), { recursive: true, filter: (f) => !f.endsWith("preparar.ts") });
fs.cpSync(path.join(here, "telas"), path.join(tmp, "app/telas"), { recursive: true });
fs.cpSync(path.join(here, "montado/servidor"), path.join(tmp, "servidor"), { recursive: true });

const arquivos = {};
(function anda(rel) {
  for (const e of fs.readdirSync(path.join(tmp, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (/^\.env/.test(e.name) || /chave-atualizacao/.test(e.name)) throw new Error("Segredo no pacote: " + r);
    if (e.isDirectory()) anda(r);
    else arquivos[r] = crypto.createHash("sha256").update(fs.readFileSync(path.join(tmp, r))).digest("hex");
  }
})("");
const manifesto = Buffer.from(JSON.stringify({ versao: version, minInstalador, arquivos }));
fs.writeFileSync(path.join(tmp, "manifesto.json"), manifesto);
fs.writeFileSync(path.join(tmp, "manifesto.sig"), crypto.sign(null, manifesto, fs.readFileSync(secreta, "utf8")).toString("base64"));

const out = path.join(here, "saida/atualizacao");
fs.mkdirSync(out, { recursive: true });
const nome = `shm-hotel-${version}.zip`;
execFileSync(path.join(process.env.SystemRoot || "C:/Windows", "System32/tar.exe"), ["-a", "-cf", path.join(out, nome), "-C", tmp, "."]);
fs.writeFileSync(path.join(out, "atualizacao.json"), JSON.stringify({ versao: version, minInstalador, arquivo: nome }));
fs.rmSync(tmp, { recursive: true, force: true });
console.log("Atualização:", path.join(out, nome), (fs.statSync(path.join(out, nome)).size / 1e6).toFixed(1), "MB");
