// Monta o que vai dentro do programa: servidor (Next "standalone"), migrações
// e o PostgreSQL embutido. Uso: npm run montar
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "../..");
const out = path.join(here, "montado");
const dist = ".next-programa";
fs.rmSync(out, { recursive: true, force: true });

console.log("1/4 montando o sistema...");
execSync("npx next build", { cwd: root, stdio: "inherit", env: { ...process.env, NEXT_OUTPUT: "standalone", NEXT_DIST_DIR: dist, NODE_ENV: "production" } });

console.log("2/4 copiando o servidor...");
const srv = path.join(out, "servidor");
fs.cpSync(path.join(root, dist, "standalone"), srv, { recursive: true, dereference: true });
fs.cpSync(path.join(root, dist, "static"), path.join(srv, dist, "static"), { recursive: true });
fs.cpSync(path.join(root, "public"), path.join(srv, "public"), { recursive: true });
// Só o necessário para rodar: nada de senhas (.env) nem arquivos do projeto.
const keep = new Set([dist, "node_modules", "public", "server.js", "package.json"]);
for (const f of fs.readdirSync(srv)) if (!keep.has(f)) fs.rmSync(path.join(srv, f), { recursive: true, force: true });
fs.cpSync(path.join(root, "prisma/migrations"), path.join(srv, "migrations"), { recursive: true });

console.log("3/4 preparo do banco (atualizações e administrador)...");
await build({
  bundle: true, platform: "node", format: "cjs", target: "node20", logLevel: "warning",
  external: ["@node-rs/argon2", "pg-native"],
  entryPoints: [path.join(here, "src/preparar.ts")],
  outfile: path.join(srv, "preparar.cjs"),
  tsconfig: path.join(root, "tsconfig.json"),
});
// Copia à parte do banco, usada pelo motor para criar o banco e fazer cópias.
await build({ bundle: true, platform: "node", format: "cjs", target: "node20", logLevel: "warning", external: ["pg-native"], stdin: { contents: 'module.exports = require("pg");', resolveDir: root }, outfile: path.join(srv, "pg.cjs") });
fs.copyFileSync(path.join(here, "src/servidor.cjs"), path.join(srv, "iniciar.cjs"));

console.log("4/4 copiando o PostgreSQL...");
fs.cpSync(path.join(here, "node_modules/@embedded-postgres/windows-x64/native"), path.join(out, "banco"), { recursive: true, dereference: true });

// Sobras que o banco não usa (telas do instalador original).
const bin = path.join(out, "banco/bin");
for (const f of fs.readdirSync(bin)) if (/^(wx|testplug)/.test(f)) fs.rmSync(path.join(bin, f));
// Um Windows novo pode não ter estes arquivos da Microsoft (redistribuíveis):
// vão junto, ao lado de quem usa.
const sys = path.join(process.env.SystemRoot || "C:/Windows", "System32");
for (const dll of ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"])
  for (const d of [bin, path.join(srv, "node_modules/@node-rs/argon2-win32-x64-msvc")]) fs.copyFileSync(path.join(sys, dll), path.join(d, dll));

const leak = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(path.join(d, e.name));
    else if (/^\.env/.test(e.name)) leak.push(path.join(d, e.name));
  }
})(out);
if (leak.length) throw new Error("Arquivo de senhas no pacote: " + leak.join(", "));
console.log("Pronto:", out);
