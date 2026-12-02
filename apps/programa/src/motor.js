// Motor do computador principal: liga o banco, atualiza e sobe o servidor.
const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const cofre = require("./cofre.js");

class Motor {
  // base: pasta dos dados (só letras simples no caminho: o PostgreSQL exige)
  constructor({ base, recursos, servidor, log, versao }) {
    this.base = base;
    this.versao = versao;
    this.log = log;
    this.data = path.join(base, "dados");
    this.backups = path.join(base, "backups");
    this.banco = path.join(recursos, "banco");
    // O PostgreSQL não aceita acento no caminho: nesse caso roda de uma cópia.
    this.copiaMotor = /[^ -~]/.test(recursos);
    this.bin = this.copiaMotor ? path.join(base, "motor-banco", "bin") : path.join(this.banco, "bin");
    this.srv = servidor;
    this.file = path.join(base, "motor.json");
  }

  get cfg() {
    try { return JSON.parse(fs.readFileSync(this.file, "utf8")); } catch { return {}; }
  }
  set cfg(v) {
    // grava ao lado e troca: queda de luz no meio não estraga a senha do banco
    fs.writeFileSync(this.file + ".novo", JSON.stringify(v, null, 2));
    fs.renameSync(this.file + ".novo", this.file);
  }
  get novo() {
    return !fs.existsSync(path.join(this.data, "PG_VERSION"));
  }

  exec(exe, args, opts = {}) {
    return new Promise((ok, fail) => {
      execFile(exe, args, { windowsHide: true, timeout: 180000, maxBuffer: 8e6, ...opts }, (err, so, se) => {
        if (!err) return ok(so);
        this.log(path.basename(exe), so, se);
        err.saida = `${so}\n${se}`;
        fail(err);
      });
    });
  }
  pg(exe, args, opts) {
    return this.exec(path.join(this.bin, exe + ".exe"), args, opts);
  }

  async preparaPasta() {
    fs.mkdirSync(this.base, { recursive: true });
    const marca = path.join(this.base, ".trancada");
    if (!fs.existsSync(marca)) {
      // Dados do hotel: só este usuário do Windows, o sistema e administradores.
      const user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
      await this.exec("icacls", [this.base, "/inheritance:r", "/grant:r", `${user}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"]);
      fs.writeFileSync(marca, "");
    }
    fs.mkdirSync(this.backups, { recursive: true });
    if (this.copiaMotor && !fs.existsSync(path.dirname(this.bin))) {
      const tmp = path.join(this.base, "motor-tmp");
      fs.rmSync(tmp, { recursive: true, force: true });
      await copia(this.banco, tmp, () => true);
      fs.renameSync(tmp, path.dirname(this.bin));
    }
  }

  async criaBanco() {
    const senha = crypto.randomBytes(24).toString("hex");
    const pw = path.join(this.base, "pw.tmp");
    fs.writeFileSync(pw, senha);
    try {
      // monta ao lado: se parar no meio, começa de novo sem deixar banco pela metade
      const tmp = this.data + "-criando";
      fs.rmSync(tmp, { recursive: true, force: true });
      await this.pg("initdb", ["-D", tmp, "-U", "hotel", "-A", "scram-sha-256", "--pwfile=" + pw, "-E", "UTF8", "--no-locale"]);
      this.cfg = { ...this.cfg, senha };
      fs.renameSync(tmp, this.data);
    } finally {
      fs.rmSync(pw, { force: true });
    }
  }

  async ligaBanco() {
    const ligado = await this.pg("pg_ctl", ["status", "-D", this.data]).then(() => true, () => false);
    if (ligado) await this.pg("pg_ctl", ["stop", "-D", this.data, "-m", "fast", "-w"]).catch(() => {});
    const porta = await portaLivre([this.cfg.portaBanco, 55432, 55433, 55434, 55435], "127.0.0.1");
    this.cfg = { ...this.cfg, portaBanco: porta };
    // saída ignorada: o banco herdaria a saída e a espera nunca terminaria
    await new Promise((ok, fail) => {
      const p = spawn(path.join(this.bin, "pg_ctl.exe"), ["start", "-D", this.data, "-w", "-t", "120", "-l", path.join(this.base, "banco.log"), "-o", `-p ${porta} -c listen_addresses=127.0.0.1 -c wal_keep_size=256MB -c max_connections=60`], { windowsHide: true, stdio: "ignore" });
      p.on("error", fail);
      p.on("exit", (c) => (c === 0 ? ok() : fail(new Error("O banco de dados não ligou. Veja o arquivo banco.log na pasta do sistema."))));
    });
    this.bancoLigado = true;
  }

  url(db = "hotel") {
    return `postgresql://hotel:${this.cfg.senha}@127.0.0.1:${this.cfg.portaBanco}/${db}?schema=public`;
  }
  env(extra = {}) {
    return { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", DATABASE_URL: this.url(), NEXT_TELEMETRY_DISABLED: "1", ...extra };
  }
  async conecta(db) {
    const { Client } = require(path.join(this.srv, "pg.cjs"));
    const c = new Client({ connectionString: this.url(db) });
    c.on("error", (e) => this.log(e));
    await c.connect();
    return c;
  }
  async consulta(sql) {
    const c = await this.conecta("postgres");
    try { return await c.query(sql); } finally { await c.end(); }
  }

  async liga(etapa, senhaAdmin) {
    await this.preparaPasta();
    if (this.novo) {
      etapa("Criando o banco de dados...");
      await this.criaBanco();
    }
    etapa("Ligando o banco de dados...");
    await this.ligaBanco();
    const { rows } = await this.consulta("SELECT 1 FROM pg_database WHERE datname = 'hotel'");
    if (!rows.length) await this.consulta("CREATE DATABASE hotel");
    else if (this.cfg.versao && this.cfg.versao !== this.versao && this.cfg.copiaAtualizacao?.para !== this.versao) {
      etapa("Guardando uma cópia antes de atualizar...");
      const zip = await this.backup("antes-de-atualizar");
      // se a versão nova não abrir, os dados voltam para esta cópia
      this.cfg = { ...this.cfg, copiaAtualizacao: { para: this.versao, zip } };
    }
    etapa("Conferindo atualizações...");
    await this.exec(process.execPath, [path.join(this.srv, "preparar.cjs")], { cwd: this.srv, env: this.env(senhaAdmin ? { ADMIN_PASSWORD: senhaAdmin } : {}) });
    this.cfg = { ...this.cfg, versao: this.versao };
    etapa("Abrindo o sistema...");
    await this.ligaServidor();
    // abriu: daqui em diante há dados novos, a cópia não pode mais voltar sozinha
    this.cfg = { ...this.cfg, copiaAtualizacao: undefined };
  }

  async ligaServidor() {
    const porta = await portaLivre([this.cfg.porta, 3000, 3080, 3081, 3082], "0.0.0.0");
    this.cfg = { ...this.cfg, porta };
    this.porta = porta;
    const p = spawn(process.execPath, [path.join(this.srv, "iniciar.cjs")], {
      cwd: this.srv, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: this.env({ PORT: String(porta), HOSTNAME: "0.0.0.0" }),
    });
    this.servidor = p;
    p.stdout.on("data", (d) => this.log(String(d).trim()));
    p.stderr.on("data", (d) => this.log(String(d).trim()));
    p.on("exit", (code) => {
      this.log("servidor saiu", code);
      if (this.servidor !== p) return;
      this.servidor = null;
      // caiu sozinho: sobe de novo
      if (!this.parando) setTimeout(() => !this.parando && !this.servidor && this.ligaServidor().catch((e) => this.log(e)), 2000);
    });
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(`http://127.0.0.1:${porta}/api/saude`)).ok) return; } catch { /* ainda subindo */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("O sistema demorou demais para abrir.");
  }

  async desliga() {
    this.parando = true;
    const s = this.servidor;
    this.servidor = null;
    s?.kill();
    await this.copiando?.catch(() => {});
    if (this.bancoLigado) await this.pg("pg_ctl", ["stop", "-D", this.data, "-m", "fast", "-w", "-t", "60"]).catch(() => {});
    this.bancoLigado = false;
    this.parando = false;
  }

  // Cópia com o sistema no ar (modo oficial do PostgreSQL: start/stop backup).
  backup(motivo = "diario") {
    this.copiando ??= this._backup(motivo).finally(() => { this.copiando = null; });
    return this.copiando;
  }
  async _backup(motivo) {
    const nome = `hotel-${new Date().toLocaleString("sv-SE").replace(/[: ]/g, "-")}-${motivo}`;
    const tmp = path.join(this.base, "copia-tmp");
    fs.rmSync(tmp, { recursive: true, force: true });
    const c = await this.conecta("postgres");
    try {
      await c.query("SELECT pg_backup_start('copia', true)");
      await copia(this.data, tmp, (rel) => !/^postmaster\.(pid|opts)$|^pg_wal[\\/]|^pg_replslot[\\/]|pgsql_tmp/.test(rel));
      const { rows } = await c.query("SELECT * FROM pg_backup_stop(false)");
      fs.writeFileSync(path.join(tmp, "backup_label"), rows[0].labelfile);
      if (rows[0].spcmapfile) fs.writeFileSync(path.join(tmp, "tablespace_map"), rows[0].spcmapfile);
      await copia(path.join(this.data, "pg_wal"), path.join(tmp, "pg_wal"), () => true);
      for (const d of ["pg_replslot", "pg_wal/archive_status", "pg_wal/summaries"]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    } finally {
      await c.end();
    }
    const senha = this.cfg.copiaSenha;
    const zip = path.join(this.backups, nome + (senha ? ".shm" : ".zip"));
    const parte = path.join(this.base, "copia-parte.zip");
    try {
      await this.zip(["-a", "-cf", parte, "-C", tmp, "."]);
      if (senha) {
        await cofre.tranca(parte, parte + ".shm", senha);
        fs.renameSync(parte + ".shm", zip);
      } else fs.renameSync(parte, zip);
    } finally {
      fs.rmSync(parte, { force: true });
      fs.rmSync(parte + ".shm", { force: true });
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    const extra = this.cfg.copiaExtra;
    if (extra) {
      try {
        await fs.promises.mkdir(extra, { recursive: true });
        await fs.promises.copyFile(zip, path.join(extra, path.basename(zip)));
        limpa(extra);
      } catch (e) {
        this.log("cópia extra falhou", e);
        this.aviso?.(`Não consegui gravar a segunda cópia em ${extra}. Confira se o disco está ligado.`);
      }
    }
    limpa(this.backups);
    return zip;
  }
  zip(args) {
    return this.exec(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), args, { timeout: 1800000 });
  }
  ultimoBackup() {
    try {
      return Math.max(0, ...fs.readdirSync(this.backups).filter((f) => /\.(zip|shm)$/.test(f)).map((f) => fs.statSync(path.join(this.backups, f)).mtimeMs));
    } catch { return 0; }
  }

  // Volta uma cópia. Os dados atuais são guardados ao lado, nunca apagados.
  // Cópia com senha: usa a senha guardada ou pede (pede devolve a senha, ou nada
  // se a pessoa desistiu). Devolve false quando desistiu.
  async restaura(arquivo, pede) {
    if (!cofre.trancado(arquivo)) {
      await this._restaura(arquivo);
      return true;
    }
    const aberto = path.join(this.base, "copia-aberta.zip");
    try {
      const sal = cofre.salDe(arquivo);
      const guardada = this.cfg.copiaSenha;
      if (guardada?.sal === sal.toString("hex")) await cofre.destranca(arquivo, aberto, Buffer.from(guardada.chave, "hex"));
      else if (!pede) throw new Error("Esta cópia tem senha. Use o menu Voltar uma cópia de segurança.");
      else {
        for (let erro; ; ) {
          const senha = await pede(erro);
          if (!senha) return false;
          const chave = await cofre.chaveDe(senha, sal);
          try {
            await cofre.destranca(arquivo, aberto, chave);
            // computador novo: as próximas cópias continuam com a mesma senha
            if (!guardada) this.cfg = { ...this.cfg, copiaSenha: { sal: sal.toString("hex"), chave: chave.toString("hex") } };
            break;
          } catch (e) {
            if (!e.senhaErrada) throw e;
            erro = e.message;
          }
        }
      }
      await this._restaura(aberto);
      return true;
    } finally {
      fs.rmSync(aberto, { force: true });
    }
  }
  async senhaCopia(senha) {
    await this.copiando?.catch(() => {});
    this.cfg = { ...this.cfg, copiaSenha: senha ? await cofre.novaSenha(senha) : undefined };
  }
  async _restaura(zip) {
    const novo = path.join(this.base, "restaurando");
    fs.rmSync(novo, { recursive: true, force: true });
    fs.mkdirSync(novo, { recursive: true });
    await this.zip(["-xf", zip, "-C", novo]);
    if (!fs.existsSync(path.join(novo, "PG_VERSION")) || !fs.existsSync(path.join(novo, "backup_label"))) {
      fs.rmSync(novo, { recursive: true, force: true });
      throw new Error("Este arquivo não é uma cópia de segurança do sistema.");
    }
    await this.desliga();
    const guardado = `${this.data}-antes-${Date.now()}`;
    const cfgAntes = this.cfg;
    const tinha = !this.novo;
    if (tinha) await this.pg("pg_ctl", ["stop", "-D", this.data, "-m", "fast", "-w"]).catch(() => {}); // sobra de uma queda
    if (tinha) fs.renameSync(this.data, guardado);
    fs.renameSync(novo, this.data);
    const hba = path.join(this.data, "pg_hba.conf");
    const original = fs.readFileSync(hba, "utf8");
    try {
      // A cópia pode ser de outro computador: troca a senha interna do banco.
      const senha = crypto.randomBytes(24).toString("hex");
      fs.writeFileSync(hba, "host all hotel 127.0.0.1/32 trust\n");
      this.cfg = { ...this.cfg, senha };
      await this.ligaBanco();
      await this.consulta(`ALTER USER hotel PASSWORD '${senha}'`);
      this.cfg = { ...this.cfg, versao: this.versao, copiaAtualizacao: undefined };
      fs.writeFileSync(hba, original);
      await this.desliga();
    } catch (e) {
      // Não deu: volta tudo como estava.
      await this.desliga();
      fs.renameSync(this.data, `${this.data}-falhou-${Date.now()}`);
      if (tinha) fs.renameSync(guardado, this.data);
      this.cfg = cfgAntes;
      throw e;
    }
  }
}

async function copia(de, para, aceita, rel = "") {
  await fs.promises.mkdir(path.join(para, rel), { recursive: true });
  for (const e of await fs.promises.readdir(path.join(de, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (!aceita(e.isDirectory() ? r + path.sep : r)) continue;
    if (e.isDirectory()) await copia(de, para, aceita, r);
    else {
      // arquivo que sumiu no meio da cópia é normal (o banco refaz pelo registro)
      try { await fs.promises.copyFile(path.join(de, r), path.join(para, r)); } catch (err) { if (err.code !== "ENOENT") throw err; }
    }
  }
}

// Guarda as 14 cópias mais novas.
function limpa(dir) {
  const l = fs.readdirSync(dir).filter((f) => /^hotel-\d.*\.(zip|shm)$/.test(f)).sort().reverse();
  for (const f of l.slice(14)) fs.rmSync(path.join(dir, f), { force: true });
}

async function portaLivre(lista, host) {
  for (const p of lista.filter(Boolean)) {
    // algo já atende nessa porta? (no Windows dá para "ocupar" por cima)
    const usada = await new Promise((r) => {
      const s = net.connect(p, "127.0.0.1").once("connect", () => { s.destroy(); r(true); }).once("error", () => r(false));
    });
    if (usada) continue;
    const ok = await new Promise((r) => {
      const s = net.createServer().once("error", () => r(false)).once("listening", () => s.close(() => r(true))).listen(p, host);
    });
    if (ok) return p;
  }
  throw new Error("Não há porta livre neste computador.");
}

module.exports = { Motor };
